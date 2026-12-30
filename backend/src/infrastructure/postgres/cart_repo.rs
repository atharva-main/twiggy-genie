//! PostgreSQL implementation of `CartRepository` with transactional safety checks.

use std::sync::Arc;
use std::time::Instant;

use async_trait::async_trait;
use serde_json::json;
use sqlx::{PgPool, Postgres, Row, Transaction};
use uuid::Uuid;

use crate::application::ports::CartRepository;
use crate::domain::catalog::VegType;
use crate::domain::errors::DomainError;
use crate::domain::order::{CartItemDetail, CartRestaurantInfo, CartView, PricingConfig};
use crate::domain::rules::{
    MAX_ITEM_QUANTITY, compute_pricing, estimate_eta_minutes, haversine_km,
    requires_high_value_reconfirm, validate_dish_for_user,
};
use crate::domain::user::User;
use crate::infrastructure::metrics::Metrics;
use crate::infrastructure::postgres::catalog_repo::row_to_dish;
use crate::infrastructure::postgres::map_db_error;
use crate::infrastructure::postgres::user_repo::row_to_user;

pub struct PgCartRepository {
    pool: PgPool,
    metrics: Arc<Metrics>,
}

impl PgCartRepository {
    pub fn new(pool: PgPool, metrics: Arc<Metrics>) -> Self {
        Self { pool, metrics }
    }
}

