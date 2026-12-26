//! OpenAI-compatible HTTP/SSE client (works with Google AI Studio Gemini, OpenAI, Groq, OpenRouter).
//!
//! Preserves provider-specific `extra_content` on streamed tool calls so Gemini's
//! `extra_content.google.thought_signature` survives across multi-turn tool calling.

use std::collections::{BTreeMap, HashMap};
use std::time::Duration;

use async_trait::async_trait;
use futures_util::StreamExt;
use reqwest::{Client, StatusCode};
use serde_json::{Value, json};
use tokio::sync::{mpsc, watch};
use uuid::Uuid;

use crate::application::ports::{LlmChatRequest, LlmChatResponse, LlmClient, LlmMessage, LlmUsage};
use crate::domain::chat::{ToolCall, ToolCallFunction};
use crate::domain::errors::DomainError;
use crate::infrastructure::config::LlmConfig;

#[derive(Clone)]
pub struct OpenAiCompatClient {
    http: Client,
    config: LlmConfig,
}

impl OpenAiCompatClient {
    pub fn new(config: LlmConfig) -> Result<Self, DomainError> {
        let http = Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(config.timeout_secs.max(10)))
            .build()
            .map_err(|e| DomainError::internal(format!("Failed to build HTTP client: {e}")))?;
        Ok(Self { http, config })
    }

    fn endpoint(&self) -> String {
        format!("{}/chat/completions", self.config.base_url)
    }

    fn require_api_key(&self) -> Result<&str, DomainError> {
        self.config.api_key.as_deref().ok_or_else(|| {
            DomainError::unavailable(
                "LLM_NOT_CONFIGURED",
                "Genie isn't available right now because the AI service isn't configured.",
            )
        })
    }

    fn redact(&self, text: &str) -> String {
        match self.config.api_key.as_deref() {
            Some(key) if !key.is_empty() => text.replace(key, "<redacted>"),
            _ => text.to_string(),
        }
    }
}

#[async_trait]
impl LlmClient for OpenAiCompatClient {
    fn is_configured(&self) -> bool {
        self.config.api_key.is_some()
    }

    fn model_name(&self) -> &str {
        &self.config.model
    }

