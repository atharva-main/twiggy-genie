//! Cross-cutting HTTP middleware: request ID, tracing, backpressure, timeouts, and metrics.

use std::time::{Duration, Instant};

use axum::extract::{MatchedPath, Request, State};
use axum::http::{HeaderValue, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use tracing::Instrument;
use uuid::Uuid;

use crate::api::error::ApiError;
use crate::api::state::AppState;

const REQUEST_ID_HEADER: &str = "x-request-id";

/// Enforces request-level concurrency backpressure, timeout, structured logging,
/// request ID propagation, and Prometheus throughput/latency/error metrics.
pub async fn observability_and_limits(
    State(state): State<AppState>,
    mut req: Request,
    next: Next,
) -> Response {
    let request_id = req
        .headers()
        .get(REQUEST_ID_HEADER)
        .and_then(|v| v.to_str().ok())
        .filter(|s| !s.trim().is_empty() && s.len() <= 128)
        .map(|s| s.to_string())
        .unwrap_or_else(|| Uuid::new_v4().to_string());

    let method = req.method().as_str().to_string();
    let route = req
        .extensions()
        .get::<MatchedPath>()
        .map(|p| p.as_str().to_string())
        .unwrap_or_else(|| "unmatched".to_string());

    if let Ok(hdr) = HeaderValue::from_str(&request_id) {
        req.headers_mut().insert(REQUEST_ID_HEADER, hdr);
    }

    let permit = match state.concurrency_limiter.clone().try_acquire_owned() {
        Ok(permit) => permit,
        Err(_) => {
            state
                .metrics
                .http_requests_total
                .with_label_values(&[&method, &route, "503"])
                .inc();
            state
                .metrics
                .http_errors_total
                .with_label_values(&[&method, &route, "5xx"])
                .inc();
            let mut resp = ApiError::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "OVERLOADED",
                "Twiggy is busy right now. Please try again in a moment.",
                None,
            )
            .into_response();
            attach_request_id(&mut resp, &request_id);
            return resp;
        }
    };

    let span = tracing::info_span!(
        "http_request",
        request_id = %request_id,
        method = %method,
        route = %route
    );

    let start = Instant::now();
    state.metrics.http_requests_active.inc();

    // Streaming SSE routes manage their own lifetime so long-lived streams aren't cut off at 15s.
    let mut response = if matches!(
        route.as_str(),
        "/api/chat/{id}/messages" | "/api/orders/stream"
    ) {
        next.run(req).instrument(span).await
    } else {
        let timeout = Duration::from_millis(state.request_timeout_ms.max(100));
        match tokio::time::timeout(timeout, next.run(req).instrument(span)).await {
            Ok(resp) => resp,
            Err(_) => ApiError::new(
                StatusCode::GATEWAY_TIMEOUT,
                "REQUEST_TIMEOUT",
                "The request timed out. Please try again.",
                None,
            )
            .into_response(),
        }
    };

    drop(permit);
    state.metrics.http_requests_active.dec();

    let elapsed = start.elapsed();
    let status = response.status();
    let status_str = status.as_u16().to_string();

    state
        .metrics
        .http_requests_total
        .with_label_values(&[&method, &route, &status_str])
        .inc();
    state
        .metrics
        .http_request_duration_seconds
        .with_label_values(&[&method, &route])
        .observe(elapsed.as_secs_f64());

    if status.is_client_error() || status.is_server_error() {
        let class = if status.is_server_error() {
            "5xx"
        } else {
            "4xx"
        };
        state
            .metrics
            .http_errors_total
            .with_label_values(&[&method, &route, class])
            .inc();
    }

    tracing::info!(
        request_id = %request_id,
        method = %method,
        route = %route,
        status = status.as_u16(),
        latency_ms = elapsed.as_secs_f64() * 1000.0,
        "request completed"
    );

    attach_request_id(&mut response, &request_id);
    response
}

fn attach_request_id(response: &mut Response, request_id: &str) {
    if let Ok(hdr) = HeaderValue::from_str(request_id) {
        response.headers_mut().insert(REQUEST_ID_HEADER, hdr);
    }
}
