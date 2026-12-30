//! PostgreSQL implementation of `OrderRepository` with atomic single-use confirmations.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Instant;

use async_trait::async_trait;
use chrono::{Duration, Utc};
use serde_json::json;
use sqlx::postgres::PgRow;
use sqlx::{PgPool, Postgres, QueryBuilder, Row, Transaction};
use uuid::Uuid;

use crate::application::ports::{OrderRepository, PlaceOrderParams};
use crate::domain::catalog::{Dish, VegType};
use crate::domain::errors::DomainError;
use crate::domain::order::{
    CartView, FavoriteDish, Order, OrderConfirmationRecord, OrderItem, OrderPreview, OrderStatus,
    OrderStatusEvent, PricingConfig, PricingSummary,
};
use crate::domain::rules::{
    HIGH_VALUE_THRESHOLD_INR, compute_cart_snapshot_hash, requires_high_value_reconfirm,
    validate_dish_for_user,
};
use crate::domain::user::User;
use crate::infrastructure::metrics::Metrics;
use crate::infrastructure::postgres::cart_repo::{
    load_cart_view, load_user_in_tx, lock_or_create_cart,
};
use crate::infrastructure::postgres::map_db_error;

pub struct PgOrderRepository {
    pool: PgPool,
    metrics: Arc<Metrics>,
}

impl PgOrderRepository {
    pub fn new(pool: PgPool, metrics: Arc<Metrics>) -> Self {
        Self { pool, metrics }
    }
}

#[async_trait]
impl OrderRepository for PgOrderRepository {
    async fn preview_order(
        &self,
        user: &User,
        pricing: PricingConfig,
        confirmation_ttl_secs: u64,
    ) -> Result<OrderPreview, DomainError> {
        let start = Instant::now();
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| map_db_error(e, "begin preview_order"))?;

        let (_rest_id, cart_version) = lock_or_create_cart(&mut tx, user.id).await?;
        let fresh_user = load_user_in_tx(&mut tx, user.id).await?;
        let cart = load_cart_view(&mut tx, &fresh_user, pricing).await?;

        let (restaurant, eta_minutes) = validate_cart_for_checkout(&cart, &fresh_user)?;
        let pricing_summary = PricingSummary {
            subtotal_inr: cart.subtotal_inr,
            delivery_fee_inr: cart.delivery_fee_inr,
            tax_inr: cart.tax_inr,
            total_inr: cart.total_inr,
        };

        let snapshot_hash = compute_cart_snapshot_hash(
            &restaurant.id,
            &cart.items,
            &pricing_summary,
            &fresh_user.address,
        );
        let high_value = requires_high_value_reconfirm(pricing_summary.total_inr);
        let confirmation_id = Uuid::new_v4();
        let ttl = i64::try_from(confirmation_ttl_secs).unwrap_or(300);
        let expires_at = Utc::now() + Duration::seconds(ttl);

        sqlx::query(
            "INSERT INTO order_confirmations ( \
                 id, user_id, restaurant_id, cart_version, cart_snapshot_hash, \
                 subtotal_inr, delivery_fee_inr, tax_inr, total_inr, eta_minutes, \
                 delivery_address, requires_high_value_reconfirm, expires_at \
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)",
        )
        .bind(confirmation_id)
        .bind(fresh_user.id)
        .bind(&restaurant.id)
        .bind(cart_version)
        .bind(&snapshot_hash)
        .bind(pricing_summary.subtotal_inr)
        .bind(pricing_summary.delivery_fee_inr)
        .bind(pricing_summary.tax_inr)
        .bind(pricing_summary.total_inr)
        .bind(eta_minutes)
        .bind(&fresh_user.address)
        .bind(high_value)
        .bind(expires_at)
        .execute(&mut *tx)
        .await
        .map_err(|e| map_db_error(e, "insert order_confirmation"))?;

        tx.commit()
            .await
            .map_err(|e| map_db_error(e, "commit preview_order"))?;

