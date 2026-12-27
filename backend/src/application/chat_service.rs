//! Genie chat orchestration service: CRUD, SSE agent loop, planning, auto-title, cancellation.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use async_trait::async_trait;
use serde_json::{Value, json};
use tokio::sync::{mpsc, watch};
use uuid::Uuid;

use crate::application::ports::{
    ChatRepository, LlmChatRequest, LlmClient, LlmMessage, NewChatMessageParams, ToolExecutor,
};
use crate::domain::chat::{
    AgentPlan, ChatMessage, ChatMessageStatus, ChatRole, ChatSseEvent, ConversationDetail,
    ConversationSummary, DEFAULT_CONVERSATION_TITLE, PromptContext,
    build_system_prompt_with_context, fallback_title_from_message, sanitize_generated_title,
    trim_history_safely, validate_chat_message, validate_conversation_title, validate_plan,
};

/// Optional hook supplying dynamic prompt context (G2 favorites, meal time/weather, pricing rules).
#[async_trait]
pub trait PromptContextProvider: Send + Sync {
    async fn build_context(&self, user: &User) -> PromptContext;
}
use crate::domain::errors::DomainError;
use crate::domain::user::User;

pub const UPDATE_PLAN_TOOL_NAME: &str = "update_plan";

#[derive(Debug, Clone)]
pub struct ChatServiceConfig {
    pub max_tool_iterations: usize,
    pub max_history_messages: usize,
    pub max_message_chars: usize,
    pub stream_timeout_secs: u64,
}

struct ActiveTurn {
    user_id: Uuid,
    turn_id: Uuid,
    cancel_tx: watch::Sender<bool>,
}

/// Coordinates a single active streaming turn per conversation and supports safe cancellation.
#[derive(Clone, Default)]
pub struct ActiveTurns {
    inner: Arc<Mutex<HashMap<Uuid, ActiveTurn>>>,
}

impl ActiveTurns {
    fn try_start(
        &self,
        conversation_id: Uuid,
        user_id: Uuid,
        turn_id: Uuid,
    ) -> Result<(watch::Sender<bool>, watch::Receiver<bool>, TurnGuard), DomainError> {
        let mut map = self
            .inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if map.contains_key(&conversation_id) {
            return Err(DomainError::conflict(
                "TURN_IN_PROGRESS",
                "Genie is still replying to your previous message. Stop it or wait a moment.",
                None,
            ));
        }
        let (cancel_tx, cancel_rx) = watch::channel(false);
        map.insert(
            conversation_id,
            ActiveTurn {
                user_id,
                turn_id,
                cancel_tx: cancel_tx.clone(),
            },
        );
        let guard = TurnGuard {
            turns: self.clone(),
            conversation_id,
            turn_id,
        };
        Ok((cancel_tx, cancel_rx, guard))
    }

    /// Signals cancellation for the active turn if owned by `user_id`. Returns `true` if a turn existed.
    pub fn cancel(&self, conversation_id: Uuid, user_id: Uuid) -> bool {
        let map = self
            .inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(entry) = map.get(&conversation_id)
            && entry.user_id == user_id
        {
            let _ = entry.cancel_tx.send(true);
            return true;
        }
        false
    }
}

/// RAII guard that releases the active-turn slot even on early error or task abort.
pub struct TurnGuard {
    turns: ActiveTurns,
    conversation_id: Uuid,
    turn_id: Uuid,
}

impl Drop for TurnGuard {
    fn drop(&mut self) {
        let mut map = self
            .turns
            .inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if map
            .get(&self.conversation_id)
            .is_some_and(|e| e.turn_id == self.turn_id)
        {
            map.remove(&self.conversation_id);
        }
    }
}

/// Prepared state returned synchronously before an SSE stream begins so HTTP errors
/// (`400`, `404`, `409`, `503`) return normal JSON responses prior to streaming.
pub struct PreparedTurn {
    pub user: User,
    pub conversation_id: Uuid,
    pub turn_id: Uuid,
    pub user_message_id: Uuid,
    pub user_content: String,
    pub history_before_turn: Vec<ChatMessage>,
    pub title_is_auto: bool,
    pub initial_plan: Option<AgentPlan>,
    pub cancel_tx: watch::Sender<bool>,
    pub cancel_rx: watch::Receiver<bool>,
    pub guard: TurnGuard,
}

