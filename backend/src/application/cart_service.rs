//! Cart management use cases with deterministic guardrails.

use std::sync::Arc;

use crate::application::ports::CartRepository;
use crate::domain::errors::DomainError;
use crate::domain::order::{CartView, PricingConfig};
use crate::domain::rules::validate_quantity;
use crate::domain::user::User;

#[derive(Clone)]
pub struct CartService {
    carts: Arc<dyn CartRepository>,
    pricing: PricingConfig,
}

impl CartService {
    pub fn new(carts: Arc<dyn CartRepository>, pricing: PricingConfig) -> Self {
        Self { carts, pricing }
    }

    pub async fn view_cart(&self, user: &User) -> Result<CartView, DomainError> {
        self.carts.get_cart(user, self.pricing).await
    }

    pub async fn add_item(
        &self,
        user: &User,
        dish_id: &str,
        quantity: i32,
    ) -> Result<CartView, DomainError> {
        let dish_id = dish_id.trim();
        if dish_id.is_empty() {
            return Err(DomainError::bad_request(
                "INVALID_INPUT",
                "dish_id is required.",
                None,
            ));
        }
        validate_quantity(quantity, false)?;
        self.carts
            .add_item(user, dish_id, quantity, self.pricing)
            .await
    }

    pub async fn update_item(
        &self,
        user: &User,
        dish_id: &str,
        quantity: i32,
    ) -> Result<CartView, DomainError> {
        let dish_id = dish_id.trim();
        if dish_id.is_empty() {
            return Err(DomainError::bad_request(
                "INVALID_INPUT",
                "dish_id is required.",
                None,
            ));
        }
        validate_quantity(quantity, true)?;
        self.carts
            .set_item_quantity(user, dish_id, quantity, self.pricing)
            .await
    }

    pub async fn remove_item(&self, user: &User, dish_id: &str) -> Result<CartView, DomainError> {
        let dish_id = dish_id.trim();
        if dish_id.is_empty() {
            return Err(DomainError::bad_request(
                "INVALID_INPUT",
                "dish_id is required.",
                None,
            ));
        }
        self.carts.remove_item(user, dish_id, self.pricing).await
    }

    pub async fn clear_cart(&self, user: &User) -> Result<CartView, DomainError> {
        self.carts.clear_cart(user, self.pricing).await
    }
}