        let mut warnings = Vec::new();
        if let Some(budget) = fresh_user.default_budget
            && pricing_summary.total_inr > budget
        {
            warnings.push(format!(
                "Order total ₹{} exceeds your default budget of ₹{budget}.",
                pricing_summary.total_inr
            ));
        }
        if high_value {
            warnings.push(format!(
                "Order total ₹{} exceeds ₹{HIGH_VALUE_THRESHOLD_INR}. Explicit confirmation is required before placing.",
                pricing_summary.total_inr
            ));
        }

        self.metrics.observe_db("order_preview", start.elapsed());

        Ok(OrderPreview {
            confirmation_id,
            expires_at,
            restaurant_id: restaurant.id.clone(),
            restaurant_name: restaurant.name.clone(),
            items: cart.items,
            subtotal_inr: pricing_summary.subtotal_inr,
            delivery_fee_inr: pricing_summary.delivery_fee_inr,
            tax_inr: pricing_summary.tax_inr,
            total_inr: pricing_summary.total_inr,
            eta_minutes,
            delivery_address: fresh_user.address,
            requires_high_value_reconfirm: high_value,
            warnings,
        })
    }

    async fn place_order(&self, params: PlaceOrderParams) -> Result<Order, DomainError> {
        let start = Instant::now();
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| map_db_error(e, "begin place_order"))?;

        if let Some(ref key) = params.idempotency_key {
            let existing_id: Option<Uuid> = sqlx::query_scalar(
                "SELECT id FROM orders WHERE user_id = $1 AND idempotency_key = $2",
            )
            .bind(params.user.id)
            .bind(key)
            .fetch_optional(&mut *tx)
            .await
            .map_err(|e| map_db_error(e, "check idempotency key"))?;

            if let Some(order_id) = existing_id {
                let existing_order = fetch_order_by_id_tx(&mut tx, params.user.id, order_id)
                    .await?
                    .ok_or_else(|| DomainError::internal("Idempotent order vanished."))?;
                tx.commit()
                    .await
                    .map_err(|e| map_db_error(e, "commit idempotent hit"))?;
                self.metrics
                    .observe_db("order_place_idempotent", start.elapsed());
                return Ok(existing_order);
            }
        }

        // Lock the confirmation row first so concurrent retries serialize cleanly.
        let conf_row = sqlx::query(
            "SELECT id, user_id, restaurant_id, cart_version, cart_snapshot_hash, \
                    subtotal_inr, delivery_fee_inr, tax_inr, total_inr, eta_minutes, \
                    delivery_address, requires_high_value_reconfirm, expires_at, used_at \
             FROM order_confirmations \
             WHERE id = $1 \
             FOR UPDATE",
        )
        .bind(params.confirmation_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| map_db_error(e, "lock order_confirmation"))?
        .ok_or_else(|| {
            DomainError::bad_request(
                "CONFIRMATION_INVALID",
                "Order preview not found. Please preview your order again.",
                None,
            )
        })?;

        let conf = row_to_confirmation(&conf_row);
        if conf.user_id != params.user.id {
            return Err(DomainError::forbidden(
                "FORBIDDEN",
                "This order confirmation belongs to another account.",
            ));
        }
        if conf.used_at.is_some() {
            return Err(DomainError::conflict(
                "CONFIRMATION_ALREADY_USED",
                "This order confirmation was already used. Please preview your order again.",
                None,
            ));
        }
        let now = Utc::now();
        if conf.expires_at <= now {
            return Err(DomainError::conflict(
                "CONFIRMATION_EXPIRED",
                "Your order preview expired. Please preview your order again.",
                None,
            ));
        }

        let (cart_restaurant_id, cart_version) =
            lock_or_create_cart(&mut tx, params.user.id).await?;
        let fresh_user = load_user_in_tx(&mut tx, params.user.id).await?;
        let cart = load_cart_view(&mut tx, &fresh_user, params.pricing).await?;

        let (restaurant, eta_minutes) = validate_cart_for_checkout(&cart, &fresh_user)?;
        if cart_version != conf.cart_version
            || cart_restaurant_id.as_deref() != Some(conf.restaurant_id.as_str())
        {
            return Err(DomainError::conflict(
                "CART_MODIFIED_AFTER_PREVIEW",
                "Your cart changed after the preview. Please preview your order again.",
                None,
            ));
        }

        let pricing_summary = PricingSummary {
            subtotal_inr: cart.subtotal_inr,
            delivery_fee_inr: cart.delivery_fee_inr,
            tax_inr: cart.tax_inr,
            total_inr: cart.total_inr,
        };
        let current_hash = compute_cart_snapshot_hash(
            &restaurant.id,
            &cart.items,
            &pricing_summary,
            &fresh_user.address,
        );
        if current_hash != conf.cart_snapshot_hash {
            return Err(DomainError::conflict(
                "CART_MODIFIED_AFTER_PREVIEW",
                "Your cart or delivery address changed after the preview. Please preview your order again.",
                None,
            ));
        }

        let needs_high_value = requires_high_value_reconfirm(pricing_summary.total_inr);
        if needs_high_value && !params.high_value_confirmed {
            return Err(DomainError::conflict(
                "HIGH_VALUE_CONFIRMATION_REQUIRED",
                format!(
                    "Order total ₹{} exceeds ₹{HIGH_VALUE_THRESHOLD_INR}. Please confirm this high-value order before placing.",
                    pricing_summary.total_inr
                ),
                Some(json!({
                    "total_inr": pricing_summary.total_inr,
                    "threshold_inr": HIGH_VALUE_THRESHOLD_INR,
                })),
            ));
        }

        let updated_conf = sqlx::query(
            "UPDATE order_confirmations SET used_at = $2 WHERE id = $1 AND used_at IS NULL",
        )
        .bind(conf.id)
        .bind(now)
        .execute(&mut *tx)
        .await
        .map_err(|e| map_db_error(e, "consume order_confirmation"))?;

        if updated_conf.rows_affected() != 1 {
            return Err(DomainError::conflict(
                "CONFIRMATION_ALREADY_USED",
                "This order confirmation was already used.",
                None,
            ));
        }

        let order_id = Uuid::new_v4();
        let next_transition_at =
            now + Duration::milliseconds(i64::try_from(params.simulator_step_ms).unwrap_or(15_000));

        sqlx::query(
            "INSERT INTO orders ( \
                 id, user_id, restaurant_id, confirmation_id, idempotency_key, status, \
                 subtotal_inr, delivery_fee_inr, tax_inr, total_inr, eta_minutes, \
                 delivery_address, delivery_lat, delivery_lng, high_value_confirmed, \
                 next_transition_at, placed_at, updated_at \
             ) VALUES ( \
                 $1, $2, $3, $4, $5, $6, \
                 $7, $8, $9, $10, $11, \
                 $12, $13, $14, $15, \
                 $16, $17, $17 \
             )",
        )
        .bind(order_id)
        .bind(fresh_user.id)
        .bind(&restaurant.id)
        .bind(conf.id)
        .bind(&params.idempotency_key)
        .bind(OrderStatus::Placed.as_str())
        .bind(pricing_summary.subtotal_inr)
        .bind(pricing_summary.delivery_fee_inr)
        .bind(pricing_summary.tax_inr)
        .bind(pricing_summary.total_inr)
        .bind(eta_minutes)
        .bind(&fresh_user.address)
        .bind(fresh_user.lat)
        .bind(fresh_user.lng)
        .bind(params.high_value_confirmed)
        .bind(next_transition_at)
        .bind(now)
        .execute(&mut *tx)
        .await
        .map_err(|e| match &e {
            sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
                DomainError::conflict(
                    "CONFIRMATION_ALREADY_USED",
                    "This order was already placed.",
                    None,
                )
            }
            _ => map_db_error(e, "insert order"),
        })?;

        // Batch-insert order_items in a single statement (no N+1 inserts).
        let mut item_qb: QueryBuilder<Postgres> = QueryBuilder::new(
            "INSERT INTO order_items (order_id, dish_id, dish_name, veg_type, jain_friendly, unit_price_inr, quantity, line_total_inr) ",
        );
        item_qb.push_values(&cart.items, |mut b, item| {
            b.push_bind(order_id)
                .push_bind(&item.dish_id)
                .push_bind(&item.dish_name)
                .push_bind(item.veg_type.as_str())
                .push_bind(item.jain_friendly)
                .push_bind(item.unit_price_inr)
                .push_bind(item.quantity)
                .push_bind(item.line_total_inr);
        });
        item_qb
            .build()
            .execute(&mut *tx)
            .await
            .map_err(|e| map_db_error(e, "insert order_items"))?;

        sqlx::query(
            "INSERT INTO order_status_events (order_id, from_status, to_status, note, created_at) \
             VALUES ($1, NULL, $2, $3, $4)",
        )
        .bind(order_id)
        .bind(OrderStatus::Placed.as_str())
        .bind("Order placed")
        .bind(now)
        .execute(&mut *tx)
        .await
        .map_err(|e| map_db_error(e, "insert initial order_status_event"))?;

        sqlx::query("DELETE FROM cart_items WHERE cart_user_id = $1")
            .bind(fresh_user.id)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_db_error(e, "clear cart items after order"))?;

        sqlx::query(
            "UPDATE carts SET restaurant_id = NULL, version = version + 1, updated_at = NOW() WHERE user_id = $1",
        )
        .bind(fresh_user.id)
        .execute(&mut *tx)
        .await
        .map_err(|e| map_db_error(e, "reset cart after order"))?;

        let order = Order {
            id: order_id,
            user_id: fresh_user.id,
            restaurant_id: restaurant.id.clone(),
            restaurant_name: restaurant.name.clone(),
            status: OrderStatus::Placed,
            subtotal_inr: pricing_summary.subtotal_inr,
            delivery_fee_inr: pricing_summary.delivery_fee_inr,
            tax_inr: pricing_summary.tax_inr,
            total_inr: pricing_summary.total_inr,
            eta_minutes,
            delivery_address: fresh_user.address,
            high_value_confirmed: params.high_value_confirmed,
            cancel_reason: None,
            placed_at: now,
            updated_at: now,
            cancelled_at: None,
            delivered_at: None,
            items: cart
                .items
                .into_iter()
                .map(|i| OrderItem {
                    dish_id: i.dish_id,
                    dish_name: i.dish_name,
                    veg_type: i.veg_type,
                    jain_friendly: i.jain_friendly,
                    unit_price_inr: i.unit_price_inr,
                    quantity: i.quantity,
                    line_total_inr: i.line_total_inr,
                })
                .collect(),
            status_history: vec![OrderStatusEvent {
                from_status: None,
                to_status: OrderStatus::Placed,
                note: Some("Order placed".to_string()),
                created_at: now,
            }],
        };

        tx.commit()
            .await
            .map_err(|e| map_db_error(e, "commit place_order"))?;

        self.metrics.observe_db("order_place", start.elapsed());
        Ok(order)
    }

    async fn list_orders(
        &self,
        user_id: Uuid,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<Order>, DomainError> {
        let start = Instant::now();
        let rows = sqlx::query(
            "SELECT o.id, o.user_id, o.restaurant_id, r.name AS restaurant_name, o.status, \
                    o.subtotal_inr, o.delivery_fee_inr, o.tax_inr, o.total_inr, o.eta_minutes, \
                    o.delivery_address, o.high_value_confirmed, o.cancel_reason, \
                    o.placed_at, o.updated_at, o.cancelled_at, o.delivered_at \
             FROM orders o \
             JOIN restaurants r ON r.id = o.restaurant_id \
             WHERE o.user_id = $1 \
             ORDER BY o.placed_at DESC, o.id DESC \
             LIMIT $2 OFFSET $3",
        )
        .bind(user_id)
        .bind(limit)
        .bind(offset)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| map_db_error(e, "list_orders"))?;

        if rows.is_empty() {
            self.metrics.observe_db("order_list", start.elapsed());
            return Ok(Vec::new());
        }

        let order_ids: Vec<Uuid> = rows.iter().map(|r| r.get("id")).collect();
        let mut items_map = load_items_for_orders(&self.pool, &order_ids).await?;
        let mut events_map = load_events_for_orders(&self.pool, &order_ids).await?;

        let mut orders = Vec::with_capacity(rows.len());
        for row in rows {
            let id: Uuid = row.get("id");
            let items = items_map.remove(&id).unwrap_or_default();
            let history = events_map.remove(&id).unwrap_or_default();
            orders.push(row_to_order(&row, items, history)?);
        }

        self.metrics.observe_db("order_list", start.elapsed());
        Ok(orders)
    }

    async fn get_order(&self, user_id: Uuid, order_id: Uuid) -> Result<Order, DomainError> {
        let start = Instant::now();
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| map_db_error(e, "begin get_order"))?;
        let order = fetch_order_by_id_tx(&mut tx, user_id, order_id)
            .await?
            .ok_or_else(|| DomainError::not_found("ORDER_NOT_FOUND", "Order not found."))?;
        tx.commit()
            .await
            .map_err(|e| map_db_error(e, "commit get_order"))?;
        self.metrics.observe_db("order_get", start.elapsed());
        Ok(order)
    }

    async fn cancel_order(
        &self,
        user_id: Uuid,
        order_id: Uuid,
        reason: Option<String>,
    ) -> Result<Order, DomainError> {
        let start = Instant::now();
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| map_db_error(e, "begin cancel_order"))?;

        let locked =
            sqlx::query("SELECT status FROM orders WHERE id = $1 AND user_id = $2 FOR UPDATE")
                .bind(order_id)
                .bind(user_id)
                .fetch_optional(&mut *tx)
                .await
                .map_err(|e| map_db_error(e, "lock order for cancel"))?
                .ok_or_else(|| DomainError::not_found("ORDER_NOT_FOUND", "Order not found."))?;

        let current_str: String = locked.get("status");
        let current: OrderStatus = current_str.parse()?;

        if !current.can_transition_to(OrderStatus::Cancelled) {
            let readable = current.as_str().replace('_', " ").to_ascii_lowercase();
            return Err(DomainError::conflict(
                "ORDER_NOT_CANCELLABLE",
                format!("This order can no longer be cancelled (currently {readable})."),
                Some(json!({ "order_id": order_id, "status": current.as_str() })),
            ));
        }

        let now = Utc::now();
        let note = reason
            .clone()
            .unwrap_or_else(|| "Cancelled by user".to_string());

        sqlx::query(
            "UPDATE orders \
             SET status = 'CANCELLED', \
                 cancel_reason = $2, \
                 cancelled_at = $3, \
                 next_transition_at = NULL, \
                 updated_at = $3 \
             WHERE id = $1",
        )
        .bind(order_id)
        .bind(&reason)
        .bind(now)
        .execute(&mut *tx)
        .await
        .map_err(|e| map_db_error(e, "update order cancelled"))?;

        sqlx::query(
            "INSERT INTO order_status_events (order_id, from_status, to_status, note, created_at) \
             VALUES ($1, $2, 'CANCELLED', $3, $4)",
        )
        .bind(order_id)
        .bind(current.as_str())
        .bind(&note)
        .bind(now)
        .execute(&mut *tx)
        .await
        .map_err(|e| map_db_error(e, "insert cancel event"))?;

        let order = fetch_order_by_id_tx(&mut tx, user_id, order_id)
            .await?
            .ok_or_else(|| DomainError::internal("Cancelled order vanished."))?;

        tx.commit()
            .await
            .map_err(|e| map_db_error(e, "commit cancel_order"))?;

        self.metrics.observe_db("order_cancel", start.elapsed());
        Ok(order)
    }

    async fn get_favorites(
        &self,
        user: &User,
        limit: i64,
    ) -> Result<Vec<FavoriteDish>, DomainError> {
        let start = Instant::now();
        let rows = sqlx::query(
            "SELECT oi.dish_id, d.name AS dish_name, d.veg_type, d.jain_friendly, \
                    d.price AS current_price, d.is_available, d.allergens, \
                    o.restaurant_id, r.name AS restaurant_name, r.is_open AS restaurant_is_open, \
                    COUNT(*)::bigint AS order_count, MAX(o.placed_at) AS last_ordered_at \
             FROM orders o \
             JOIN order_items oi ON oi.order_id = o.id \
             JOIN restaurants r ON r.id = o.restaurant_id \
             JOIN dishes d ON d.id = oi.dish_id \
             WHERE o.user_id = $1 AND o.status <> 'CANCELLED' \
             GROUP BY oi.dish_id, d.name, d.veg_type, d.jain_friendly, d.price, \
                      d.is_available, d.allergens, o.restaurant_id, r.name, r.is_open \
             ORDER BY COUNT(*) DESC, MAX(o.placed_at) DESC \
             LIMIT $2",
        )
        .bind(user.id)
        .bind(limit.clamp(1, 20))
        .fetch_all(&self.pool)
        .await
        .map_err(|e| map_db_error(e, "get_favorites"))?;

        let mut favs = Vec::with_capacity(rows.len());
        for row in rows {
            let veg_raw: String = row.get("veg_type");
            let veg_type: VegType = veg_raw.parse().map_err(|_| {
                DomainError::internal(format!("Invalid veg_type in dishes: {veg_raw}"))
            })?;
            let restaurant_id: String = row.get("restaurant_id");
            let restaurant_is_open: bool = row.get("restaurant_is_open");
            let dish_snapshot = Dish {
                id: row.get("dish_id"),
                restaurant_id: restaurant_id.clone(),
                name: row.get("dish_name"),
                veg_type,
                jain_friendly: row.get("jain_friendly"),
                spice_level: 0,
                allergens: row.get("allergens"),
                price: row.get("current_price"),
                prep_minutes: 0,
                rating: 0.0,
                is_available: row.get("is_available"),
                image_key: None,
            };
            let mut blocked_reasons = crate::domain::rules::dish_block_reasons(
                &dish_snapshot,
                user.diet,
                &user.allergens,
            );
            if !restaurant_is_open {
                blocked_reasons.push("RESTAURANT_CLOSED".to_string());
            }
            favs.push(FavoriteDish {
                dish_id: dish_snapshot.id,
                dish_name: dish_snapshot.name,
                veg_type,
                jain_friendly: dish_snapshot.jain_friendly,
                price_inr: dish_snapshot.price,
                restaurant_id,
                restaurant_name: row.get("restaurant_name"),
                restaurant_is_open,
                order_count: row.get("order_count"),
                last_ordered_at: row.get("last_ordered_at"),
                compatible_with_profile: blocked_reasons.is_empty(),
                blocked_reasons,
            });
        }

        self.metrics.observe_db("order_favorites", start.elapsed());
        Ok(favs)
    }
}