    async fn stream_chat(
        &self,
        request: LlmChatRequest,
        delta_tx: mpsc::UnboundedSender<String>,
        mut cancel_rx: watch::Receiver<bool>,
    ) -> Result<LlmChatResponse, DomainError> {
        let api_key = self.require_api_key()?;
        let messages = request
            .messages
            .iter()
            .map(encode_message)
            .collect::<Vec<_>>();

        let mut body = json!({
            "model": self.config.model,
            "messages": messages,
            "stream": true,
            "stream_options": { "include_usage": true }
        });
        if !request.tools.is_empty()
            && let Some(obj) = body.as_object_mut()
        {
            obj.insert("tools".to_string(), Value::Array(request.tools));
            obj.insert("tool_choice".to_string(), json!("auto"));
        }

        let max_attempts = 3usize;
        let mut response = None;
        for attempt in 0..max_attempts {
            let res = tokio::select! {
                changed = wait_for_cancel(&mut cancel_rx) => {
                    if changed {
                        return Ok(cancelled_response());
                    }
                    return Err(DomainError::unavailable("LLM_CANCELLED", "Request cancelled."));
                }
                res = self.http
                    .post(self.endpoint())
                    .bearer_auth(api_key)
                    .json(&body)
                    .send() => {
                        res.map_err(|e| {
                            let msg = self.redact(&e.to_string());
                            tracing::error!(
                                error = %msg,
                                timeout = e.is_timeout(),
                                connect = e.is_connect(),
                                "LLM HTTP request failed"
                            );
                            classify_reqwest_error(&e)
                        })?
                    }
            };

            let status = res.status();
            if status.is_success() {
                response = Some(res);
                break;
            }

            let retry_after = parse_retry_after(
                res.headers()
                    .get(reqwest::header::RETRY_AFTER)
                    .and_then(|v| v.to_str().ok()),
            );
            let err_body = res.text().await.unwrap_or_default();
            let safe_body = self.redact(&err_body);
            let snippet: String = safe_body.chars().take(500).collect();

            let err = classify_http_error(status, &safe_body, retry_after, &self.config.model);
            let lower = safe_body.to_ascii_lowercase();
            let can_retry = attempt + 1 < max_attempts
                && matches!(status.as_u16(), 429 | 503 | 529)
                && !lower.contains("billing");

            if can_retry {
                let wait_secs = retry_after.unwrap_or(2 * (attempt as u64 + 1)).min(8);
                tracing::warn!(
                    status = %status,
                    attempt = attempt + 1,
                    wait_secs = wait_secs,
                    model = %self.config.model,
                    "transient LLM error; retrying"
                );
                tokio::select! {
                    _ = wait_for_cancel(&mut cancel_rx) => {
                        return Ok(cancelled_response());
                    }
                    _ = tokio::time::sleep(Duration::from_secs(wait_secs)) => {}
                }
                continue;
            }

            tracing::error!(
                status = %status,
                model = %self.config.model,
                retry_after_secs = ?retry_after,
                body = %snippet,
                "LLM API returned error status"
            );
            return Err(err);
        }

        let response = response.ok_or_else(|| {
            DomainError::unavailable(
                "LLM_OVERLOADED",
                "The AI service is busy right now. Please try again in a few seconds.",
            )
        })?;

        let mut stream = response.bytes_stream();
        let mut accumulator = StreamAccumulator::default();
        let mut buffer = String::new();

        loop {
            let next_chunk = tokio::select! {
                _ = wait_for_cancel(&mut cancel_rx) => {
                    return Ok(accumulator.finish(true));
                }
                chunk = stream.next() => chunk,
            };

            match next_chunk {
                Some(Ok(bytes)) => {
                    let piece = String::from_utf8_lossy(&bytes);
                    buffer.push_str(&piece);
                    if process_sse_buffer(&mut buffer, &mut accumulator, &delta_tx)? {
                        return Ok(accumulator.finish(false));
                    }
                }
                Some(Err(err)) => {
                    let msg = self.redact(&err.to_string());
                    tracing::error!(error = %msg, timeout = err.is_timeout(), "LLM SSE stream read error");
                    return if err.is_timeout() {
                        Err(DomainError::gateway_timeout(
                            "LLM_TIMEOUT",
                            "Genie took too long to finish replying. Please try again.",
                        ))
                    } else {
                        Err(DomainError::bad_gateway(
                            "LLM_STREAM_ERROR",
                            "Connection interrupted while Genie was responding. Please try again.",
                        ))
                    };
                }
                None => {
                    // Flush any trailing line if the server closed without a final newline.
                    if !buffer.trim().is_empty() {
                        buffer.push('\n');
                        let _ = process_sse_buffer(&mut buffer, &mut accumulator, &delta_tx)?;
                    }
                    return Ok(accumulator.finish(false));
                }
            }
        }
    }

    async fn generate_title(
        &self,
        user_message: &str,
        assistant_reply: &str,
    ) -> Result<String, DomainError> {
        let api_key = self.require_api_key()?;
        let user_excerpt: String = user_message.chars().take(500).collect();
        let reply_excerpt: String = assistant_reply.chars().take(500).collect();

        let body = json!({
            "model": self.config.title_model,
            "messages": [
                {
                    "role": "system",
                    "content": "Write a concise 3 to 6 word title for this food delivery chat. Return only the plain title with no quotes, punctuation at the end, or extra text."
                },
                {
                    "role": "user",
                    "content": format!("User: {user_excerpt}\nAssistant: {reply_excerpt}")
                }
            ],
            "temperature": 0.3,
            "max_tokens": 32,
            "stream": false
        });

        let response = tokio::time::timeout(
            Duration::from_secs(10),
            self.http
                .post(self.endpoint())
                .bearer_auth(api_key)
                .json(&body)
                .send(),
        )
        .await
        .map_err(|_| DomainError::unavailable("LLM_TIMEOUT", "Title generation timed out."))?
        .map_err(|e| {
            tracing::warn!(error = %self.redact(&e.to_string()), "title generation request failed");
            DomainError::unavailable("LLM_ERROR", "Title generation request failed.")
        })?;

        if !response.status().is_success() {
            let status = response.status();
            let retry_after = parse_retry_after(
                response
                    .headers()
                    .get(reqwest::header::RETRY_AFTER)
                    .and_then(|v| v.to_str().ok()),
            );
            let err_body = response.text().await.unwrap_or_default();
            let safe_body = self.redact(&err_body);
            tracing::warn!(
                status = %status,
                model = %self.config.title_model,
                body = %safe_body.chars().take(300).collect::<String>(),
                "title generation returned error status"
            );
            return Err(classify_http_error(
                status,
                &safe_body,
                retry_after,
                &self.config.title_model,
            ));
        }

        let payload: Value = response
            .json()
            .await
            .map_err(|_| DomainError::unavailable("LLM_ERROR", "Invalid title JSON response."))?;

        let content = payload
            .pointer("/choices/0/message/content")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        Ok(content)
    }
}

