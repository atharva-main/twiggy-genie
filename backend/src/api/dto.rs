//! Typed HTTP request and response DTOs separate from database rows.

use serde::{Deserialize, Deserializer, Serialize};
use uuid::Uuid;

use crate::domain::user::User;

#[derive(Debug, Deserialize)]
pub struct SignupRequest {
    pub email: String,
    pub password: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub address: String,
    pub city: String,
    pub lat: Option<f64>,
    pub lng: Option<f64>,
    pub diet: String,
    #[serde(default)]
    pub allergens: Vec<String>,
    pub default_budget: Option<i32>,
}

#[derive(Debug, Deserialize)]
pub struct LoginRequest {
    pub email: String,
    pub password: String,
}

#[derive(Debug, Serialize)]
pub struct AuthResponse {
    pub token: String,
    pub user: User,
}

#[derive(Debug, Deserialize)]
pub struct EvalTokenRequest {
    pub diet: String,
    #[serde(default)]
    pub allergens: Vec<String>,
    pub city: String,
    pub budget: Option<i32>,
}

#[derive(Debug, Serialize)]
pub struct EvalTokenResponse {
    pub token: String,
}

#[derive(Debug, Deserialize)]
pub struct UpdateProfileRequest {
    pub name: Option<String>,
    pub address: Option<String>,
    pub city: Option<String>,
    pub lat: Option<f64>,
    pub lng: Option<f64>,
    pub diet: Option<String>,
    pub allergens: Option<Vec<String>>,
    /// Distinguishes omitted (`None`) from explicit `null` (`Some(None)`) to allow clearing.
    #[serde(default, deserialize_with = "deserialize_double_option")]
    pub default_budget: Option<Option<i32>>,
}

#[derive(Debug, Deserialize)]
pub struct RestaurantSearchQuery {
    pub city: Option<String>,
    pub cuisine: Option<String>,
    pub query: Option<String>,
    #[serde(default)]
    pub veg_only: bool,
    #[serde(default)]
    pub open_only: bool,
    pub min_rating: Option<f64>,
    pub max_price_band: Option<i16>,
    pub max_eta_minutes: Option<i32>,
    pub sort: Option<String>,
    #[serde(default = "default_limit")]
    pub limit: i64,
    #[serde(default)]
    pub offset: i64,
}

#[derive(Debug, Deserialize)]
pub struct MenuQuery {
    pub max_price: Option<i32>,
    pub min_spice: Option<i16>,
    pub max_spice: Option<i16>,
    #[serde(default)]
    pub jain_only: bool,
    #[serde(default)]
    pub veg_only: bool,
    #[serde(default)]
    pub safe_only: bool,
    /// Optional comma-separated extra allergens to exclude (e.g. `dairy,soy`).
    pub exclude_allergens: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct DishSearchQuery {
    pub city: Option<String>,
    pub cuisine: Option<String>,
    pub query: Option<String>,
    #[serde(default)]
    pub open_only: bool,
    pub max_price: Option<i32>,
    pub min_spice: Option<i16>,
    pub max_spice: Option<i16>,
    #[serde(default)]
    pub veg_only: bool,
    #[serde(default)]
    pub jain_only: bool,
    #[serde(default)]
    pub safe_only: bool,
    /// Optional comma-separated extra allergens to exclude (e.g. `peanut,dairy`).
    pub exclude_allergens: Option<String>,
    pub max_eta_minutes: Option<i32>,
    #[serde(default = "default_dish_limit")]
    pub limit: i64,
    #[serde(default)]
    pub offset: i64,
}

#[derive(Debug, Deserialize)]
pub struct ContextQuery {
    pub city: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct FavoritesQuery {
    #[serde(default = "default_favorites_limit")]
    pub limit: i64,
}

#[derive(Debug, Deserialize)]
pub struct AddCartItemRequest {
    pub dish_id: String,
    #[serde(default = "default_quantity")]
    pub quantity: i32,
}

#[derive(Debug, Deserialize)]
pub struct UpdateCartItemRequest {
    pub quantity: i32,
}

#[derive(Debug, Deserialize)]
pub struct PlaceOrderRequest {
    pub confirmation_id: Uuid,
    #[serde(default)]
    pub high_value_confirmed: bool,
}

#[derive(Debug, Deserialize)]
pub struct ListOrdersQuery {
    #[serde(default = "default_limit")]
    pub limit: i64,
    #[serde(default)]
    pub offset: i64,
}

#[derive(Debug, Deserialize, Default)]
pub struct CancelOrderRequest {
    pub reason: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct HealthResponse {
    pub status: &'static str,
    pub database: &'static str,
}

fn default_limit() -> i64 {
    20
}

fn default_dish_limit() -> i64 {
    15
}

fn default_favorites_limit() -> i64 {
    8
}

fn default_quantity() -> i32 {
    1
}

fn deserialize_double_option<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
where
    T: Deserialize<'de>,
    D: Deserializer<'de>,
{
    Option::<T>::deserialize(deserializer).map(Some)
}