fn validate_cart_for_checkout<'a>(
    cart: &'a CartView,
    user: &User,
) -> Result<(&'a crate::domain::order::CartRestaurantInfo, i32), DomainError> {
    let Some(ref restaurant) = cart.restaurant else {
        return Err(DomainError::bad_request(
            "EMPTY_CART",
            "Your cart is empty. Add at least one dish before ordering.",
            None,
        ));
    };
    if cart.items.is_empty() {
        return Err(DomainError::bad_request(
            "EMPTY_CART",
            "Your cart is empty. Add at least one dish before ordering.",
            None,
        ));
    }
    if !restaurant.is_open {
        return Err(DomainError::conflict(
            "RESTAURANT_CLOSED",
            format!(
                "Restaurant {} ({}) is currently closed and cannot accept orders.",
                restaurant.id, restaurant.name
            ),
            Some(json!({ "restaurant_id": restaurant.id })),
        ));
    }

    for item in &cart.items {
        let dish_snapshot = Dish {
            id: item.dish_id.clone(),
            restaurant_id: restaurant.id.clone(),
            name: item.dish_name.clone(),
            veg_type: item.veg_type,
            jain_friendly: item.jain_friendly,
            spice_level: item.spice_level,
            allergens: item.allergens.clone(),
            price: item.unit_price_inr,
            prep_minutes: item.prep_minutes,
            rating: 0.0,
            is_available: item.is_available,
            image_key: None,
        };
        validate_dish_for_user(
            &dish_snapshot,
            restaurant.is_open,
            &restaurant.id,
            user.diet,
            &user.allergens,
        )?;
    }

    let eta_minutes = cart.eta_minutes.unwrap_or(20).max(1);
    Ok((restaurant, eta_minutes))
}

