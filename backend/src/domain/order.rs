//! Cart, confirmation, and order domain models + lifecycle state machine.

use std::str::FromStr;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::domain::catalog::VegType;
use crate::domain::errors::DomainError;

/// Strict order lifecycle states.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum OrderStatus {
    Placed,
    Accepted,
    Preparing,
    OutForDelivery,
    Delivered,
    Cancelled,
}

impl OrderStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Placed => "PLACED",
            Self::Accepted => "ACCEPTED",
            Self::Preparing => "PREPARING",
            Self::OutForDelivery => "OUT_FOR_DELIVERY",
            Self::Delivered => "DELIVERED",
            Self::Cancelled => "CANCELLED",
        }
    }

    /// Returns the next simulator-driven state, or `None` for terminal states.
    pub fn next_lifecycle_state(self) -> Option<Self> {
        match self {
            Self::Placed => Some(Self::Accepted),
            Self::Accepted => Some(Self::Preparing),
            Self::Preparing => Some(Self::OutForDelivery),
            Self::OutForDelivery => Some(Self::Delivered),
            Self::Delivered | Self::Cancelled => None,
        }
    }

    /// Whether a user is allowed to cancel an order in this state.
    pub fn is_cancellable(self) -> bool {
        matches!(self, Self::Placed | Self::Accepted | Self::Preparing)
    }

    /// Checks whether transitioning `self -> next` is legal.
    pub fn can_transition_to(self, next: Self) -> bool {
        match next {
            Self::Cancelled => self.is_cancellable(),
            _ => self.next_lifecycle_state() == Some(next),
        }
    }
}

impl FromStr for OrderStatus {
    type Err = DomainError;

    fn from_str(raw: &str) -> Result<Self, Self::Err> {
        match raw {
            "PLACED" => Ok(Self::Placed),
            "ACCEPTED" => Ok(Self::Accepted),
            "PREPARING" => Ok(Self::Preparing),
            "OUT_FOR_DELIVERY" => Ok(Self::OutForDelivery),
            "DELIVERED" => Ok(Self::Delivered),
            "CANCELLED" => Ok(Self::Cancelled),
            other => Err(DomainError::internal(format!(
                "Unknown order status in database: {other}"
            ))),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct PricingSummary {
    pub subtotal_inr: i32,
    pub delivery_fee_inr: i32,
    pub tax_inr: i32,
    pub total_inr: i32,
}

#[derive(Debug, Clone, Serialize)]
pub struct CartItemDetail {
    pub dish_id: String,
    pub dish_name: String,
    pub veg_type: VegType,
    pub jain_friendly: bool,
    pub spice_level: i16,
    pub allergens: Vec<String>,
    pub unit_price_inr: i32,
    pub quantity: i32,
    pub line_total_inr: i32,
    pub prep_minutes: i16,
    pub is_available: bool,
    pub image_key: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CartRestaurantInfo {
    pub id: String,
    pub name: String,
    pub city: String,
    pub is_open: bool,
    pub lat: f64,
    pub lng: f64,
    pub image_key: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct CartView {
    pub restaurant: Option<CartRestaurantInfo>,
    pub items: Vec<CartItemDetail>,
    pub subtotal_inr: i32,
    pub delivery_fee_inr: i32,
    pub tax_inr: i32,
    pub total_inr: i32,
    pub eta_minutes: Option<i32>,
    pub requires_high_value_reconfirm: bool,
    pub version: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct OrderPreview {
    pub confirmation_id: Uuid,
    pub expires_at: DateTime<Utc>,
    pub restaurant_id: String,
    pub restaurant_name: String,
    pub items: Vec<CartItemDetail>,
    pub subtotal_inr: i32,
    pub delivery_fee_inr: i32,
    pub tax_inr: i32,
    pub total_inr: i32,
    pub eta_minutes: i32,
    pub delivery_address: String,
    pub requires_high_value_reconfirm: bool,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct OrderConfirmationRecord {
    pub id: Uuid,
    pub user_id: Uuid,
    pub restaurant_id: String,
    pub cart_version: i64,
    pub cart_snapshot_hash: String,
    pub subtotal_inr: i32,
    pub delivery_fee_inr: i32,
    pub tax_inr: i32,
    pub total_inr: i32,
    pub eta_minutes: i32,
    pub delivery_address: String,
    pub requires_high_value_reconfirm: bool,
    pub expires_at: DateTime<Utc>,
    pub used_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize)]
pub struct OrderItem {
    pub dish_id: String,
    pub dish_name: String,
    pub veg_type: VegType,
    pub jain_friendly: bool,
    pub unit_price_inr: i32,
    pub quantity: i32,
    pub line_total_inr: i32,
}

#[derive(Debug, Clone, Serialize)]
pub struct OrderStatusEvent {
    pub from_status: Option<OrderStatus>,
    pub to_status: OrderStatus,
    pub note: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Order {
    pub id: Uuid,
    pub user_id: Uuid,
    pub restaurant_id: String,
    pub restaurant_name: String,
    pub status: OrderStatus,
    pub subtotal_inr: i32,
    pub delivery_fee_inr: i32,
    pub tax_inr: i32,
    pub total_inr: i32,
    pub eta_minutes: i32,
    pub delivery_address: String,
    pub high_value_confirmed: bool,
    pub cancel_reason: Option<String>,
    pub placed_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub cancelled_at: Option<DateTime<Utc>>,
    pub delivered_at: Option<DateTime<Utc>>,
    pub items: Vec<OrderItem>,
    pub status_history: Vec<OrderStatusEvent>,
}

/// Pricing parameters loaded from runtime configuration.
#[derive(Debug, Clone, Copy)]
pub struct PricingConfig {
    pub delivery_fee_inr: i32,
    pub free_delivery_min_inr: i32,
    pub tax_rate_bps: i32,
}

/// User favorite dish derived from past non-cancelled orders (G2 preference memory).
#[derive(Debug, Clone, Serialize)]
pub struct FavoriteDish {
    pub dish_id: String,
    pub dish_name: String,
    pub veg_type: VegType,
    pub jain_friendly: bool,
    pub price_inr: i32,
    pub restaurant_id: String,
    pub restaurant_name: String,
    pub restaurant_is_open: bool,
    pub order_count: i64,
    pub last_ordered_at: DateTime<Utc>,
    pub compatible_with_profile: bool,
    pub blocked_reasons: Vec<String>,
}

/// Real-time order status update pushed over `GET /api/orders/stream` (G3).
#[derive(Debug, Clone, Serialize)]
pub struct OrderPushEvent {
    #[serde(skip_serializing)]
    pub user_id: Uuid,
    pub order_id: Uuid,
    pub restaurant_name: String,
    pub from_status: Option<OrderStatus>,
    pub to_status: OrderStatus,
    pub note: Option<String>,
    pub updated_at: DateTime<Utc>,
}
