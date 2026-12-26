//! Genie chat HTTP routes and Server-Sent Events (SSE) streaming handler.

use std::convert::Infallible;
use std::time::Duration;

use axum::Json;
use axum::body::Bytes;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use futures_util::stream;
use serde::Deserialize;
use serde_json::json;
use tokio::sync::mpsc;
use uuid::Uuid;

use crate::api::auth::AuthUser;
use crate::api::error::{ApiError, AppJson};
use crate::api::state::AppState;

#[derive(Debug, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreateConversationRequest {
    pub title: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RenameConversationRequest {
    pub title: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SendMessageRequest {
    pub content: String,
}

#[derive(Debug, Default, Deserialize)]
pub struct ListConversationsQuery {
    #[serde(default = "default_limit")]
    pub limit: i64,
    #[serde(default)]
    pub offset: i64,
}

#[derive(Debug, Deserialize)]
pub struct SendMessageQuery {
    #[serde(default = "default_true")]
    pub stream: bool,
}

fn default_limit() -> i64 {
    20
}

fn default_true() -> bool {
    true
}

/// `POST /api/chat` — Create a new isolated conversation with a UUID v4 ID.
pub async fn create_conversation(
    AuthUser(user): AuthUser,
    State(state): State<AppState>,
    body: Bytes,
) -> Result<impl IntoResponse, ApiError> {
    let title = if body.iter().all(|b| b.is_ascii_whitespace()) {
        None
    } else {
        let req: CreateConversationRequest = serde_json::from_slice(&body).map_err(|err| {
            tracing::debug!(error = %err, "invalid create conversation JSON");
            ApiError::new(
                StatusCode::BAD_REQUEST,
                "INVALID_INPUT",
                "Invalid request body. Please check your input and try again.",
                None,
            )
        })?;
        req.title
    };
    let conv = state
        .chat_service
        .create_conversation(user.id, title)
        .await?;
    Ok((StatusCode::CREATED, Json(conv)))
}

/// `GET /api/chat` — List the authenticated user's conversations (newest first).
pub async fn list_conversations(
    AuthUser(user): AuthUser,
    State(state): State<AppState>,
    Query(query): Query<ListConversationsQuery>,
) -> Result<impl IntoResponse, ApiError> {
    let conversations = state
        .chat_service
        .list_conversations(user.id, query.limit, query.offset)
        .await?;
    let count = conversations.len();
    Ok(Json(json!({
        "conversations": conversations,
        "count": count
    })))
}

/// `GET /api/chat/{id}` — Load a conversation, its active plan, and full message/tool trace history.
pub async fn get_conversation(
    AuthUser(user): AuthUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, ApiError> {
    let detail = state.chat_service.get_conversation(user.id, id).await?;
    Ok(Json(detail))
}

/// `PATCH /api/chat/{id}` — Manually rename a conversation (disables auto-title overwrite).
pub async fn rename_conversation(
    AuthUser(user): AuthUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    AppJson(req): AppJson<RenameConversationRequest>,
) -> Result<impl IntoResponse, ApiError> {
    let updated = state
        .chat_service
        .rename_conversation(user.id, id, &req.title)
        .await?;
    Ok(Json(updated))
}

/// `DELETE /api/chat/{id}` — Cancel any running turn and hard-delete the conversation (`CASCADE`).
pub async fn delete_conversation(
    AuthUser(user): AuthUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    state.chat_service.delete_conversation(user.id, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// `POST /api/chat/{id}/cancel` — Stop an in-flight turn for this conversation (owner only).
pub async fn cancel_turn(
    AuthUser(user): AuthUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, ApiError> {
    let cancelled = state.chat_service.cancel_turn(user.id, id).await?;
    Ok(Json(json!({
        "conversation_id": id,
        "cancelled": cancelled
    })))
}

/// `POST /api/chat/{id}/messages` — Run a Genie chat turn.
///
/// Defaults to SSE (`?stream=true`) emitting `meta`, `plan`, `tool_call`, `tool_result`,
/// `delta`, `title`, `done`, and `error` events. Pass `?stream=false` for one JSON payload.
pub async fn send_message(
    AuthUser(user): AuthUser,
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    Query(query): Query<SendMessageQuery>,
    AppJson(req): AppJson<SendMessageRequest>,
) -> Result<Response, ApiError> {
    let prepared = state
        .chat_service
        .prepare_turn(&user, id, &req.content)
        .await?;

    if !query.stream {
        let result = state.chat_service.run_turn_buffered(prepared).await?;
        return Ok(Json(result).into_response());
    }

    let (tx, rx) = mpsc::channel(128);
    let chat_service = state.chat_service.clone();
    tokio::spawn(async move {
        chat_service.run_turn(prepared, tx).await;
    });

    let event_stream = stream::unfold(rx, |mut rx| async move {
        let ev = rx.recv().await?;
        let data = serde_json::to_string(&ev).unwrap_or_else(|_| "{}".to_string());
        let sse_event = Event::default().event(ev.event_name()).data(data);
        Some((Ok::<Event, Infallible>(sse_event), rx))
    });

    let mut response = Sse::new(event_stream)
        .keep_alive(
            KeepAlive::new()
                .interval(Duration::from_secs(15))
                .text("ping"),
        )
        .into_response();

    // Disable proxy/nginx buffering so tokens and plan events reach the browser immediately.
    let headers = response.headers_mut();
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-cache, no-transform"),
    );
    headers.insert("x-accel-buffering", HeaderValue::from_static("no"));
    Ok(response)
}
