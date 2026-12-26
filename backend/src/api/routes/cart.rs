//! Authenticated cart management routes.

use axum::Json;
use axum::extract::{Path, State};

use crate::api::auth::AuthUser;
use crate::api::dto::{AddCartItemRequest, UpdateCartItemRequest};
use crate::api::error::{ApiError, AppJson};
use crate::api::state::AppState;
use crate::domain::order::CartView;

pub async fn get_cart(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<Json<CartView>, ApiError> {
    let cart = state.cart_service.view_cart(&user).await?;
    Ok(Json(cart))
}

pub async fn add_item(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    AppJson(req): AppJson<AddCartItemRequest>,
) -> Result<Json<CartView>, ApiError> {
    let cart = state
        .cart_service
        .add_item(&user, &req.dish_id, req.quantity)
        .await?;
    Ok(Json(cart))
}

pub async fn update_item(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(dish_id): Path<String>,
    AppJson(req): AppJson<UpdateCartItemRequest>,
) -> Result<Json<CartView>, ApiError> {
    let cart = state
        .cart_service
        .update_item(&user, &dish_id, req.quantity)
        .await?;
    Ok(Json(cart))
}

pub async fn remove_item(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(dish_id): Path<String>,
) -> Result<Json<CartView>, ApiError> {
    let cart = state.cart_service.remove_item(&user, &dish_id).await?;
    Ok(Json(cart))
}

pub async fn clear_cart(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<Json<CartView>, ApiError> {
    let cart = state.cart_service.clear_cart(&user).await?;
    Ok(Json(cart))
}