/// Aggregated result for non-streaming callers (`POST /api/chat/{id}/messages?stream=false`).
#[derive(Debug, Clone, serde::Serialize)]
pub struct NonStreamTurnResponse {
    pub conversation_id: Uuid,
    pub user_message_id: Uuid,
    pub assistant_message_id: Option<Uuid>,
    pub turn_id: Uuid,
    pub reply: String,
    pub active_plan: Option<AgentPlan>,
    pub title: Option<String>,
    pub status: ChatMessageStatus,
    pub finish_reason: String,
    pub total_tool_calls: usize,
    pub prompt_tokens: Option<i32>,
    pub completion_tokens: Option<i32>,
    pub latency_ms: u64,
    pub events: Vec<ChatSseEvent>,
}

#[derive(Clone)]
pub struct ChatService {
    repo: Arc<dyn ChatRepository>,
    llm: Arc<dyn LlmClient>,
    tools: Arc<dyn ToolExecutor>,
    active_turns: ActiveTurns,
    config: ChatServiceConfig,
    prompt_context: Option<Arc<dyn PromptContextProvider>>,
}

impl ChatService {
    pub fn new(
        repo: Arc<dyn ChatRepository>,
        llm: Arc<dyn LlmClient>,
        tools: Arc<dyn ToolExecutor>,
        config: ChatServiceConfig,
    ) -> Self {
        Self {
            repo,
            llm,
            tools,
            active_turns: ActiveTurns::default(),
            config,
            prompt_context: None,
        }
    }

    pub fn with_prompt_context(mut self, provider: Arc<dyn PromptContextProvider>) -> Self {
        self.prompt_context = Some(provider);
        self
    }

    pub async fn create_conversation(
        &self,
        user_id: Uuid,
        title: Option<String>,
    ) -> Result<ConversationSummary, DomainError> {
        match title {
            Some(raw) if !raw.trim().is_empty() => {
                let clean = validate_conversation_title(&raw)?;
                self.repo.create_conversation(user_id, &clean, false).await
            }
            _ => {
                self.repo
                    .create_conversation(user_id, DEFAULT_CONVERSATION_TITLE, true)
                    .await
            }
        }
    }