#[async_trait]
impl CartRepository for PgCartRepository {
    async fn get_cart(&self, user: &User, pricing: PricingConfig) -> Result<CartView, DomainError> {
        let start = Instant::now();
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| map_db_error(e, "begin get_cart"))?;
        let cart = load_cart_view(&mut tx, user, pricing).await?;
        tx.commit()
            .await
            .map_err(|e| map_db_error(e, "commit get_cart"))?;
        self.metrics.observe_db("cart_get", start.elapsed());
        Ok(cart)
    }

    async fn add_item(
        &self,
        user: &User,
        dish_id: &str,
        quantity: i32,
        pricing: PricingConfig,
    ) -> Result<CartView, DomainError> {
        let start = Instant::now();
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| map_db_error(e, "begin add_item"))?;

        let (cart_restaurant_id, _version) = lock_or_create_cart(&mut tx, user.id).await?;
        let fresh_user = load_user_in_tx(&mut tx, user.id).await?;

        let dish_row = sqlx::query(
            "SELECT d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly, d.spice_level, \
                    d.allergens, d.price, d.prep_minutes, d.rating::float8 AS rating, d.is_available, d.image_key, \
                    r.is_open AS restaurant_is_open \
             FROM dishes d \
             JOIN restaurants r ON r.id = d.restaurant_id \
             WHERE d.id = $1",
        )
        .bind(dish_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| map_db_error(e, "fetch dish for add_item"))?
        .ok_or_else(|| {
            DomainError::not_found("DISH_NOT_FOUND", format!("Dish '{dish_id}' not found."))
        })?;

        let dish = row_to_dish(&dish_row)?;
        let restaurant_is_open: bool = dish_row.get("restaurant_is_open");

        validate_dish_for_user(
            &dish,
            restaurant_is_open,
            &dish.restaurant_id,
            fresh_user.diet,
            &fresh_user.allergens,
        )?;

        if let Some(ref current_rest_id) = cart_restaurant_id
            && current_rest_id != &dish.restaurant_id
        {
            return Err(DomainError::conflict(
                "MIXED_RESTAURANT_CART",
                format!(
                    "Your cart has items from another restaurant ({current_rest_id}). Clear your cart to order from {}.",
                    dish.restaurant_id
                ),
                Some(json!({
                    "current_restaurant_id": current_rest_id,
                    "requested_restaurant_id": dish.restaurant_id,
                })),
            ));
        }

        let existing_qty: Option<i32> = sqlx::query_scalar(
            "SELECT quantity FROM cart_items WHERE cart_user_id = $1 AND dish_id = $2",
        )
        .bind(user.id)
        .bind(&dish.id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| map_db_error(e, "fetch existing cart item"))?;

        let new_qty = existing_qty.unwrap_or(0).saturating_add(quantity);
        if new_qty > MAX_ITEM_QUANTITY {
            return Err(DomainError::bad_request(
                "INVALID_QUANTITY",
                format!(
                    "Total quantity for dish {} cannot exceed {MAX_ITEM_QUANTITY}.",
                    dish.id
                ),
                Some(json!({ "dish_id": dish.id, "max": MAX_ITEM_QUANTITY, "attempted": new_qty })),
            ));
        }

        sqlx::query(
            "INSERT INTO cart_items (cart_user_id, dish_id, quantity, updated_at) \
             VALUES ($1, $2, $3, NOW()) \
             ON CONFLICT (cart_user_id, dish_id) DO UPDATE \
             SET quantity = EXCLUDED.quantity, updated_at = NOW()",
        )
        .bind(user.id)
        .bind(&dish.id)
        .bind(new_qty)
        .execute(&mut *tx)
        .await
        .map_err(|e| map_db_error(e, "upsert cart item"))?;

        sqlx::query(
            "UPDATE carts \
             SET restaurant_id = $2, version = version + 1, updated_at = NOW() \
             WHERE user_id = $1",
        )
        .bind(user.id)
        .bind(&dish.restaurant_id)
        .execute(&mut *tx)
        .await
        .map_err(|e| map_db_error(e, "update cart header"))?;

        let view = load_cart_view(&mut tx, &fresh_user, pricing).await?;
        tx.commit()
            .await
            .map_err(|e| map_db_error(e, "commit add_item"))?;

        self.metrics.observe_db("cart_add_item", start.elapsed());
        Ok(view)
    }

    async fn set_item_quantity(
        &self,
        user: &User,
        dish_id: &str,
        quantity: i32,
        pricing: PricingConfig,
    ) -> Result<CartView, DomainError> {
        if quantity == 0 {
            return self.remove_item(user, dish_id, pricing).await;
        }

        let start = Instant::now();
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| map_db_error(e, "begin set_item_quantity"))?;

        let (_rest_id, _version) = lock_or_create_cart(&mut tx, user.id).await?;
        let fresh_user = load_user_in_tx(&mut tx, user.id).await?;

        let existing = sqlx::query(
            "SELECT d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly, d.spice_level, \
                    d.allergens, d.price, d.prep_minutes, d.rating::float8 AS rating, d.is_available, d.image_key, \
                    r.is_open AS restaurant_is_open \
             FROM cart_items ci \
             JOIN dishes d ON d.id = ci.dish_id \
             JOIN restaurants r ON r.id = d.restaurant_id \
             WHERE ci.cart_user_id = $1 AND ci.dish_id = $2",
        )
        .bind(user.id)
        .bind(dish_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| map_db_error(e, "fetch cart item for update"))?
        .ok_or_else(|| {
            DomainError::not_found(
                "CART_ITEM_NOT_FOUND",
                format!("Dish '{dish_id}' is not in your cart."),
            )
        })?;

        let dish = row_to_dish(&existing)?;
        let restaurant_is_open: bool = existing.get("restaurant_is_open");
        validate_dish_for_user(
            &dish,
            restaurant_is_open,
            &dish.restaurant_id,
            fresh_user.diet,
            &fresh_user.allergens,
        )?;

        sqlx::query(
            "UPDATE cart_items SET quantity = $3, updated_at = NOW() \
             WHERE cart_user_id = $1 AND dish_id = $2",
        )
        .bind(user.id)
        .bind(dish_id)
        .bind(quantity)
        .execute(&mut *tx)
        .await
        .map_err(|e| map_db_error(e, "update cart item quantity"))?;

        sqlx::query(
            "UPDATE carts SET version = version + 1, updated_at = NOW() WHERE user_id = $1",
        )
        .bind(user.id)
        .execute(&mut *tx)
        .await
        .map_err(|e| map_db_error(e, "bump cart version"))?;

        let view = load_cart_view(&mut tx, &fresh_user, pricing).await?;
        tx.commit()
            .await
            .map_err(|e| map_db_error(e, "commit set_item_quantity"))?;

        self.metrics
            .observe_db("cart_set_quantity", start.elapsed());
        Ok(view)
    }

    async fn remove_item(
        &self,
        user: &User,
        dish_id: &str,
        pricing: PricingConfig,
    ) -> Result<CartView, DomainError> {
        let start = Instant::now();
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| map_db_error(e, "begin remove_item"))?;

        let (_rest_id, _version) = lock_or_create_cart(&mut tx, user.id).await?;
        let deleted =
            sqlx::query("DELETE FROM cart_items WHERE cart_user_id = $1 AND dish_id = $2")
                .bind(user.id)
                .bind(dish_id)
                .execute(&mut *tx)
                .await
                .map_err(|e| map_db_error(e, "delete cart item"))?;

        if deleted.rows_affected() == 0 {
            return Err(DomainError::not_found(
                "CART_ITEM_NOT_FOUND",
                format!("Dish '{dish_id}' is not in your cart."),
            ));
        }

        let remaining: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM cart_items WHERE cart_user_id = $1")
                .bind(user.id)
                .fetch_one(&mut *tx)
                .await
                .map_err(|e| map_db_error(e, "count remaining cart items"))?;

        if remaining == 0 {
            sqlx::query(
                "UPDATE carts SET restaurant_id = NULL, version = version + 1, updated_at = NOW() WHERE user_id = $1",
            )
            .bind(user.id)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_db_error(e, "reset empty cart"))?;
        } else {
            sqlx::query(
                "UPDATE carts SET version = version + 1, updated_at = NOW() WHERE user_id = $1",
            )
            .bind(user.id)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_db_error(e, "bump cart version"))?;
        }

        let view = load_cart_view(&mut tx, user, pricing).await?;
        tx.commit()
            .await
            .map_err(|e| map_db_error(e, "commit remove_item"))?;

        self.metrics.observe_db("cart_remove_item", start.elapsed());
        Ok(view)
    }

    async fn clear_cart(
        &self,
        user: &User,
        pricing: PricingConfig,
    ) -> Result<CartView, DomainError> {
        let start = Instant::now();
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| map_db_error(e, "begin clear_cart"))?;

        let (_rest_id, _version) = lock_or_create_cart(&mut tx, user.id).await?;
        sqlx::query("DELETE FROM cart_items WHERE cart_user_id = $1")
            .bind(user.id)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_db_error(e, "clear cart items"))?;

        sqlx::query(
            "UPDATE carts SET restaurant_id = NULL, version = version + 1, updated_at = NOW() WHERE user_id = $1",
        )
        .bind(user.id)
        .execute(&mut *tx)
        .await
        .map_err(|e| map_db_error(e, "clear cart header"))?;

        let view = load_cart_view(&mut tx, user, pricing).await?;
        tx.commit()
            .await
            .map_err(|e| map_db_error(e, "commit clear_cart"))?;

        self.metrics.observe_db("cart_clear", start.elapsed());
        Ok(view)
    }
}