async fn fetch_order_by_id_tx(
    tx: &mut Transaction<'_, Postgres>,
    user_id: Uuid,
    order_id: Uuid,
) -> Result<Option<Order>, DomainError> {
    let row = sqlx::query(
        "SELECT o.id, o.user_id, o.restaurant_id, r.name AS restaurant_name, o.status, \
                o.subtotal_inr, o.delivery_fee_inr, o.tax_inr, o.total_inr, o.eta_minutes, \
                o.delivery_address, o.high_value_confirmed, o.cancel_reason, \
                o.placed_at, o.updated_at, o.cancelled_at, o.delivered_at \
         FROM orders o \
         JOIN restaurants r ON r.id = o.restaurant_id \
         WHERE o.id = $1 AND o.user_id = $2",
    )
    .bind(order_id)
    .bind(user_id)
    .fetch_optional(&mut **tx)
    .await
    .map_err(|e| map_db_error(e, "fetch_order_by_id"))?;

    let Some(row) = row else {
        return Ok(None);
    };

    let item_rows = sqlx::query(
        "SELECT dish_id, dish_name, veg_type, jain_friendly, unit_price_inr, quantity, line_total_inr \
         FROM order_items WHERE order_id = $1 ORDER BY dish_id ASC",
    )
    .bind(order_id)
    .fetch_all(&mut **tx)
    .await
    .map_err(|e| map_db_error(e, "fetch order_items"))?;

    let event_rows = sqlx::query(
        "SELECT from_status, to_status, note, created_at \
         FROM order_status_events WHERE order_id = $1 ORDER BY created_at ASC, id ASC",
    )
    .bind(order_id)
    .fetch_all(&mut **tx)
    .await
    .map_err(|e| map_db_error(e, "fetch order_status_events"))?;

    let items: Vec<OrderItem> = item_rows
        .iter()
        .map(row_to_order_item)
        .collect::<Result<_, _>>()?;
    let history: Vec<OrderStatusEvent> = event_rows
        .iter()
        .map(row_to_event)
        .collect::<Result<_, _>>()?;

    Ok(Some(row_to_order(&row, items, history)?))
}

