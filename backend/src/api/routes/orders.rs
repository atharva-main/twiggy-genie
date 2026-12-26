//! Authenticated order preview, placement, tracking, and cancellation routes.

use std::convert::Infallible;
use std::time::Duration;

use axum::Json;
use axum::body::Bytes;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode, header};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use futures_util::stream;
use tokio::sync::broadcast::error::RecvError;
use uuid::Uuid;

use crate::api::auth::AuthUser;
use crate::api::dto::{CancelOrderRequest, FavoritesQuery, ListOrdersQuery, PlaceOrderRequest};
use crate::api::error::{ApiError, AppJson};
use crate::api::state::AppState;
use crate::domain::errors::DomainError;
use crate::domain::order::{FavoriteDish, Order, OrderPreview};

const IDEMPOTENCY_HEADER: &str = "idempotency-key";

pub async fn preview_order(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
) -> Result<Json<OrderPreview>, ApiError> {
    let preview = state.order_service.preview_order(&user).await?;
    Ok(Json(preview))
}

pub async fn place_order(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    headers: HeaderMap,
    AppJson(req): AppJson<PlaceOrderRequest>,
) -> Result<(StatusCode, Json<Order>), ApiError> {
    let idempotency_key = headers
        .get(IDEMPOTENCY_HEADER)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    let order = state
        .order_service
        .place_order(
            &user,
            req.confirmation_id,
            req.high_value_confirmed,
            idempotency_key,
        )
        .await?;

    Ok((StatusCode::CREATED, Json(order)))
}

pub async fn list_orders(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Query(q): Query<ListOrdersQuery>,
) -> Result<Json<Vec<Order>>, ApiError> {
    let orders = state
        .order_service
        .list_orders(user.id, q.limit, q.offset)
        .await?;
    Ok(Json(orders))
}

pub async fn get_order(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id_raw): Path<String>,
) -> Result<Json<Order>, ApiError> {
    let order_id = parse_order_id(&id_raw)?;
    let order = state.order_service.get_order(user.id, order_id).await?;
    Ok(Json(order))
}

pub async fn cancel_order(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id_raw): Path<String>,
    body: Bytes,
) -> Result<Json<Order>, ApiError> {
    let order_id = parse_order_id(&id_raw)?;
    let reason = if body.iter().all(|b| b.is_ascii_whitespace()) {
        None
    } else {
        let req: CancelOrderRequest = serde_json::from_slice(&body).map_err(|e| {
            tracing::debug!(error = %e, "invalid cancel order JSON");
            ApiError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_INPUT",
                "Invalid request body. Please check your input and try again.",
                None,
            )
        })?;
        req.reason
    };
    let order = state
        .order_service
        .cancel_order(user.id, order_id, reason)
        .await?;
    Ok(Json(order))
}

/// `GET /api/orders/favorites` — Most frequently ordered non-cancelled dishes for this user (G2).
pub async fn get_favorites(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Query(q): Query<FavoritesQuery>,
) -> Result<Json<Vec<FavoriteDish>>, ApiError> {
    let favs = state.order_service.get_favorites(&user, q.limit).await?;
    Ok(Json(favs))
}

/// `GET /api/orders/stream` — Live SSE push of order status transitions for this user (G3).
pub async fn stream_orders(State(state): State<AppState>, AuthUser(user): AuthUser) -> Response {
    let rx = state.order_bus.subscribe();
    let user_id = user.id;

    // Emit an initial ready frame immediately so proxies and browsers flush headers right away.
    let initial = stream::once(async {
        Ok::<Event, Infallible>(Event::default().event("connected").data(r#"{"ok":true}"#))
    });
    let updates = stream::unfold(rx, move |mut rx| async move {
        loop {
            match rx.recv().await {
                Ok(ev) if ev.user_id == user_id => {
                    let data = serde_json::to_string(&ev).unwrap_or_else(|_| "{}".to_string());
                    let sse_event = Event::default().event("order_update").data(data);
                    return Some((Ok::<Event, Infallible>(sse_event), rx));
                }
                Ok(_) => continue,
                Err(RecvError::Lagged(_)) => continue,
                Err(RecvError::Closed) => return None,
            }
        }
    });
    let event_stream = futures_util::StreamExt::chain(initial, updates);

    let mut response = Sse::new(event_stream)
        .keep_alive(
            KeepAlive::new()
                .interval(Duration::from_secs(15))
                .text("ping"),
        )
        .into_response();
    let headers = response.headers_mut();
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-cache, no-transform"),
    );
    headers.insert("x-accel-buffering", HeaderValue::from_static("no"));
    response
}

fn parse_order_id(raw: &str) -> Result<Uuid, ApiError> {
    Uuid::parse_str(raw.trim()).map_err(|_| {
        ApiError::from(DomainError::bad_request(
            "INVALID_ORDER_ID",
            format!("Invalid order ID '{raw}'. Expected a UUID."),
            None,
        ))
    })
}