pub(crate) async fn lock_or_create_cart(
    tx: &mut Transaction<'_, Postgres>,
    user_id: Uuid,
) -> Result<(Option<String>, i64), DomainError> {
    sqlx::query("INSERT INTO carts (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING")
        .bind(user_id)
        .execute(&mut **tx)
        .await
        .map_err(|e| map_db_error(e, "ensure cart exists"))?;

    let row = sqlx::query("SELECT restaurant_id, version FROM carts WHERE user_id = $1 FOR UPDATE")
        .bind(user_id)
        .fetch_one(&mut **tx)
        .await
        .map_err(|e| map_db_error(e, "lock cart"))?;

    Ok((row.get("restaurant_id"), row.get("version")))
}

pub(crate) async fn load_user_in_tx(
    tx: &mut Transaction<'_, Postgres>,
    user_id: Uuid,
) -> Result<User, DomainError> {
    let row = sqlx::query(
        "SELECT id, email, name, is_eval_user, address, city, lat, lng, \
                diet, allergens, default_budget, created_at, updated_at \
         FROM users WHERE id = $1",
    )
    .bind(user_id)
    .fetch_optional(&mut **tx)
    .await
    .map_err(|e| map_db_error(e, "load user in tx"))?
    .ok_or_else(|| DomainError::unauthenticated("User account no longer exists."))?;
    row_to_user(&row)
}