async fn load_items_for_orders(
    pool: &PgPool,
    order_ids: &[Uuid],
) -> Result<HashMap<Uuid, Vec<OrderItem>>, DomainError> {
    let rows = sqlx::query(
        "SELECT order_id, dish_id, dish_name, veg_type, jain_friendly, unit_price_inr, quantity, line_total_inr \
         FROM order_items WHERE order_id = ANY($1) ORDER BY dish_id ASC",
    )
    .bind(order_ids)
    .fetch_all(pool)
    .await
    .map_err(|e| map_db_error(e, "batch load order_items"))?;

    let mut map: HashMap<Uuid, Vec<OrderItem>> = HashMap::new();
    for row in rows {
        let oid: Uuid = row.get("order_id");
        map.entry(oid).or_default().push(row_to_order_item(&row)?);
    }
    Ok(map)
}

async fn load_events_for_orders(
    pool: &PgPool,
    order_ids: &[Uuid],
) -> Result<HashMap<Uuid, Vec<OrderStatusEvent>>, DomainError> {
    let rows = sqlx::query(
        "SELECT order_id, from_status, to_status, note, created_at \
         FROM order_status_events WHERE order_id = ANY($1) ORDER BY created_at ASC, id ASC",
    )
    .bind(order_ids)
    .fetch_all(pool)
    .await
    .map_err(|e| map_db_error(e, "batch load order_status_events"))?;

    let mut map: HashMap<Uuid, Vec<OrderStatusEvent>> = HashMap::new();
    for row in rows {
        let oid: Uuid = row.get("order_id");
        map.entry(oid).or_default().push(row_to_event(&row)?);
    }
    Ok(map)
}