async fn wait_for_cancel(cancel_rx: &mut watch::Receiver<bool>) -> bool {
    if *cancel_rx.borrow() {
        return true;
    }
    while cancel_rx.changed().await.is_ok() {
        if *cancel_rx.borrow() {
            return true;
        }
    }
    false
}

fn encode_message(msg: &LlmMessage) -> Value {
    let mut obj = serde_json::Map::new();
    obj.insert("role".to_string(), json!(msg.role));

    match msg.content.as_deref() {
        Some(text) => {
            obj.insert("content".to_string(), json!(text));
        }
        None if msg.tool_calls.is_some() => {
            // OpenAI-compatible endpoints expect `content: null` or omitted when only tool_calls are present.
            obj.insert("content".to_string(), Value::Null);
        }
        None => {
            obj.insert("content".to_string(), json!(""));
        }
    }

    if let Some(calls) = &msg.tool_calls
        && !calls.is_empty()
    {
        let encoded_calls: Vec<Value> = calls
            .iter()
            .map(|tc| {
                let mut call = serde_json::Map::new();
                call.insert("id".to_string(), json!(tc.id));
                call.insert("type".to_string(), json!(tc.kind));
                call.insert(
                    "function".to_string(),
                    json!({
                        "name": tc.function.name,
                        "arguments": tc.function.arguments
                    }),
                );
                if let Some(extra) = &tc.extra_content {
                    call.insert("extra_content".to_string(), extra.clone());
                }
                Value::Object(call)
            })
            .collect();
        obj.insert("tool_calls".to_string(), Value::Array(encoded_calls));
    }

    if let Some(id) = &msg.tool_call_id {
        obj.insert("tool_call_id".to_string(), json!(id));
    }
    if let Some(name) = &msg.name {
        obj.insert("name".to_string(), json!(name));
    }

    Value::Object(obj)
}

#[derive(Default)]
struct PartialToolCall {
    id: String,
    kind: String,
    name: String,
    arguments: String,
    extra_content: Option<Value>,
}

/// Accumulates streamed OpenAI-compatible chat completion chunks into a final response.
///
/// Tracks tool calls by both `id` and `index` because Gemini's OpenAI-compatible endpoint
/// emits parallel tool calls with distinct `id`s that omit `index` or reuse `index: 0`.
#[derive(Default)]
pub struct StreamAccumulator {
    content: String,
    tool_calls: Vec<PartialToolCall>,
    tool_call_by_id: HashMap<String, usize>,
    tool_call_by_index: BTreeMap<usize, usize>,
    finish_reason: Option<String>,
    usage: LlmUsage,
}

