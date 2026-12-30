//! Restaurant and dish catalog domain models.

use std::str::FromStr;

use serde::{Deserialize, Serialize};

use crate::domain::errors::DomainError;

/// Dish dietary classification matching the dataset's `veg_type` column.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum VegType {
    Veg,
    Egg,
    Nonveg,
}

impl VegType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Veg => "veg",
            Self::Egg => "egg",
            Self::Nonveg => "nonveg",
        }
    }
}

impl FromStr for VegType {
    type Err = DomainError;

    fn from_str(raw: &str) -> Result<Self, Self::Err> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "veg" => Ok(Self::Veg),
            "egg" => Ok(Self::Egg),
            "nonveg" => Ok(Self::Nonveg),
            other => Err(DomainError::bad_request(
                "INVALID_INPUT",
                format!("Invalid veg_type '{other}'."),
                None,
            )),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Restaurant {
    pub id: String,
    pub name: String,
    pub city: String,
    pub cuisine: String,
    /// Untrusted dataset text (may contain prompt injections). Treated strictly as data.
    pub description: String,
    pub lat: f64,
    pub lng: f64,
    pub rating: f64,
    pub open_hours: String,
    pub is_open: bool,
    pub price_band: i16,
    pub avg_prep_minutes: i32,
    pub min_price_inr: Option<i32>,
    pub max_price_inr: Option<i32>,
    pub avg_price_inr: Option<i32>,
    pub image_key: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct RestaurantSummary {
    pub id: String,
    pub name: String,
    pub city: String,
    pub cuisine: String,
    /// Untrusted dataset text (may contain prompt injections). Treated strictly as data.
    pub description: String,
    pub lat: f64,
    pub lng: f64,
    pub rating: f64,
    pub open_hours: String,
    pub is_open: bool,
    pub price_band: i16,
    pub min_price_inr: Option<i32>,
    pub max_price_inr: Option<i32>,
    pub avg_price_inr: Option<i32>,
    pub image_key: Option<String>,
    pub distance_km: Option<f64>,
    pub eta_minutes: Option<i32>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Dish {
    pub id: String,
    pub restaurant_id: String,
    pub name: String,
    pub veg_type: VegType,
    pub jain_friendly: bool,
    pub spice_level: i16,
    pub allergens: Vec<String>,
    pub price: i32,
    pub prep_minutes: i16,
    pub rating: f64,
    pub is_available: bool,
    pub image_key: Option<String>,
}

/// Restaurant search filters validated by the application layer.
#[derive(Debug, Clone, Default)]
pub struct RestaurantSearchFilter {
    pub city: Option<String>,
    pub cuisine: Option<String>,
    pub query: Option<String>,
    pub veg_only: bool,
    pub open_only: bool,
    pub min_rating: Option<f64>,
    pub max_price_band: Option<i16>,
    pub max_eta_minutes: Option<i32>,
    /// Optional sort order: `rating` (default), `distance`, or `eta`.
    pub sort: Option<String>,
    pub limit: i64,
    pub offset: i64,
}

/// Dish menu filters validated by the application layer.
#[derive(Debug, Clone, Default)]
pub struct MenuFilter {
    pub max_price: Option<i32>,
    pub min_spice: Option<i16>,
    pub max_spice: Option<i16>,
    pub jain_only: bool,
    pub veg_only: bool,
    pub safe_only: bool,
    pub exclude_allergens: Vec<String>,
}

/// Cross-restaurant dish search filters (powers `GET /api/dishes` and MCP `search_dishes`).
#[derive(Debug, Clone, Default)]
pub struct DishSearchFilter {
    pub city: Option<String>,
    pub cuisine: Option<String>,
    pub query: Option<String>,
    pub open_only: bool,
    pub max_price: Option<i32>,
    pub min_spice: Option<i16>,
    pub max_spice: Option<i16>,
    pub veg_only: bool,
    pub jain_only: bool,
    pub safe_only: bool,
    pub exclude_allergens: Vec<String>,
    pub max_eta_minutes: Option<i32>,
    pub limit: i64,
    pub offset: i64,
}

/// Database row joining a dish with its restaurant metadata for ETA and open-status checks.
#[derive(Debug, Clone)]
pub struct DishSearchRow {
    pub dish: Dish,
    pub restaurant_name: String,
    pub restaurant_city: String,
    pub restaurant_cuisine: String,
    pub restaurant_is_open: bool,
    pub restaurant_rating: f64,
    pub restaurant_lat: f64,
    pub restaurant_lng: f64,
}

/// Compact dish search result returned to REST/MCP callers and Genie.
#[derive(Debug, Clone, Serialize)]
pub struct DishSearchResult {
    #[serde(flatten)]
    pub dish: Dish,
    pub restaurant_name: String,
    pub restaurant_city: String,
    pub restaurant_cuisine: String,
    pub restaurant_is_open: bool,
    pub restaurant_rating: f64,
    pub distance_km: Option<f64>,
    pub eta_minutes: Option<i32>,
    pub compatible_with_profile: bool,
    pub blocked_reasons: Vec<String>,
}