fn row_to_confirmation(row: &PgRow) -> OrderConfirmationRecord {
    OrderConfirmationRecord {
        id: row.get("id"),
        user_id: row.get("user_id"),
        restaurant_id: row.get("restaurant_id"),
        cart_version: row.get("cart_version"),
        cart_snapshot_hash: row.get("cart_snapshot_hash"),
        subtotal_inr: row.get("subtotal_inr"),
        delivery_fee_inr: row.get("delivery_fee_inr"),
        tax_inr: row.get("tax_inr"),
        total_inr: row.get("total_inr"),
        eta_minutes: row.get("eta_minutes"),
        delivery_address: row.get("delivery_address"),
        requires_high_value_reconfirm: row.get("requires_high_value_reconfirm"),
        expires_at: row.get("expires_at"),
        used_at: row.get("used_at"),
    }
}

fn row_to_order_item(row: &PgRow) -> Result<OrderItem, DomainError> {
    let veg_raw: String = row.get("veg_type");
    let veg_type: VegType = veg_raw.parse().map_err(|_| {
        DomainError::internal(format!("Invalid veg_type in order_items: {veg_raw}"))
    })?;
    Ok(OrderItem {
        dish_id: row.get("dish_id"),
        dish_name: row.get("dish_name"),
        veg_type,
        jain_friendly: row.get("jain_friendly"),
        unit_price_inr: row.get("unit_price_inr"),
        quantity: row.get("quantity"),
        line_total_inr: row.get("line_total_inr"),
    })
}