impl StreamAccumulator {
    /// Applies one JSON payload from an SSE `data:` line.
    pub fn apply_chunk(&mut self, chunk: &Value, delta_tx: Option<&mpsc::UnboundedSender<String>>) {
        if let Some(usage) = chunk.get("usage").filter(|v| v.is_object()) {
            if let Some(p) = usage.get("prompt_tokens").and_then(Value::as_i64) {
                self.usage.prompt_tokens = i32::try_from(p).ok();
            }
            if let Some(c) = usage.get("completion_tokens").and_then(Value::as_i64) {
                self.usage.completion_tokens = i32::try_from(c).ok();
            }
        }

        let Some(choice) = chunk.pointer("/choices/0") else {
            return;
        };

        if let Some(reason) = choice.get("finish_reason").and_then(Value::as_str)
            && !reason.is_empty()
        {
            self.finish_reason = Some(reason.to_string());
        }

        let Some(delta) = choice.get("delta") else {
            return;
        };

        if let Some(text) = delta.get("content").and_then(Value::as_str)
            && !text.is_empty()
        {
            self.content.push_str(text);
            if let Some(tx) = delta_tx {
                let _ = tx.send(text.to_string());
            }
        }

        if let Some(calls) = delta.get("tool_calls").and_then(Value::as_array) {
            for call in calls {
                let raw_index = call
                    .get("index")
                    .and_then(Value::as_u64)
                    .map(|n| n as usize);
                let id_opt = call
                    .get("id")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty());

                let slot = if let Some(id) = id_opt {
                    if let Some(&existing) = self.tool_call_by_id.get(id) {
                        existing
                    } else {
                        // A brand-new non-empty `id` always starts a new tool call, even when
                        // Gemini reuses `index: 0` or omits `index` across parallel tool calls.
                        let idx = self.tool_calls.len();
                        self.tool_calls.push(PartialToolCall {
                            id: id.to_string(),
                            ..PartialToolCall::default()
                        });
                        self.tool_call_by_id.insert(id.to_string(), idx);
                        if let Some(raw_idx) = raw_index {
                            self.tool_call_by_index.insert(raw_idx, idx);
                        }
                        idx
                    }
                } else {
                    let key = raw_index.unwrap_or(0);
                    if let Some(&existing) = self.tool_call_by_index.get(&key) {
                        existing
                    } else {
                        let idx = self.tool_calls.len();
                        self.tool_calls.push(PartialToolCall::default());
                        self.tool_call_by_index.insert(key, idx);
                        idx
                    }
                };

                let entry = &mut self.tool_calls[slot];

                if let Some(id) = id_opt {
                    entry.id = id.to_string();
                }
                if let Some(kind) = call.get("type").and_then(Value::as_str)
                    && !kind.is_empty()
                {
                    entry.kind = kind.to_string();
                }
                if let Some(func) = call.get("function") {
                    if let Some(name) = func.get("name").and_then(Value::as_str)
                        && !name.is_empty()
                    {
                        entry.name.push_str(name);
                    }
                    if let Some(args) = func.get("arguments").and_then(Value::as_str) {
                        entry.arguments.push_str(args);
                    }
                }
                // Preserve provider metadata (e.g. Gemini `extra_content.google.thought_signature`).
                if let Some(extra) = call.get("extra_content")
                    && !extra.is_null()
                {
                    entry.extra_content = Some(extra.clone());
                }
            }
        }
    }

    pub fn finish(self, cancelled: bool) -> LlmChatResponse {
        let tool_calls = self
            .tool_calls
            .into_iter()
            .filter(|tc| !tc.name.is_empty())
            .map(|tc| ToolCall {
                id: if tc.id.is_empty() {
                    format!("call_{}", Uuid::new_v4().simple())
                } else {
                    tc.id
                },
                kind: if tc.kind.is_empty() {
                    "function".to_string()
                } else {
                    tc.kind
                },
                function: ToolCallFunction {
                    name: tc.name,
                    arguments: if tc.arguments.is_empty() {
                        "{}".to_string()
                    } else {
                        tc.arguments
                    },
                },
                extra_content: tc.extra_content,
            })
            .collect();

        let finish_reason = if cancelled {
            "cancelled".to_string()
        } else {
            self.finish_reason.unwrap_or_else(|| "stop".to_string())
        };

        LlmChatResponse {
            content: self.content,
            tool_calls,
            finish_reason,
            usage: self.usage,
            cancelled,
        }
    }
}

/// Drains complete newline-delimited SSE lines from `buffer`. Returns `true` when `[DONE]` is seen.
pub fn process_sse_buffer(
    buffer: &mut String,
    accumulator: &mut StreamAccumulator,
    delta_tx: &mpsc::UnboundedSender<String>,
) -> Result<bool, DomainError> {
    while let Some(pos) = buffer.find('\n') {
        let mut line = buffer[..pos].to_string();
        buffer.drain(..=pos);
        if line.ends_with('\r') {
            line.pop();
        }
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with(':') {
            continue;
        }
        let Some(data) = trimmed.strip_prefix("data:") else {
            continue;
        };
        let payload = data.trim();
        if payload == "[DONE]" {
            return Ok(true);
        }
        let json_chunk: Value = serde_json::from_str(payload).map_err(|e| {
            tracing::error!(error = %e, "failed to parse LLM SSE chunk JSON");
            DomainError::bad_gateway(
                "LLM_STREAM_ERROR",
                "Received an unreadable response from the AI service. Please try again.",
            )
        })?;
        // Some OpenAI-compatible providers emit HTTP 200 and send rate/quota errors inside SSE data.
        if let Some(err_obj) = json_chunk.get("error") {
            let code_num = err_obj
                .get("code")
                .and_then(Value::as_u64)
                .and_then(|n| u16::try_from(n).ok())
                .and_then(|n| StatusCode::from_u16(n).ok())
                .unwrap_or(StatusCode::BAD_GATEWAY);
            let err_text = serde_json::to_string(&json_chunk).unwrap_or_default();
            tracing::error!(status = %code_num, body = %err_text.chars().take(400).collect::<String>(), "LLM emitted mid-stream error");
            return Err(classify_http_error(code_num, &err_text, None, "active"));
        }
        accumulator.apply_chunk(&json_chunk, Some(delta_tx));
    }
    Ok(false)
}

