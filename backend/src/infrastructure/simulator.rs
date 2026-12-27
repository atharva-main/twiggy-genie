//! DB-backed background order lifecycle simulator.
//!
//! Uses `FOR UPDATE SKIP LOCKED` with a bounded batch size so multiple backend
//! instances can safely run concurrently without double-transitioning orders.
//! Sleeps silently on a `Notify` wake-up when zero orders are in flight so serverless
//! PostgreSQL (e.g. Neon) can scale to zero with zero idle polling queries.

use std::sync::Arc;
use std::time::Duration;

use chrono::{DateTime, Duration as ChronoDuration, Utc};
use sqlx::{PgPool, Row};
use tokio::sync::{Notify, watch};
use tracing::{error, info, warn};
use uuid::Uuid;

use crate::domain::order::{OrderPushEvent, OrderStatus};
use crate::infrastructure::metrics::Metrics;
use crate::infrastructure::order_bus::OrderEventBus;

const SIMULATOR_BATCH_LIMIT: i64 = 100;

pub fn spawn_order_simulator(
    pool: PgPool,
    metrics: Arc<Metrics>,
    event_bus: OrderEventBus,
    wake_notify: Arc<Notify>,
    poll_ms: u64,
    step_ms: u64,
    mut shutdown: watch::Receiver<bool>,
) -> tokio::task::JoinHandle<()> {
    let poll_interval = Duration::from_millis(poll_ms.max(100));
    let step_duration =
        ChronoDuration::milliseconds(i64::try_from(step_ms.max(100)).unwrap_or(15_000));

    tokio::spawn(async move {
        // Run one check on startup so orders left in flight across restarts keep advancing.
        loop {
            if *shutdown.borrow() {
                info!("order simulator shutting down");
                break;
            }

            let next_sleep = match advance_due_orders(&pool, &metrics, &event_bus, step_duration)
                .await
            {
                Ok(count) if count >= SIMULATOR_BATCH_LIMIT as u64 => {
                    info!(advanced = count, "order simulator advanced full batch");
                    Some(poll_interval)
                }
                Ok(count) => {
                    if count > 0 {
                        info!(advanced = count, "order simulator advanced due orders");
                    }
                    match next_pending_transition_at(&pool).await {
                        Ok(Some(next_at)) => {
                            let wait_ms = (next_at - Utc::now()).num_milliseconds().max(100);
                            Some(Duration::from_millis(wait_ms as u64).max(poll_interval))
                        }
                        Ok(None) => None,
                        Err(err) => {
                            error!(error = %err, "order simulator failed to check next transition");
                            Some(poll_interval.max(Duration::from_secs(5)))
                        }
                    }
                }
                Err(err) => {
                    error!(error = %err, "order simulator tick failed");
                    Some(poll_interval.max(Duration::from_secs(5)))
                }
            };

            match next_sleep {
                Some(duration) => {
                    tokio::select! {
                        _ = tokio::time::sleep(duration) => {}
                        _ = wake_notify.notified() => {}
                        changed = shutdown.changed() => {
                            if changed.is_err() || *shutdown.borrow() {
                                info!("order simulator shutting down");
                                break;
                            }
                        }
                    }
                }
                None => {
                    // No active orders: sleep with zero DB queries until `place_order` notifies us.
                    tokio::select! {
                        _ = wake_notify.notified() => {}
                        changed = shutdown.changed() => {
                            if changed.is_err() || *shutdown.borrow() {
                                info!("order simulator shutting down");
                                break;
                            }
                        }
                    }
                }
            }
        }
    })
}

async fn next_pending_transition_at(pool: &PgPool) -> Result<Option<DateTime<Utc>>, sqlx::Error> {
    sqlx::query_scalar(
        "SELECT MIN(next_transition_at) FROM orders \
         WHERE next_transition_at IS NOT NULL \
           AND status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY')",
    )
    .fetch_one(pool)
    .await
}

async fn advance_due_orders(
    pool: &PgPool,
    metrics: &Metrics,
    event_bus: &OrderEventBus,
    step_duration: ChronoDuration,
) -> Result<u64, sqlx::Error> {
    let mut tx = pool.begin().await?;
    let rows = sqlx::query(
        "SELECT o.id, o.user_id, o.status, r.name AS restaurant_name \
         FROM orders o \
         JOIN restaurants r ON r.id = o.restaurant_id \
         WHERE o.next_transition_at IS NOT NULL \
           AND o.next_transition_at <= NOW() \
           AND o.status IN ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY') \
         ORDER BY o.next_transition_at ASC \
         LIMIT $1 \
         FOR UPDATE OF o SKIP LOCKED",
    )
    .bind(SIMULATOR_BATCH_LIMIT)
    .fetch_all(&mut *tx)
    .await?;

    metrics.simulator_queue_depth.set(rows.len() as i64);
    if rows.is_empty() {
        tx.rollback().await?;
        return Ok(0);
    }

    let mut advanced = 0u64;
    let mut events_to_publish = Vec::new();
    let now = Utc::now();

    for row in rows {
        let order_id: Uuid = row.get("id");
        let user_id: Uuid = row.get("user_id");
        let restaurant_name: String = row.get("restaurant_name");
        let status_str: String = row.get("status");
        let Ok(current) = status_str.parse::<OrderStatus>() else {
            warn!(order_id = %order_id, status = %status_str, "skipping order with unknown status");
            continue;
        };
        let Some(next) = current.next_lifecycle_state() else {
            continue;
        };

        let is_delivered = next == OrderStatus::Delivered;
        let next_at = if is_delivered {
            None
        } else {
            Some(now + step_duration)
        };
        let delivered_at = if is_delivered { Some(now) } else { None };

        sqlx::query(
            "UPDATE orders \
             SET status = $2, \
                 next_transition_at = $3, \
                 delivered_at = $4, \
                 updated_at = $5 \
             WHERE id = $1",
        )
        .bind(order_id)
        .bind(next.as_str())
        .bind(next_at)
        .bind(delivered_at)
        .bind(now)
        .execute(&mut *tx)
        .await?;

        sqlx::query(
            "INSERT INTO order_status_events (order_id, from_status, to_status, note, created_at) \
             VALUES ($1, $2, $3, $4, $5)",
        )
        .bind(order_id)
        .bind(current.as_str())
        .bind(next.as_str())
        .bind("Automatic simulator update")
        .bind(now)
        .execute(&mut *tx)
        .await?;

        events_to_publish.push(OrderPushEvent {
            user_id,
            order_id,
            restaurant_name,
            from_status: Some(current),
            to_status: next,
            note: Some("Automatic simulator update".to_string()),
            updated_at: now,
        });
        advanced += 1;
    }

    tx.commit().await?;
    for ev in events_to_publish {
        event_bus.publish(ev);
    }
    metrics.simulator_transitions_total.inc_by(advanced);
    Ok(advanced)
}
