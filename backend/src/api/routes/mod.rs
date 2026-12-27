//! Axum router assembly and HTTP middleware wiring.

pub mod auth;
pub mod cart;
pub mod catalog;
pub mod chat;
pub mod orders;
pub mod profile;
pub mod system;

use axum::Router;
use axum::http::{HeaderName, HeaderValue, Method, StatusCode};
use axum::middleware;
use axum::routing::{get, patch, post};
use tower_http::cors::CorsLayer;
use tower_http::limit::RequestBodyLimitLayer;

use crate::api::error::ApiError;
use crate::api::mcp;
use crate::api::middleware::observability_and_limits;
use crate::api::state::AppState;

/// Builds the complete HTTP router for the Twiggy commerce backend.
pub fn build_router(state: AppState) -> Router {
    let cors = build_cors_layer(&state.cors_origins);
    let body_limit = RequestBodyLimitLayer::new(state.max_body_bytes);

    Router::new()
        .route("/ping", get(system::ping))
        .route("/health", get(system::health))
        .route("/metrics", get(system::metrics))
        .route("/api/auth/signup", post(auth::signup))
        .route("/api/auth/login", post(auth::login))
        .route("/api/eval/token", post(auth::eval_token))
        .route(
            "/api/profile",
            get(profile::get_profile).patch(profile::update_profile),
        )
        .route("/api/restaurants", get(catalog::search_restaurants))
        .route("/api/restaurants/{id}", get(catalog::get_restaurant))
        .route("/api/restaurants/{id}/menu", get(catalog::get_menu))
        .route("/api/dishes", get(catalog::search_dishes))
        .route("/api/context", get(catalog::get_context))
        .route("/api/cart", get(cart::get_cart).delete(cart::clear_cart))
        .route("/api/cart/items", post(cart::add_item))
        .route(
            "/api/cart/items/{dish_id}",
            patch(cart::update_item).delete(cart::remove_item),
        )
        .route("/api/orders/preview", post(orders::preview_order))
        .route("/api/orders/favorites", get(orders::get_favorites))
        .route("/api/orders/stream", get(orders::stream_orders))
        .route(
            "/api/orders",
            get(orders::list_orders).post(orders::place_order),
        )
        .route("/api/orders/{id}", get(orders::get_order))
        .route("/api/orders/{id}/cancel", post(orders::cancel_order))
        .route(
            "/api/chat",
            get(chat::list_conversations).post(chat::create_conversation),
        )
        .route(
            "/api/chat/{id}",
            get(chat::get_conversation)
                .patch(chat::rename_conversation)
                .delete(chat::delete_conversation),
        )
        .route("/api/chat/{id}/messages", post(chat::send_message))
        .route("/api/chat/{id}/cancel", post(chat::cancel_turn))
        .route(
            "/mcp",
            post(mcp::handle_post)
                .get(mcp::handle_get)
                .delete(mcp::handle_delete),
        )
        .fallback(not_found_handler)
        .layer(middleware::from_fn_with_state(
            state.clone(),
            observability_and_limits,
        ))
        .layer(body_limit)
        .layer(cors)
        .with_state(state)
}

async fn not_found_handler() -> ApiError {
    ApiError::new(
        StatusCode::NOT_FOUND,
        "NOT_FOUND",
        "Requested endpoint was not found.",
        None,
    )
}

fn build_cors_layer(origins: &[String]) -> CorsLayer {
    let parsed_origins: Vec<HeaderValue> = origins
        .iter()
        .filter_map(|o| HeaderValue::from_str(o).ok())
        .collect();

    CorsLayer::new()
        .allow_origin(parsed_origins)
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([
            HeaderName::from_static("authorization"),
            HeaderName::from_static("content-type"),
            HeaderName::from_static("idempotency-key"),
            HeaderName::from_static("last-event-id"),
            HeaderName::from_static("cache-control"),
            HeaderName::from_static("x-request-id"),
            HeaderName::from_static("mcp-session-id"),
            HeaderName::from_static("mcp-protocol-version"),
        ])
        .expose_headers([
            HeaderName::from_static("x-request-id"),
            HeaderName::from_static("mcp-session-id"),
        ])
}
