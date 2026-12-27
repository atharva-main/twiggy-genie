//! Route handlers for `/ping`, `/health`, and `/metrics`.

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;
use axum::http::header::CONTENT_TYPE;
use axum::response::{IntoResponse, Response};

use crate::api::dto::HealthResponse;
use crate::api::error::ApiError;
use crate::api::state::AppState;
use crate::infrastructure::db;

/// Lightweight DB-free liveness check (keeps serverless hosts warm without waking Postgres).
pub async fn ping() -> (StatusCode, &'static str) {
    (StatusCode::OK, "ok")
}

pub async fn health(State(state): State<AppState>) -> Response {
    match db::health_check(&state.pool).await {
        Ok(()) => (
            StatusCode::OK,
            Json(HealthResponse {
                status: "ok",
                database: "ok",
            }),
        )
            .into_response(),
        Err(err) => {
            tracing::error!(error = %err, "database health check failed");
            (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(HealthResponse {
                    status: "degraded",
                    database: "unavailable",
                }),
            )
                .into_response()
        }
    }
}

pub async fn metrics(State(state): State<AppState>) -> Result<Response, ApiError> {
    let body = state.metrics.render_prometheus(&state.pool).map_err(|e| {
        tracing::error!(error = %e, "failed to render prometheus metrics");
        ApiError::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "METRICS_ERROR",
            "Failed to encode metrics.",
            None,
        )
    })?;

    Ok((
        StatusCode::OK,
        [(CONTENT_TYPE, "text/plain; version=0.0.4; charset=utf-8")],
        body,
    )
        .into_response())
}