fn row_to_event(row: &PgRow) -> Result<OrderStatusEvent, DomainError> {
    let from_raw: Option<String> = row.get("from_status");
    let from_status = match from_raw {
        Some(s) => Some(s.parse::<OrderStatus>()?),
        None => None,
    };
    let to_raw: String = row.get("to_status");
    Ok(OrderStatusEvent {
        from_status,
        to_status: to_raw.parse::<OrderStatus>()?,
        note: row.get("note"),
        created_at: row.get("created_at"),
    })
}

fn row_to_order(
    row: &PgRow,
    items: Vec<OrderItem>,
    status_history: Vec<OrderStatusEvent>,
) -> Result<Order, DomainError> {
    let status_raw: String = row.get("status");
    Ok(Order {
        id: row.get("id"),
        user_id: row.get("user_id"),
        restaurant_id: row.get("restaurant_id"),
        restaurant_name: row.get("restaurant_name"),
        status: status_raw.parse::<OrderStatus>()?,
        subtotal_inr: row.get("subtotal_inr"),
        delivery_fee_inr: row.get("delivery_fee_inr"),
        tax_inr: row.get("tax_inr"),
        total_inr: row.get("total_inr"),
        eta_minutes: row.get("eta_minutes"),
        delivery_address: row.get("delivery_address"),
        high_value_confirmed: row.get("high_value_confirmed"),
        cancel_reason: row.get("cancel_reason"),
        placed_at: row.get("placed_at"),
        updated_at: row.get("updated_at"),
        cancelled_at: row.get("cancelled_at"),
        delivered_at: row.get("delivered_at"),
        items,
        status_history,
    })
}