    pub async fn list_conversations(
        &self,
        user_id: Uuid,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<ConversationSummary>, DomainError> {
        let clamped_limit = limit.clamp(1, 100);
        let clamped_offset = offset.max(0);
        self.repo
            .list_conversations(user_id, clamped_limit, clamped_offset)
            .await
    }

    pub async fn get_conversation(
        &self,
        user_id: Uuid,
        conversation_id: Uuid,
    ) -> Result<ConversationDetail, DomainError> {
        self.repo.get_conversation(user_id, conversation_id).await
    }

    pub async fn rename_conversation(
        &self,
        user_id: Uuid,
        conversation_id: Uuid,
        raw_title: &str,
    ) -> Result<ConversationSummary, DomainError> {
        let clean = validate_conversation_title(raw_title)?;
        let updated = self
            .repo
            .update_conversation_title(user_id, conversation_id, &clean, false, false)
            .await?;
        updated.ok_or_else(|| DomainError::not_found("NOT_FOUND", "Conversation not found."))
    }

    pub async fn delete_conversation(
        &self,
        user_id: Uuid,
        conversation_id: Uuid,
    ) -> Result<(), DomainError> {
        // Stop any running turn owned by this user before deleting the conversation row.
        self.active_turns.cancel(conversation_id, user_id);
        let deleted = self
            .repo
            .delete_conversation(user_id, conversation_id)
            .await?;
        if !deleted {
            return Err(DomainError::not_found(
                "NOT_FOUND",
                "Conversation not found.",
            ));
        }
        Ok(())
    }

    pub async fn cancel_turn(
        &self,
        user_id: Uuid,
        conversation_id: Uuid,
    ) -> Result<bool, DomainError> {
        // Verify ownership first so callers cannot probe foreign conversation IDs.
        let _ = self.repo.get_conversation(user_id, conversation_id).await?;
        Ok(self.active_turns.cancel(conversation_id, user_id))
    }

    /// Validates input, checks LLM readiness, verifies ownership, locks the active turn slot,
    /// and persists the incoming user message before streaming starts.
    pub async fn prepare_turn(
        &self,
        user: &User,
        conversation_id: Uuid,
        raw_content: &str,
    ) -> Result<PreparedTurn, DomainError> {
        let content = validate_chat_message(raw_content, self.config.max_message_chars)?;

        if !self.llm.is_configured() {
            return Err(DomainError::unavailable(
                "LLM_NOT_CONFIGURED",
                "Genie isn't available right now because the AI service isn't configured.",
            ));
        }

        let detail = self.repo.get_conversation(user.id, conversation_id).await?;
        let turn_id = Uuid::new_v4();
        let (cancel_tx, cancel_rx, guard) =
            self.active_turns
                .try_start(conversation_id, user.id, turn_id)?;

        let user_message_id = Uuid::new_v4();
        let user_msg = self
            .repo
            .append_message(NewChatMessageParams {
                id: user_message_id,
                conversation_id,
                role: ChatRole::User,
                content: Some(content.clone()),
                tool_calls: None,
                tool_call_id: None,
                tool_name: None,
                is_error: false,
                plan_snapshot: None,
                status: ChatMessageStatus::Completed,
                model: None,
                prompt_tokens: None,
                completion_tokens: None,
            })
            .await?;

        let mut history = detail.messages;
        history.push(user_msg);

        Ok(PreparedTurn {
            user: user.clone(),
            conversation_id,
            turn_id,
            user_message_id,
            user_content: content,
            history_before_turn: history,
            title_is_auto: detail.title_is_auto,
            initial_plan: detail.active_plan,
            cancel_tx,
            cancel_rx,
            guard,
        })
    }

    /// Runs the full agentic tool-calling loop, sending typed events onto `event_tx`.
    /// Cancels automatically if either `POST /api/chat/{id}/cancel` fires or the SSE client disconnects.
    pub async fn run_turn(&self, prepared: PreparedTurn, event_tx: mpsc::Sender<ChatSseEvent>) {
        let cancel_tx = prepared.cancel_tx.clone();
        let _guard = prepared.guard;
        let timeout = Duration::from_secs(self.config.stream_timeout_secs.max(15));

        let loop_future = self.execute_agent_loop(
            prepared.user,
            prepared.conversation_id,
            prepared.turn_id,
            prepared.user_message_id,
            prepared.user_content,
            prepared.history_before_turn,
            prepared.title_is_auto,
            prepared.initial_plan,
            prepared.cancel_rx,
            event_tx.clone(),
        );

        let result = tokio::select! {
            _ = event_tx.closed() => {
                // Client dropped the SSE connection: cancel any in-flight LLM call cleanly.
                let _ = cancel_tx.send(true);
                return;
            }
            res = tokio::time::timeout(timeout, loop_future) => res,
        };

        if result.is_err() {
            let _ = cancel_tx.send(true);
            let timeout_msg = "Genie took too long to complete this turn. Please try again.";
            let _ = self
                .repo
                .append_message(NewChatMessageParams {
                    id: Uuid::new_v4(),
                    conversation_id: prepared.conversation_id,
                    role: ChatRole::Assistant,
                    content: Some(timeout_msg.to_string()),
                    tool_calls: None,
                    tool_call_id: None,
                    tool_name: None,
                    is_error: true,
                    plan_snapshot: None,
                    status: ChatMessageStatus::Error,
                    model: Some(self.llm.model_name().to_string()),
                    prompt_tokens: None,
                    completion_tokens: None,
                })
                .await;
            let _ = event_tx
                .send(ChatSseEvent::Error {
                    code: "CHAT_TIMEOUT".to_string(),
                    message: timeout_msg.to_string(),
                    retryable: true,
                    retry_after_secs: None,
                })
                .await;
        }
    }

    /// Executes a turn without SSE by collecting all emitted events into one JSON response.
    pub async fn run_turn_buffered(
        &self,
        prepared: PreparedTurn,
    ) -> Result<NonStreamTurnResponse, DomainError> {
        let conversation_id = prepared.conversation_id;
        let user_message_id = prepared.user_message_id;
        let turn_id = prepared.turn_id;

        let (tx, mut rx) = mpsc::channel(256);
        let svc = self.clone();
        let task = tokio::spawn(async move {
            svc.run_turn(prepared, tx).await;
        });

        let mut events = Vec::new();
        let mut reply = String::new();
        let mut active_plan = None;
        let mut title = None;
        let mut assistant_message_id = None;
        let mut status = ChatMessageStatus::Completed;
        let mut finish_reason = "stop".to_string();
        let mut total_tool_calls = 0usize;
        let mut prompt_tokens = None;
        let mut completion_tokens = None;
        let mut latency_ms = 0u64;

        while let Some(ev) = rx.recv().await {
            match &ev {
                ChatSseEvent::Delta { text } => reply.push_str(text),
                ChatSseEvent::Plan { plan } => active_plan = Some(plan.clone()),
                ChatSseEvent::Title { title: t, .. } => title = Some(t.clone()),
                ChatSseEvent::Done {
                    message_id,
                    status: s,
                    finish_reason: fr,
                    total_tool_calls: tc,
                    prompt_tokens: pt,
                    completion_tokens: ct,
                    latency_ms: lm,
                } => {
                    assistant_message_id = *message_id;
                    status = *s;
                    finish_reason = fr.clone();
                    total_tool_calls = *tc;
                    prompt_tokens = *pt;
                    completion_tokens = *ct;
                    latency_ms = *lm;
                }
                _ => {}
            }
            events.push(ev);
        }

        let _ = task.await;

        Ok(NonStreamTurnResponse {
            conversation_id,
            user_message_id,
            assistant_message_id,
            turn_id,
            reply,
            active_plan,
            title,
            status,
            finish_reason,
            total_tool_calls,
            prompt_tokens,
            completion_tokens,
            latency_ms,
            events,
        })
    }

    #[allow(clippy::too_many_arguments)]
    async fn execute_agent_loop(
        &self,
        user: User,
        conversation_id: Uuid,
        turn_id: Uuid,
        user_message_id: Uuid,
        user_content: String,
        history: Vec<ChatMessage>,
        title_is_auto: bool,
        initial_plan: Option<AgentPlan>,
        cancel_rx: watch::Receiver<bool>,
        event_tx: mpsc::Sender<ChatSseEvent>,
    ) {
        let start = Instant::now();
        let is_first_user_turn = history.iter().filter(|m| m.role == ChatRole::User).count() == 1;

        let _ = event_tx
            .send(ChatSseEvent::Meta {
                conversation_id,
                user_message_id,
                turn_id,
            })
            .await;

        let replayable_history: Vec<ChatMessage> = history
            .iter()
            .filter(|m| {
                m.status != ChatMessageStatus::Error
                    && !(m.status == ChatMessageStatus::Cancelled
                        && m.content.as_deref().unwrap_or("").is_empty()
                        && m.tool_calls.is_none())
            })
            .cloned()
            .collect();
        let trimmed = trim_history_safely(&replayable_history, self.config.max_history_messages);
        let extra_ctx = match &self.prompt_context {
            Some(provider) => provider.build_context(&user).await,
            None => PromptContext::default(),
        };
        let mut llm_messages = Vec::with_capacity(trimmed.len() + 2);
        llm_messages.push(LlmMessage {
            role: "system".to_string(),
            content: Some(build_system_prompt_with_context(&user, &extra_ctx)),
            tool_calls: None,
            tool_call_id: None,
            name: None,
        });
        for msg in trimmed {
            llm_messages.push(chat_message_to_llm(msg));
        }

        let tool_defs = self.tools.tool_definitions();
        let model_name = self.llm.model_name().to_string();

        let mut total_tool_calls = 0usize;
        let mut total_prompt_tokens: i32 = 0;
        let mut total_completion_tokens: i32 = 0;
        let mut saw_prompt_tokens = false;
        let mut saw_completion_tokens = false;
        let mut previewed_this_turn = false;
        let mut current_plan = initial_plan;
        let mut final_reply = String::new();
        let mut final_message_id: Option<Uuid> = None;
        let mut final_status = ChatMessageStatus::Completed;
        let mut finish_reason = "stop".to_string();

        for iteration in 0..self.config.max_tool_iterations {
            if *cancel_rx.borrow() {
                final_status = ChatMessageStatus::Cancelled;
                finish_reason = "cancelled".to_string();
                break;
            }

            let (delta_tx, mut delta_rx) = mpsc::unbounded_channel::<String>();
            let event_tx_for_deltas = event_tx.clone();
            let forward_handle = tokio::spawn(async move {
                while let Some(chunk) = delta_rx.recv().await {
                    if event_tx_for_deltas
                        .send(ChatSseEvent::Delta { text: chunk })
                        .await
                        .is_err()
                    {
                        break;
                    }
                }
            });

            let response = self
                .llm
                .stream_chat(
                    LlmChatRequest {
                        messages: llm_messages.clone(),
                        tools: tool_defs.clone(),
                    },
                    delta_tx,
                    cancel_rx.clone(),
                )
                .await;

            // `delta_tx` was dropped inside `stream_chat`, so wait for all text deltas to flush
            // before emitting `tool_call` or `done` events to keep SSE ordering exact.
            let _ = forward_handle.await;

            let resp = match response {
                Ok(r) => r,
                Err(err) => {
                    tracing::warn!(
                        conversation_id = %conversation_id,
                        code = err.code(),
                        retryable = err.is_retryable(),
                        "LLM call failed during chat turn"
                    );
                    let err_msg = err.to_string();
                    let _ = self
                        .repo
                        .append_message(NewChatMessageParams {
                            id: Uuid::new_v4(),
                            conversation_id,
                            role: ChatRole::Assistant,
                            content: Some(err_msg.clone()),
                            tool_calls: None,
                            tool_call_id: None,
                            tool_name: None,
                            is_error: true,
                            plan_snapshot: current_plan.clone(),
                            status: ChatMessageStatus::Error,
                            model: Some(model_name.clone()),
                            prompt_tokens: None,
                            completion_tokens: None,
                        })
                        .await;
                    let _ = event_tx
                        .send(ChatSseEvent::Error {
                            code: err.code().to_string(),
                            message: err_msg,
                            retryable: err.is_retryable(),
                            retry_after_secs: err.retry_after_secs(),
                        })
                        .await;
                    final_status = ChatMessageStatus::Error;
                    finish_reason = "error".to_string();
                    break;
                }
            };

            if let Some(p) = resp.usage.prompt_tokens {
                total_prompt_tokens = total_prompt_tokens.saturating_add(p);
                saw_prompt_tokens = true;
            }
            if let Some(c) = resp.usage.completion_tokens {
                total_completion_tokens = total_completion_tokens.saturating_add(c);
                saw_completion_tokens = true;
            }

            let used_model = resp.model.clone().unwrap_or_else(|| model_name.clone());

            if resp.cancelled {
                if !resp.content.is_empty() {
                    final_reply.push_str(&resp.content);
                    if let Ok(saved) = self
                        .repo
                        .append_message(NewChatMessageParams {
                            id: Uuid::new_v4(),
                            conversation_id,
                            role: ChatRole::Assistant,
                            content: Some(resp.content),
                            tool_calls: None,
                            tool_call_id: None,
                            tool_name: None,
                            is_error: false,
                            plan_snapshot: current_plan.clone(),
                            status: ChatMessageStatus::Cancelled,
                            model: Some(used_model.clone()),
                            prompt_tokens: resp.usage.prompt_tokens,
                            completion_tokens: resp.usage.completion_tokens,
                        })
                        .await
                    {
                        final_message_id = Some(saved.id);
                    }
                }
                final_status = ChatMessageStatus::Cancelled;
                finish_reason = "cancelled".to_string();
                break;
            }

            if !resp.content.is_empty() {
                final_reply = resp.content.clone();
            }

            if resp.tool_calls.is_empty() {
                if resp.content.trim().is_empty() && final_reply.trim().is_empty() {
                    let err_msg = "Genie returned an empty reply. Please try again.".to_string();
                    if let Ok(saved) = self
                        .repo
                        .append_message(NewChatMessageParams {
                            id: Uuid::new_v4(),
                            conversation_id,
                            role: ChatRole::Assistant,
                            content: Some(err_msg.clone()),
                            tool_calls: None,
                            tool_call_id: None,
                            tool_name: None,
                            is_error: true,
                            plan_snapshot: current_plan.clone(),
                            status: ChatMessageStatus::Error,
                            model: Some(used_model.clone()),
                            prompt_tokens: resp.usage.prompt_tokens,
                            completion_tokens: resp.usage.completion_tokens,
                        })
                        .await
                    {
                        final_message_id = Some(saved.id);
                    }
                    let _ = event_tx
                        .send(ChatSseEvent::Error {
                            code: "LLM_EMPTY_RESPONSE".to_string(),
                            message: err_msg,
                            retryable: true,
                            retry_after_secs: None,
                        })
                        .await;
                    final_status = ChatMessageStatus::Error;
                    finish_reason = "empty_response".to_string();
                    break;
                }
                let saved = self
                    .repo
                    .append_message(NewChatMessageParams {
                        id: Uuid::new_v4(),
                        conversation_id,
                        role: ChatRole::Assistant,
                        content: Some(resp.content.clone()),
                        tool_calls: None,
                        tool_call_id: None,
                        tool_name: None,
                        is_error: false,
                        plan_snapshot: current_plan.clone(),
                        status: ChatMessageStatus::Completed,
                        model: Some(used_model.clone()),
                        prompt_tokens: resp.usage.prompt_tokens,
                        completion_tokens: resp.usage.completion_tokens,
                    })
                    .await;
                if let Ok(msg) = saved {
                    final_message_id = Some(msg.id);
                }
                finish_reason = resp.finish_reason;
                break;
            }

            // Persist the assistant tool-calling turn (including Gemini `extra_content`).
            let assistant_content = if resp.content.is_empty() {
                None
            } else {
                Some(resp.content.clone())
            };
            if let Ok(saved) = self
                .repo
                .append_message(NewChatMessageParams {
                    id: Uuid::new_v4(),
                    conversation_id,
                    role: ChatRole::Assistant,
                    content: assistant_content.clone(),
                    tool_calls: Some(resp.tool_calls.clone()),
                    tool_call_id: None,
                    tool_name: None,
                    is_error: false,
                    plan_snapshot: current_plan.clone(),
                    status: ChatMessageStatus::Completed,
                    model: Some(used_model.clone()),
                    prompt_tokens: resp.usage.prompt_tokens,
                    completion_tokens: resp.usage.completion_tokens,
                })
                .await
            {
                final_message_id = Some(saved.id);
            }

            llm_messages.push(LlmMessage {
                role: "assistant".to_string(),
                content: assistant_content,
                tool_calls: Some(resp.tool_calls.clone()),
                tool_call_id: None,
                name: None,
            });

            // Execute each requested tool call in order.
            for call in resp.tool_calls {
                if *cancel_rx.borrow() {
                    final_status = ChatMessageStatus::Cancelled;
                    finish_reason = "cancelled".to_string();
                    break;
                }

                total_tool_calls += 1;
                let parsed_args = serde_json::from_str::<Value>(&call.function.arguments);
                let display_args = parsed_args
                    .as_ref()
                    .cloned()
                    .unwrap_or_else(|_| json!({ "_raw": call.function.arguments }));

                let _ = event_tx
                    .send(ChatSseEvent::ToolCall {
                        id: call.id.clone(),
                        name: call.function.name.clone(),
                        arguments: display_args,
                    })
                    .await;

                let (is_error, result_payload) = match parsed_args {
                    Err(parse_err) => (
                        true,
                        json!({
                            "error": {
                                "code": "INVALID_INPUT",
                                "message": format!("Invalid JSON arguments for tool '{}': {parse_err}", call.function.name)
                            }
                        }),
                    ),
                    Ok(args_value) => {
                        self.run_single_tool(
                            &user,
                            conversation_id,
                            &call.function.name,
                            args_value,
                            &mut previewed_this_turn,
                            &mut current_plan,
                        )
                        .await
                    }
                };

                if call.function.name == UPDATE_PLAN_TOOL_NAME
                    && !is_error
                    && let Some(plan) = current_plan.clone()
                {
                    let _ = event_tx.send(ChatSseEvent::Plan { plan }).await;
                }

                let _ = event_tx
                    .send(ChatSseEvent::ToolResult {
                        id: call.id.clone(),
                        name: call.function.name.clone(),
                        is_error,
                        result: result_payload.clone(),
                    })
                    .await;

                let tool_text =
                    serde_json::to_string(&result_payload).unwrap_or_else(|_| "{}".to_string());

                let _ = self
                    .repo
                    .append_message(NewChatMessageParams {
                        id: Uuid::new_v4(),
                        conversation_id,
                        role: ChatRole::Tool,
                        content: Some(tool_text.clone()),
                        tool_calls: None,
                        tool_call_id: Some(call.id.clone()),
                        tool_name: Some(call.function.name.clone()),
                        is_error,
                        plan_snapshot: None,
                        status: ChatMessageStatus::Completed,
                        model: None,
                        prompt_tokens: None,
                        completion_tokens: None,
                    })
                    .await;

                llm_messages.push(LlmMessage {
                    role: "tool".to_string(),
                    content: Some(tool_text),
                    tool_calls: None,
                    tool_call_id: Some(call.id),
                    name: Some(call.function.name),
                });
            }

            if final_status == ChatMessageStatus::Cancelled {
                break;
            }

            if iteration + 1 == self.config.max_tool_iterations {
                // Run one final tool-less LLM synthesis pass so the user gets helpful results
                // instead of a dead-end "maximum steps" message whenever possible.
                llm_messages.push(LlmMessage {
                    role: "user".to_string(),
                    content: Some(
                        "You have reached the tool-call limit for this turn. Stop calling tools and give the user a concise, honest summary of the best safe options or findings so far (and ask one short question if needed)."
                            .to_string(),
                    ),
                    tool_calls: None,
                    tool_call_id: None,
                    name: None,
                });
                let (synth_tx, mut synth_rx) = mpsc::unbounded_channel::<String>();
                let ev_tx_synth = event_tx.clone();
                let synth_fwd = tokio::spawn(async move {
                    while let Some(chunk) = synth_rx.recv().await {
                        if ev_tx_synth
                            .send(ChatSseEvent::Delta { text: chunk })
                            .await
                            .is_err()
                        {
                            break;
                        }
                    }
                });
                let synth_res = self
                    .llm
                    .stream_chat(
                        LlmChatRequest {
                            messages: llm_messages.clone(),
                            tools: Vec::new(),
                        },
                        synth_tx,
                        cancel_rx.clone(),
                    )
                    .await;
                let _ = synth_fwd.await;

                let fallback_msg = "I reached the maximum number of steps for this turn. Please tell me how you'd like to proceed.".to_string();
                let (reply_text, used_reason, p_tok, c_tok, synth_model) = match synth_res {
                    Ok(r) if !r.cancelled && !r.content.trim().is_empty() => {
                        if let Some(p) = r.usage.prompt_tokens {
                            total_prompt_tokens = total_prompt_tokens.saturating_add(p);
                            saw_prompt_tokens = true;
                        }
                        if let Some(c) = r.usage.completion_tokens {
                            total_completion_tokens = total_completion_tokens.saturating_add(c);
                            saw_completion_tokens = true;
                        }
                        (
                            r.content,
                            "stop".to_string(),
                            r.usage.prompt_tokens,
                            r.usage.completion_tokens,
                            r.model.unwrap_or_else(|| model_name.clone()),
                        )
                    }
                    _ => {
                        let _ = event_tx
                            .send(ChatSseEvent::Delta {
                                text: fallback_msg.clone(),
                            })
                            .await;
                        (
                            fallback_msg,
                            "max_iterations".to_string(),
                            None,
                            None,
                            model_name.clone(),
                        )
                    }
                };

                if let Ok(saved) = self
                    .repo
                    .append_message(NewChatMessageParams {
                        id: Uuid::new_v4(),
                        conversation_id,
                        role: ChatRole::Assistant,
                        content: Some(reply_text.clone()),
                        tool_calls: None,
                        tool_call_id: None,
                        tool_name: None,
                        is_error: false,
                        plan_snapshot: current_plan.clone(),
                        status: ChatMessageStatus::Completed,
                        model: Some(synth_model),
                        prompt_tokens: p_tok,
                        completion_tokens: c_tok,
                    })
                    .await
                {
                    final_message_id = Some(saved.id);
                }
                final_reply = reply_text;
                finish_reason = used_reason;
            }
        }

        // Generate a concise conversation title after the first completed turn (never overwrites manual rename).
        if is_first_user_turn && title_is_auto && final_status != ChatMessageStatus::Error {
            let candidate = match self.llm.generate_title(&user_content, &final_reply).await {
                Ok(raw) => sanitize_generated_title(&raw),
                Err(_) => None,
            }
            .unwrap_or_else(|| fallback_title_from_message(&user_content));

            if let Ok(Some(updated)) = self
                .repo
                .update_conversation_title(user.id, conversation_id, &candidate, true, true)
                .await
            {
                let _ = event_tx
                    .send(ChatSseEvent::Title {
                        title: updated.title,
                        auto_generated: true,
                    })
                    .await;
            }
        }

        let _ = event_tx
            .send(ChatSseEvent::Done {
                message_id: final_message_id,
                status: final_status,
                finish_reason,
                total_tool_calls,
                prompt_tokens: saw_prompt_tokens.then_some(total_prompt_tokens),
                completion_tokens: saw_completion_tokens.then_some(total_completion_tokens),
                latency_ms: start.elapsed().as_millis() as u64,
            })
            .await;
    }

    async fn run_single_tool(
        &self,
        user: &User,
        conversation_id: Uuid,
        name: &str,
        args_value: Value,
        previewed_this_turn: &mut bool,
        current_plan: &mut Option<AgentPlan>,
    ) -> (bool, Value) {
        if name == UPDATE_PLAN_TOOL_NAME {
            let parsed: Result<AgentPlan, _> = serde_json::from_value(args_value);
            return match parsed
                .map_err(|e| {
                    DomainError::bad_request(
                        "INVALID_INPUT",
                        format!("Invalid plan payload: {e}"),
                        None,
                    )
                })
                .and_then(validate_plan)
            {
                Ok(plan) => {
                    if let Err(err) = self
                        .repo
                        .update_conversation_plan(user.id, conversation_id, &plan)
                        .await
                    {
                        return (
                            true,
                            json!({
                                "error": { "code": err.code(), "message": err.to_string() }
                            }),
                        );
                    }
                    *current_plan = Some(plan.clone());
                    (false, json!({ "ok": true, "plan": plan }))
                }
                Err(err) => (
                    true,
                    json!({
                        "error": { "code": err.code(), "message": err.to_string() }
                    }),
                ),
            };
        }

        // Enforce two-turn order confirmation in code: never preview and place in the same turn.
        if name == "place_order" && *previewed_this_turn {
            return (
                true,
                json!({
                    "error": {
                        "code": "USER_CONFIRMATION_REQUIRED",
                        "message": "Show the preview_order summary to the user and wait for explicit approval in a new message before calling place_order."
                    }
                }),
            );
        }

        match self.tools.execute_tool(user, name, args_value).await {
            Ok(out) => {
                if name == "preview_order" && !out.is_error {
                    *previewed_this_turn = true;
                }
                (out.is_error, out.payload)
            }
            Err(err) => (
                true,
                json!({
                    "error": {
                        "code": err.code(),
                        "message": err.to_string()
                    }
                }),
            ),
        }
    }
}

fn chat_message_to_llm(msg: &ChatMessage) -> LlmMessage {
    LlmMessage {
        role: msg.role.as_str().to_string(),
        content: msg.content.clone(),
        tool_calls: msg.tool_calls.clone(),
        tool_call_id: msg.tool_call_id.clone(),
        name: msg.tool_name.clone(),
    }
}

/// OpenAI function-calling schema for the internal `update_plan` tool (chat UI only, not `/mcp`).
pub fn update_plan_tool_definition() -> Value {
    json!({
        "type": "function",
        "function": {
            "name": UPDATE_PLAN_TOOL_NAME,
            "description": "Publish or update a short visible task checklist for the user during multi-step requests (search, compare, edit cart, preview, track, cancel). Skip for simple greetings or one-line Q&A.",
            "parameters": {
                "type": "object",
                "additionalProperties": false,
                "required": ["goal", "steps"],
                "properties": {
                    "goal": {
                        "type": "string",
                        "description": "Short summary of what you are doing for the user."
                    },
                    "steps": {
                        "type": "array",
                        "minItems": 1,
                        "maxItems": 12,
                        "items": {
                            "type": "object",
                            "additionalProperties": false,
                            "required": ["id", "title", "status"],
                            "properties": {
                                "id": { "type": "string", "description": "Short stable ID like step_1." },
                                "title": { "type": "string", "description": "Short imperative step label." },
                                "status": {
                                    "type": "string",
                                    "enum": ["pending", "in_progress", "done", "skipped", "failed"]
                                }
                            }
                        }
                    }
                }
            }
        }
    })
}