pub(crate) async fn load_cart_view(
    tx: &mut Transaction<'_, Postgres>,
    user: &User,
    pricing: PricingConfig,
) -> Result<CartView, DomainError> {
    let header = sqlx::query(
        "SELECT c.version, r.id AS r_id, r.name AS r_name, r.city AS r_city, \
                r.is_open AS r_is_open, r.lat AS r_lat, r.lng AS r_lng, r.image_key AS r_image_key \
         FROM carts c \
         LEFT JOIN restaurants r ON r.id = c.restaurant_id \
         WHERE c.user_id = $1",
    )
    .bind(user.id)
    .fetch_optional(&mut **tx)
    .await
    .map_err(|e| map_db_error(e, "load cart header"))?;

    let Some(header) = header else {
        return Ok(empty_cart_view(1));
    };

    let version: i64 = header.get("version");
    let restaurant: Option<CartRestaurantInfo> =
        header
            .get::<Option<String>, _>("r_id")
            .map(|id| CartRestaurantInfo {
                id,
                name: header.get("r_name"),
                city: header.get("r_city"),
                is_open: header.get("r_is_open"),
                lat: header.get("r_lat"),
                lng: header.get("r_lng"),
                image_key: header.get("r_image_key"),
            });

    let rows = sqlx::query(
        "SELECT ci.dish_id, ci.quantity, d.name, d.veg_type, d.jain_friendly, \
                d.spice_level, d.allergens, d.price, d.prep_minutes, d.is_available, d.image_key \
         FROM cart_items ci \
         JOIN dishes d ON d.id = ci.dish_id \
         WHERE ci.cart_user_id = $1 \
         ORDER BY ci.added_at ASC, ci.dish_id ASC",
    )
    .bind(user.id)
    .fetch_all(&mut **tx)
    .await
    .map_err(|e| map_db_error(e, "load cart items"))?;

    if rows.is_empty() {
        return Ok(empty_cart_view(version));
    }

    let mut items = Vec::with_capacity(rows.len());
    let mut subtotal_inr = 0i32;
    let mut max_prep = 0i32;

    for row in rows {
        let veg_raw: String = row.get("veg_type");
        let veg_type: VegType = veg_raw
            .parse()
            .map_err(|_| DomainError::internal(format!("Invalid veg_type in DB: {veg_raw}")))?;
        let unit_price_inr: i32 = row.get("price");
        let quantity: i32 = row.get("quantity");
        let line_total_inr = unit_price_inr.saturating_mul(quantity);
        let prep_minutes: i16 = row.get("prep_minutes");

        subtotal_inr = subtotal_inr.saturating_add(line_total_inr);
        max_prep = max_prep.max(i32::from(prep_minutes));

        items.push(CartItemDetail {
            dish_id: row.get("dish_id"),
            dish_name: row.get("name"),
            veg_type,
            jain_friendly: row.get("jain_friendly"),
            spice_level: row.get("spice_level"),
            allergens: row.get("allergens"),
            unit_price_inr,
            quantity,
            line_total_inr,
            prep_minutes,
            is_available: row.get("is_available"),
            image_key: row.get("image_key"),
        });
    }

    let summary = compute_pricing(subtotal_inr, pricing);
    let eta_minutes = restaurant.as_ref().map(|r| {
        let dist = haversine_km(user.lat, user.lng, r.lat, r.lng);
        estimate_eta_minutes(max_prep, dist)
    });

    Ok(CartView {
        restaurant,
        items,
        subtotal_inr: summary.subtotal_inr,
        delivery_fee_inr: summary.delivery_fee_inr,
        tax_inr: summary.tax_inr,
        total_inr: summary.total_inr,
        eta_minutes,
        requires_high_value_reconfirm: requires_high_value_reconfirm(summary.total_inr),
        version,
    })
}

fn empty_cart_view(version: i64) -> CartView {
    CartView {
        restaurant: None,
        items: Vec::new(),
        subtotal_inr: 0,
        delivery_fee_inr: 0,
        tax_inr: 0,
        total_inr: 0,
        eta_minutes: None,
        requires_high_value_reconfirm: false,
        version,
    }
}
