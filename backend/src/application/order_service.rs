//! Order preview, placement, tracking, and cancellation use cases.

use std::sync::Arc;

use tokio::sync::Notify;
use uuid::Uuid;

use crate::application::ports::{OrderRepository, PlaceOrderParams};
use crate::domain::errors::DomainError;
use crate::domain::order::{FavoriteDish, Order, OrderPreview, OrderPushEvent, PricingConfig};
use crate::domain::user::User;
use crate::infrastructure::order_bus::OrderEventBus;

const DEFAULT_ORDER_LIMIT: i64 = 20;
const MAX_ORDER_LIMIT: i64 = 100;

#[derive(Clone)]
pub struct OrderService {
    orders: Arc<dyn OrderRepository>,
    pricing: PricingConfig,
    confirmation_ttl_secs: u64,
    simulator_step_ms: u64,
    event_bus: OrderEventBus,
    simulator_wake: Option<Arc<Notify>>,
}

impl OrderService {
    pub fn new(
        orders: Arc<dyn OrderRepository>,
        pricing: PricingConfig,
        confirmation_ttl_secs: u64,
        simulator_step_ms: u64,
    ) -> Self {
        Self {
            orders,
            pricing,
            confirmation_ttl_secs: confirmation_ttl_secs.max(1),
            simulator_step_ms: simulator_step_ms.max(100),
            event_bus: OrderEventBus::new(),
            simulator_wake: None,
        }
    }

    pub fn with_event_bus(mut self, bus: OrderEventBus) -> Self {
        self.event_bus = bus;
        self
    }

    pub fn with_simulator_wake(mut self, wake: Arc<Notify>) -> Self {
        self.simulator_wake = Some(wake);
        self
    }

    pub fn pricing(&self) -> PricingConfig {
        self.pricing
    }

    pub async fn preview_order(&self, user: &User) -> Result<OrderPreview, DomainError> {
        self.orders
            .preview_order(user, self.pricing, self.confirmation_ttl_secs)
            .await
    }

    pub async fn place_order(
        &self,
        user: &User,
        confirmation_id: Uuid,
        high_value_confirmed: bool,
        idempotency_key: Option<String>,
    ) -> Result<Order, DomainError> {
        let idempotency_key = idempotency_key.and_then(|k| {
            let trimmed = k.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.to_string())
            }
        });
        if let Some(ref key) = idempotency_key
            && key.len() > 128
        {
            return Err(DomainError::bad_request(
                "INVALID_INPUT",
                "Idempotency-Key must be at most 128 characters.",
                None,
            ));
        }

        let order = self
            .orders
            .place_order(PlaceOrderParams {
                user: user.clone(),
                confirmation_id,
                high_value_confirmed,
                idempotency_key,
                pricing: self.pricing,
                simulator_step_ms: self.simulator_step_ms,
            })
            .await?;

        self.event_bus.publish(OrderPushEvent {
            user_id: order.user_id,
            order_id: order.id,
            restaurant_name: order.restaurant_name.clone(),
            from_status: None,
            to_status: order.status,
            note: Some("Order placed".to_string()),
            updated_at: order.updated_at,
        });
        if let Some(ref wake) = self.simulator_wake {
            wake.notify_one();
        }
        Ok(order)
    }

    pub async fn list_orders(
        &self,
        user_id: Uuid,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<Order>, DomainError> {
        if offset < 0 {
            return Err(DomainError::bad_request(
                "INVALID_INPUT",
                "offset must be >= 0.",
                None,
            ));
        }
        let limit = if limit <= 0 {
            DEFAULT_ORDER_LIMIT
        } else {
            limit.min(MAX_ORDER_LIMIT)
        };
        self.orders.list_orders(user_id, limit, offset).await
    }

    pub async fn get_order(&self, user_id: Uuid, order_id: Uuid) -> Result<Order, DomainError> {
        self.orders.get_order(user_id, order_id).await
    }

    pub async fn cancel_order(
        &self,
        user_id: Uuid,
        order_id: Uuid,
        reason: Option<String>,
    ) -> Result<Order, DomainError> {
        let reason = reason.and_then(|r| {
            let trimmed = r.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.chars().take(500).collect())
            }
        });
        let order = self.orders.cancel_order(user_id, order_id, reason).await?;
        let from_status = order.status_history.last().and_then(|e| e.from_status);
        self.event_bus.publish(OrderPushEvent {
            user_id: order.user_id,
            order_id: order.id,
            restaurant_name: order.restaurant_name.clone(),
            from_status,
            to_status: order.status,
            note: order
                .cancel_reason
                .clone()
                .or_else(|| Some("Cancelled by user".to_string())),
            updated_at: order.updated_at,
        });
        Ok(order)
    }

    /// Returns the authenticated user's most frequently ordered dishes (G2 preference memory).
    pub async fn get_favorites(
        &self,
        user: &User,
        limit: i64,
    ) -> Result<Vec<FavoriteDish>, DomainError> {
        self.orders.get_favorites(user, limit.clamp(1, 20)).await
    }
}