fn cancelled_response() -> LlmChatResponse {
    LlmChatResponse {
        content: String::new(),
        tool_calls: Vec::new(),
        finish_reason: "cancelled".to_string(),
        usage: LlmUsage::default(),
        cancelled: true,
    }
}

fn classify_reqwest_error(err: &reqwest::Error) -> DomainError {
    if err.is_timeout() {
        DomainError::gateway_timeout(
            "LLM_TIMEOUT",
            "Genie took too long to respond. Please try again.",
        )
    } else if err.is_connect() {
        DomainError::unavailable(
            "LLM_UNAVAILABLE",
            "Unable to reach the AI service right now. Please check your internet connection and try again.",
        )
    } else {
        DomainError::bad_gateway(
            "LLM_NETWORK_ERROR",
            "Connection to the AI service dropped. Please try again.",
        )
    }
}

/// Parses an integer `Retry-After` header in seconds, clamped to a safe range.
pub fn parse_retry_after(raw: Option<&str>) -> Option<u64> {
    let secs = raw?.trim().parse::<u64>().ok()?;
    Some(secs.clamp(1, 3600))
}

/// Extracts the provider error message from OpenAI (`{error:{message}}`) or Gemini (`[{error:{message}}]`).
pub fn extract_provider_error_message(body: &str) -> Option<String> {
    let parsed: Value = serde_json::from_str(body).ok()?;
    let msg = parsed
        .pointer("/error/message")
        .or_else(|| parsed.pointer("/0/error/message"))
        .or_else(|| parsed.get("error").filter(|v| v.is_string()))
        .and_then(Value::as_str)?
        .trim();
    if msg.is_empty() {
        None
    } else {
        Some(msg.to_string())
    }
}

/// Maps an LLM provider HTTP status and error body to a clean, actionable `DomainError`.
pub fn classify_http_error(
    status: StatusCode,
    body: &str,
    retry_after_secs: Option<u64>,
    model: &str,
) -> DomainError {
    let provider_msg = extract_provider_error_message(body).unwrap_or_default();
    let lower = provider_msg.to_ascii_lowercase();

    match status.as_u16() {
        429 => {
            let message = if lower.contains("quota") || lower.contains("billing") {
                "Genie's usage quota has been reached. Please try again later."
            } else if let Some(secs) = retry_after_secs {
                return DomainError::rate_limited(
                    "LLM_RATE_LIMITED",
                    format!("Too many requests to Genie. Please try again in {secs}s."),
                    Some(secs),
                );
            } else {
                "Too many requests to Genie right now. Please wait a moment and try again."
            };
            DomainError::rate_limited("LLM_RATE_LIMITED", message, retry_after_secs)
        }
        401 | 403 => DomainError::bad_gateway(
            "LLM_AUTH_ERROR",
            "Genie is temporarily unavailable because of an AI configuration issue.",
        ),
        404 => DomainError::bad_gateway(
            "LLM_MODEL_NOT_FOUND",
            format!(
                "The configured AI model '{model}' is unavailable or retired. Please switch to a supported model."
            ),
        ),
        400 => {
            if lower.contains("model")
                || lower.contains("deprecated")
                || lower.contains("no longer available")
            {
                DomainError::bad_gateway(
                    "LLM_MODEL_UNSUPPORTED",
                    format!(
                        "The configured AI model '{model}' isn't supported for this request. Please switch to a supported model."
                    ),
                )
            } else if lower.contains("token")
                || lower.contains("context")
                || lower.contains("too long")
                || lower.contains("maximum length")
            {
                DomainError::bad_request(
                    "LLM_CONTEXT_TOO_LARGE",
                    "This conversation is too long for Genie to process. Start a new chat and try again.",
                    None,
                )
            } else {
                DomainError::bad_gateway(
                    "LLM_INVALID_REQUEST",
                    "Genie couldn't process that message. Please rephrase and try again.",
                )
            }
        }
        503 | 529 => DomainError::unavailable(
            "LLM_OVERLOADED",
            "The AI service is busy right now. Please try again in a few seconds.",
        ),
        504 => DomainError::gateway_timeout(
            "LLM_TIMEOUT",
            "Genie took too long to respond. Please try again.",
        ),
        500..=599 => DomainError::bad_gateway(
            "LLM_PROVIDER_ERROR",
            "The AI service ran into a temporary issue. Please try again.",
        ),
        _ => DomainError::bad_gateway(
            "LLM_ERROR",
            "Genie hit an unexpected AI service error. Please try again.",
        ),
    }
}
