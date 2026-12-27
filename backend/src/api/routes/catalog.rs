//! Catalog routes: restaurant search, restaurant details, and menu listing.

use axum::Json;
use axum::extract::{Path, Query, State};

use crate::api::auth::OptionalAuthUser;
use crate::api::dto::{ContextQuery, DishSearchQuery, MenuQuery, RestaurantSearchQuery};
use crate::api::error::ApiError;
use crate::api::state::AppState;
use crate::application::catalog_service::MenuResponse;
use crate::domain::catalog::{
    DishSearchFilter, DishSearchResult, MenuFilter, RestaurantSearchFilter, RestaurantSummary,
};
use crate::infrastructure::context::MealContext;

pub async fn search_restaurants(
    State(state): State<AppState>,
    OptionalAuthUser(user): OptionalAuthUser,
    Query(q): Query<RestaurantSearchQuery>,
) -> Result<Json<Vec<RestaurantSummary>>, ApiError> {
    let results = state
        .catalog_service
        .search_restaurants(
            RestaurantSearchFilter {
                city: q.city,
                cuisine: q.cuisine,
                query: q.query,
                veg_only: q.veg_only,
                open_only: q.open_only,
                min_rating: q.min_rating,
                max_price_band: q.max_price_band,
                max_eta_minutes: q.max_eta_minutes,
                sort: q.sort,
                limit: q.limit,
                offset: q.offset,
            },
            user.as_ref(),
        )
        .await?;

    Ok(Json(results))
}

pub async fn get_restaurant(
    State(state): State<AppState>,
    OptionalAuthUser(user): OptionalAuthUser,
    Path(id): Path<String>,
) -> Result<Json<RestaurantSummary>, ApiError> {
    let restaurant = state
        .catalog_service
        .get_restaurant(&id, user.as_ref())
        .await?;
    Ok(Json(restaurant))
}

pub async fn get_menu(
    State(state): State<AppState>,
    OptionalAuthUser(user): OptionalAuthUser,
    Path(id): Path<String>,
    Query(q): Query<MenuQuery>,
) -> Result<Json<MenuResponse>, ApiError> {
    let menu = state
        .catalog_service
        .get_menu(
            &id,
            &MenuFilter {
                max_price: q.max_price,
                min_spice: q.min_spice,
                max_spice: q.max_spice,
                jain_only: q.jain_only,
                veg_only: q.veg_only,
                safe_only: q.safe_only,
                exclude_allergens: parse_csv_list(q.exclude_allergens),
            },
            user.as_ref(),
        )
        .await?;
    Ok(Json(menu))
}

/// `GET /api/dishes` — Cross-restaurant dish search with diet, allergen, price, spice, and ETA filters.
pub async fn search_dishes(
    State(state): State<AppState>,
    OptionalAuthUser(user): OptionalAuthUser,
    Query(q): Query<DishSearchQuery>,
) -> Result<Json<Vec<DishSearchResult>>, ApiError> {
    let results = state
        .catalog_service
        .search_dishes(
            DishSearchFilter {
                city: q.city,
                cuisine: q.cuisine,
                query: q.query,
                open_only: q.open_only,
                max_price: q.max_price,
                min_spice: q.min_spice,
                max_spice: q.max_spice,
                veg_only: q.veg_only,
                jain_only: q.jain_only,
                safe_only: q.safe_only,
                exclude_allergens: parse_csv_list(q.exclude_allergens),
                max_eta_minutes: q.max_eta_minutes,
                limit: q.limit,
                offset: q.offset,
            },
            user.as_ref(),
        )
        .await?;
    Ok(Json(results))
}

/// `GET /api/context` — Time-of-day (IST) meal slot and cached weather suggestions.
pub async fn get_context(
    State(state): State<AppState>,
    OptionalAuthUser(user): OptionalAuthUser,
    Query(q): Query<ContextQuery>,
) -> Json<MealContext> {
    let city = q
        .city
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| user.as_ref().map(|u| u.city.as_str()))
        .unwrap_or("Bengaluru");
    Json(state.context_service.get_context(city).await)
}

fn parse_csv_list(raw: Option<String>) -> Vec<String> {
    raw.map(|s| {
        s.split(',')
            .map(|p| p.trim().to_string())
            .filter(|p| !p.is_empty())
            .collect()
    })
    .unwrap_or_default()
}
