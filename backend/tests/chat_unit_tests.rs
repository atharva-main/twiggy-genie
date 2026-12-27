//! Offline unit tests for Genie chat domain rules, SSE parser (incl. Gemini thought_signature),
//! tool definitions, and agentic orchestration loop.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use chrono::Utc;
use serde_json::{Value, json};
use tokio::sync::{mpsc, watch};
use uuid::Uuid;

use twiggy_backend::application::chat_service::{
    ChatService, ChatServiceConfig, UPDATE_PLAN_TOOL_NAME, update_plan_tool_definition,
};
use twiggy_backend::application::ports::{
    ChatRepository, LlmChatRequest, LlmChatResponse, LlmClient, LlmUsage, NewChatMessageParams,
    ToolExecutionOutput, ToolExecutor,
};
use twiggy_backend::domain::chat::{
    AgentPlan, ChatMessage, ChatMessageStatus, ChatRole, ChatSseEvent, ConversationDetail,
    ConversationSummary, PlanStep, PlanStepStatus, ToolCall, ToolCallFunction,
    fallback_title_from_message, sanitize_generated_title, trim_history_safely,
    validate_chat_message, validate_conversation_title, validate_plan,
};
use twiggy_backend::domain::errors::DomainError;
use twiggy_backend::domain::user::{Diet, User};
use twiggy_backend::infrastructure::config::{LlmConfig, LlmProviderConfig};
use twiggy_backend::infrastructure::llm::{
    OpenAiCompatClient, StreamAccumulator, classify_http_error, encode_message, parse_retry_after,
    process_sse_buffer, should_include_extra_content,
};

fn sample_user() -> User {
    User {
        id: Uuid::new_v4(),
        email: Some("genie@example.com".to_string()),
        name: "Genie Tester".to_string(),
        is_eval_user: true,
        address: "Indiranagar, Bengaluru".to_string(),
        city: "Bengaluru".to_string(),
        lat: 12.97,
        lng: 77.64,
        diet: Diet::Veg,
        allergens: vec!["peanut".to_string()],
        default_budget: Some(500),
        created_at: Utc::now(),
        updated_at: Utc::now(),
    }
}

#[derive(Default)]
struct MemoryChatStore {
    conversations: HashMap<Uuid, (Uuid, ConversationSummary)>,
    messages: HashMap<Uuid, Vec<ChatMessage>>,
    next_seq: i64,
}

#[derive(Clone, Default)]
struct MemoryChatRepo {
    store: Arc<Mutex<MemoryChatStore>>,
}

#[async_trait]
impl ChatRepository for MemoryChatRepo {
    async fn create_conversation(
        &self,
        user_id: Uuid,
        title: &str,
        title_is_auto: bool,
    ) -> Result<ConversationSummary, DomainError> {
        let mut s = self.store.lock().unwrap();
        let now = Utc::now();
        let summary = ConversationSummary {
            id: Uuid::new_v4(),
            title: title.to_string(),
            title_is_auto,
            active_plan: None,
            message_count: 0,
            last_message_preview: None,
            created_at: now,
            updated_at: now,
        };
        s.conversations
            .insert(summary.id, (user_id, summary.clone()));
        Ok(summary)
    }

    async fn list_conversations(
        &self,
        user_id: Uuid,
        _limit: i64,
        _offset: i64,
    ) -> Result<Vec<ConversationSummary>, DomainError> {
        let s = self.store.lock().unwrap();
        Ok(s.conversations
            .values()
            .filter(|(owner, _)| *owner == user_id)
            .map(|(_, c)| c.clone())
            .collect())
    }

    async fn get_conversation(
        &self,
        user_id: Uuid,
        conversation_id: Uuid,
    ) -> Result<ConversationDetail, DomainError> {
        let s = self.store.lock().unwrap();
        let (owner, conv) = s
            .conversations
            .get(&conversation_id)
            .ok_or_else(|| DomainError::not_found("NOT_FOUND", "Conversation not found."))?;
        if *owner != user_id {
            return Err(DomainError::not_found(
                "NOT_FOUND",
                "Conversation not found.",
            ));
        }
        Ok(ConversationDetail {
            id: conv.id,
            title: conv.title.clone(),
            title_is_auto: conv.title_is_auto,
            active_plan: conv.active_plan.clone(),
            created_at: conv.created_at,
            updated_at: conv.updated_at,
            messages: s
                .messages
                .get(&conversation_id)
                .cloned()
                .unwrap_or_default(),
        })
    }

    async fn update_conversation_title(
        &self,
        user_id: Uuid,
        conversation_id: Uuid,
        title: &str,
        title_is_auto: bool,
        only_if_auto: bool,
    ) -> Result<Option<ConversationSummary>, DomainError> {
        let mut s = self.store.lock().unwrap();
        let Some((owner, conv)) = s.conversations.get_mut(&conversation_id) else {
            return Ok(None);
        };
        if *owner != user_id {
            return Ok(None);
        }
        if only_if_auto && !conv.title_is_auto {
            return Ok(None);
        }
        conv.title = title.to_string();
        conv.title_is_auto = title_is_auto;
        conv.updated_at = Utc::now();
        Ok(Some(conv.clone()))
    }

    async fn update_conversation_plan(
        &self,
        user_id: Uuid,
        conversation_id: Uuid,
        plan: &AgentPlan,
    ) -> Result<(), DomainError> {
        let mut s = self.store.lock().unwrap();
        if let Some((owner, conv)) = s.conversations.get_mut(&conversation_id)
            && *owner == user_id
        {
            conv.active_plan = Some(plan.clone());
        }
        Ok(())
    }

    async fn delete_conversation(
        &self,
        user_id: Uuid,
        conversation_id: Uuid,
    ) -> Result<bool, DomainError> {
        let mut s = self.store.lock().unwrap();
        if s.conversations
            .get(&conversation_id)
            .is_some_and(|(owner, _)| *owner == user_id)
        {
            s.conversations.remove(&conversation_id);
            s.messages.remove(&conversation_id);
            return Ok(true);
        }
        Ok(false)
    }

    async fn append_message(
        &self,
        params: NewChatMessageParams,
    ) -> Result<ChatMessage, DomainError> {
        let mut s = self.store.lock().unwrap();
        s.next_seq += 1;
        let msg = ChatMessage {
            id: params.id,
            seq: s.next_seq,
            role: params.role,
            content: params.content,
            tool_calls: params.tool_calls,
            tool_call_id: params.tool_call_id,
            tool_name: params.tool_name,
            is_error: params.is_error,
            plan_snapshot: params.plan_snapshot,
            status: params.status,
            model: params.model,
            prompt_tokens: params.prompt_tokens,
            completion_tokens: params.completion_tokens,
            created_at: Utc::now(),
        };
        s.messages
            .entry(params.conversation_id)
            .or_default()
            .push(msg.clone());
        Ok(msg)
    }
}

struct FakeLlm {
    responses: Mutex<Vec<LlmChatResponse>>,
    title: String,
    seen_requests: Arc<Mutex<Vec<LlmChatRequest>>>,
}

#[async_trait]
impl LlmClient for FakeLlm {
    fn is_configured(&self) -> bool {
        true
    }

    fn model_name(&self) -> &str {
        "fake-model"
    }

    async fn stream_chat(
        &self,
        request: LlmChatRequest,
        delta_tx: mpsc::UnboundedSender<String>,
        _cancel_rx: watch::Receiver<bool>,
    ) -> Result<LlmChatResponse, DomainError> {
        self.seen_requests.lock().unwrap().push(request);
        let resp = self.responses.lock().unwrap().remove(0);
        if !resp.content.is_empty() {
            let _ = delta_tx.send(resp.content.clone());
        }
        Ok(resp)
    }

    async fn generate_title(
        &self,
        _user_message: &str,
        _assistant_reply: &str,
    ) -> Result<String, DomainError> {
        Ok(self.title.clone())
    }
}

struct FakeToolExecutor {
    calls: Arc<Mutex<Vec<String>>>,
}

#[async_trait]
impl ToolExecutor for FakeToolExecutor {
    fn tool_definitions(&self) -> Vec<Value> {
        vec![update_plan_tool_definition()]
    }

    async fn execute_tool(
        &self,
        _user: &User,
        name: &str,
        _arguments: Value,
    ) -> Result<ToolExecutionOutput, DomainError> {
        self.calls.lock().unwrap().push(name.to_string());
        Ok(ToolExecutionOutput {
            is_error: false,
            payload: json!({ "ok": true, "tool": name }),
        })
    }
}

#[test]
fn chat_domain_validation_and_titles() {
    assert!(validate_chat_message("   ", 100).is_err());
    assert!(validate_chat_message("hello", 4).is_err());
    assert_eq!(
        validate_chat_message("  hi there  ", 100).unwrap(),
        "hi there"
    );

    assert!(validate_conversation_title("   ").is_err());
    assert_eq!(
        validate_conversation_title("  Veg   Biryani  Order ").unwrap(),
        "Veg Biryani Order"
    );

    assert_eq!(
        sanitize_generated_title("# \"Quick Veg Biryani Plan\"\nExtra line"),
        Some("Quick Veg Biryani Plan".to_string())
    );
    assert_eq!(
        fallback_title_from_message("Find spicy\n  veg dosa near Indiranagar"),
        "Find spicy veg dosa near Indiranagar"
    );

    let plan = validate_plan(AgentPlan {
        goal: "  Order dinner ".to_string(),
        steps: vec![PlanStep {
            id: "".to_string(),
            title: "Search restaurants".to_string(),
            status: PlanStepStatus::InProgress,
        }],
    })
    .unwrap();
    assert_eq!(plan.goal, "Order dinner");
    assert_eq!(plan.steps[0].id, "step_1");
}

#[test]
fn trim_history_never_orphans_tool_messages() {
    let make_msg = |seq: i64, role: ChatRole| ChatMessage {
        id: Uuid::new_v4(),
        seq,
        role,
        content: Some(format!("m{seq}")),
        tool_calls: None,
        tool_call_id: None,
        tool_name: None,
        is_error: false,
        plan_snapshot: None,
        status: ChatMessageStatus::Completed,
        model: None,
        prompt_tokens: None,
        completion_tokens: None,
        created_at: Utc::now(),
    };
    let history = vec![
        make_msg(1, ChatRole::User),
        make_msg(2, ChatRole::Assistant),
        make_msg(3, ChatRole::Tool),
        make_msg(4, ChatRole::Assistant),
        make_msg(5, ChatRole::User),
        make_msg(6, ChatRole::Assistant),
    ];

    let trimmed = trim_history_safely(&history, 4);
    assert_eq!(trimmed.first().unwrap().seq, 5);
    assert_eq!(trimmed.first().unwrap().role, ChatRole::User);
}

#[test]
fn sse_parser_accumulates_fragments_usage_and_gemini_thought_signature() {
    let (delta_tx, mut delta_rx) = mpsc::unbounded_channel();
    let mut acc = StreamAccumulator::default();
    let mut buf = String::new();

    // Fragmented chunk split mid-JSON across two reads.
    let part1 = concat!(
        "data: {\"choices\":[{\"delta\":{\"content\":\"Checking \"}}]}\n\n",
        "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"call_1\",\"type\":\"function\",",
        "\"function\":{\"name\":\"get_menu\",\"arguments\":\"{\\\"restaurant_id\\\":\"},",
        "\"extra_content\":{\"google\":{\"thought_signature\":\"sig_abc123\"}}}]}}]}\n\n"
    );
    let part2 = concat!(
        "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,",
        "\"function\":{\"arguments\":\"\\\"R001\\\"}\"}}]},\"finish_reason\":\"tool_calls\"}]}\n\n",
        "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":120,\"completion_tokens\":34}}\n\n",
        "data: [DONE]\n\n"
    );

    buf.push_str(part1);
    assert!(!process_sse_buffer(&mut buf, &mut acc, &delta_tx).unwrap());
    buf.push_str(part2);
    assert!(process_sse_buffer(&mut buf, &mut acc, &delta_tx).unwrap());

    assert_eq!(delta_rx.try_recv().unwrap(), "Checking ");

    let resp = acc.finish(false, None);
    assert_eq!(resp.content, "Checking ");
    assert_eq!(resp.finish_reason, "tool_calls");
    assert_eq!(resp.usage.prompt_tokens, Some(120));
    assert_eq!(resp.usage.completion_tokens, Some(34));
    assert_eq!(resp.tool_calls.len(), 1);
    assert_eq!(resp.tool_calls[0].function.name, "get_menu");
    assert_eq!(
        resp.tool_calls[0].function.arguments,
        r#"{"restaurant_id":"R001"}"#
    );
    assert_eq!(
        resp.tool_calls[0]
            .extra_content
            .as_ref()
            .and_then(|v| v.pointer("/google/thought_signature"))
            .and_then(Value::as_str),
        Some("sig_abc123")
    );
}

#[tokio::test]
async fn agent_loop_emits_plan_persists_extra_content_generates_title_and_blocks_same_turn_place_order()
 {
    let user = sample_user();
    let other_user = sample_user();
    let repo = Arc::new(MemoryChatRepo::default());
    let seen_requests = Arc::new(Mutex::new(Vec::new()));
    let executed_tools = Arc::new(Mutex::new(Vec::new()));

    let llm = Arc::new(FakeLlm {
        seen_requests: seen_requests.clone(),
        title: "\"Veg Dinner Plan\"".to_string(),
        responses: Mutex::new(vec![
            LlmChatResponse {
                content: String::new(),
                tool_calls: vec![ToolCall {
                    id: "tc_plan".to_string(),
                    kind: "function".to_string(),
                    function: ToolCallFunction {
                        name: UPDATE_PLAN_TOOL_NAME.to_string(),
                        arguments: json!({
                            "goal": "Preview veg order",
                            "steps": [
                                { "id": "s1", "title": "Preview cart", "status": "in_progress" }
                            ]
                        })
                        .to_string(),
                    },
                    extra_content: Some(json!({ "google": { "thought_signature": "sig_plan" } })),
                }],
                finish_reason: "tool_calls".to_string(),
                usage: LlmUsage {
                    prompt_tokens: Some(100),
                    completion_tokens: Some(20),
                },
                cancelled: false,
                model: None,
            },
            LlmChatResponse {
                content: String::new(),
                tool_calls: vec![
                    ToolCall {
                        id: "tc_prev".to_string(),
                        kind: "function".to_string(),
                        function: ToolCallFunction {
                            name: "preview_order".to_string(),
                            arguments: "{}".to_string(),
                        },
                        extra_content: None,
                    },
                    ToolCall {
                        id: "tc_place".to_string(),
                        kind: "function".to_string(),
                        function: ToolCallFunction {
                            name: "place_order".to_string(),
                            arguments: json!({ "confirmation_id": Uuid::new_v4() }).to_string(),
                        },
                        extra_content: None,
                    },
                ],
                finish_reason: "tool_calls".to_string(),
                usage: LlmUsage {
                    prompt_tokens: Some(150),
                    completion_tokens: Some(30),
                },
                cancelled: false,
                model: None,
            },
            LlmChatResponse {
                content: "Here is your preview. Reply yes to place the order.".to_string(),
                tool_calls: Vec::new(),
                finish_reason: "stop".to_string(),
                usage: LlmUsage {
                    prompt_tokens: Some(200),
                    completion_tokens: Some(15),
                },
                cancelled: false,
                model: None,
            },
        ]),
    });

    let tools = Arc::new(FakeToolExecutor {
        calls: executed_tools.clone(),
    });
    let service = ChatService::new(
        repo.clone(),
        llm,
        tools,
        ChatServiceConfig {
            max_tool_iterations: 6,
            max_history_messages: 40,
            max_message_chars: 4000,
            stream_timeout_secs: 60,
        },
    );

    let conv = service.create_conversation(user.id, None).await.unwrap();
    // Cross-user isolation check.
    assert!(
        service
            .get_conversation(other_user.id, conv.id)
            .await
            .is_err()
    );

    let prepared = service
        .prepare_turn(&user, conv.id, "Preview and place my order now")
        .await
        .unwrap();
    let result = service.run_turn_buffered(prepared).await.unwrap();

    assert_eq!(result.status, ChatMessageStatus::Completed);
    assert_eq!(
        result.reply,
        "Here is your preview. Reply yes to place the order."
    );
    assert_eq!(result.title.as_deref(), Some("Veg Dinner Plan"));
    assert_eq!(result.total_tool_calls, 3);
    assert_eq!(result.prompt_tokens, Some(450));
    assert_eq!(result.completion_tokens, Some(65));
    assert!(result.active_plan.is_some());

    // `place_order` was blocked by the two-turn guardrail before reaching ToolExecutor!
    assert_eq!(*executed_tools.lock().unwrap(), vec!["preview_order"]);

    let place_result = result.events.iter().find_map(|ev| match ev {
        ChatSseEvent::ToolResult {
            name,
            is_error,
            result,
            ..
        } if name == "place_order" => Some((*is_error, result)),
        _ => None,
    });
    let (is_err, payload) = place_result.expect("place_order tool_result emitted");
    assert!(is_err);
    assert_eq!(payload["error"]["code"], "USER_CONFIRMATION_REQUIRED");

    // Verify Gemini `thought_signature` was echoed back on the second LLM call.
    let echoed_sig = {
        let requests = seen_requests.lock().unwrap();
        requests[1]
            .messages
            .iter()
            .find_map(|m| m.tool_calls.as_ref())
            .and_then(|tcs| tcs.first())
            .and_then(|tc| tc.extra_content.as_ref())
            .and_then(|v| v.pointer("/google/thought_signature"))
            .and_then(Value::as_str)
            .map(|s| s.to_string())
    };
    assert_eq!(echoed_sig.as_deref(), Some("sig_plan"));

    // Verify persisted state on reload.
    let detail = service.get_conversation(user.id, conv.id).await.unwrap();
    assert_eq!(detail.title, "Veg Dinner Plan");
    assert!(detail.active_plan.is_some());
    assert!(detail.messages.len() >= 6);

    // Rename & delete.
    let renamed = service
        .rename_conversation(user.id, conv.id, "Friday Dinner")
        .await
        .unwrap();
    assert_eq!(renamed.title, "Friday Dinner");
    assert!(!renamed.title_is_auto);

    service.delete_conversation(user.id, conv.id).await.unwrap();
    assert!(service.get_conversation(user.id, conv.id).await.is_err());
}

#[test]
fn sse_parser_splits_gemini_parallel_tool_calls_with_reused_index() {
    let (delta_tx, _delta_rx) = mpsc::unbounded_channel();
    let mut acc = StreamAccumulator::default();
    let mut buf = concat!(
        "data: {\"choices\":[{\"delta\":{\"tool_calls\":[",
        "{\"id\":\"call_a\",\"type\":\"function\",\"function\":{\"name\":\"update_plan\",\"arguments\":\"{\\\"goal\\\":\\\"g\\\",\\\"steps\\\":[]}\"},\"extra_content\":{\"google\":{\"thought_signature\":\"sig_a\"}}}",
        "]}}]}\n\n",
        "data: {\"choices\":[{\"delta\":{\"tool_calls\":[",
        "{\"index\":0,\"id\":\"call_b\",\"type\":\"function\",\"function\":{\"name\":\"get_profile\",\"arguments\":\"{}\"}}",
        "]}}]}\n\n",
        "data: {\"choices\":[{\"delta\":{\"tool_calls\":[",
        "{\"index\":0,\"id\":\"call_c\",\"type\":\"function\",\"function\":{\"name\":\"search_restaurants\",\"arguments\":\"{\\\"city\\\":\\\"Chennai\\\"}\"}}",
        "]},\"finish_reason\":\"tool_calls\"}]}\n\n",
        "data: [DONE]\n\n"
    )
    .to_string();

    assert!(process_sse_buffer(&mut buf, &mut acc, &delta_tx).unwrap());
    let resp = acc.finish(false, None);
    assert_eq!(resp.tool_calls.len(), 3);
    assert_eq!(resp.tool_calls[0].id, "call_a");
    assert_eq!(resp.tool_calls[0].function.name, "update_plan");
    assert_eq!(
        resp.tool_calls[0]
            .extra_content
            .as_ref()
            .and_then(|v| v.pointer("/google/thought_signature"))
            .and_then(Value::as_str),
        Some("sig_a")
    );
    assert_eq!(resp.tool_calls[1].id, "call_b");
    assert_eq!(resp.tool_calls[1].function.name, "get_profile");
    assert_eq!(resp.tool_calls[2].id, "call_c");
    assert_eq!(resp.tool_calls[2].function.name, "search_restaurants");
    assert_eq!(
        resp.tool_calls[2].function.arguments,
        r#"{"city":"Chennai"}"#
    );
}

#[test]
fn llm_http_error_classification_covers_model_rate_limit_auth_and_context() {
    use reqwest::StatusCode;

    // Gemini array format 404 deprecated/missing model.
    let gemini_404 = r#"[{"error":{"code":404,"message":"This model models/gemini-2.5-flash is no longer available to new users."}}]"#;
    let err = classify_http_error(StatusCode::NOT_FOUND, gemini_404, None, "gemini-2.5-flash");
    assert_eq!(err.code(), "LLM_MODEL_NOT_FOUND");
    assert!(!err.is_retryable());
    assert!(err.to_string().contains("gemini-2.5-flash"));

    // Rate limit with Retry-After header.
    let err = classify_http_error(
        StatusCode::TOO_MANY_REQUESTS,
        r#"{"error":{"message":"Rate limit exceeded"}}"#,
        Some(12),
        "gemini-3.5-flash-lite",
    );
    assert_eq!(err.code(), "LLM_RATE_LIMITED");
    assert!(err.is_retryable());
    assert_eq!(err.retry_after_secs(), Some(12));
    assert!(err.to_string().contains("12s"));

    // Quota exhaustion.
    let err = classify_http_error(
        StatusCode::TOO_MANY_REQUESTS,
        r#"[{"error":{"message":"You exceeded your current quota."}}]"#,
        None,
        "gemini-3.5-flash-lite",
    );
    assert_eq!(err.code(), "LLM_RATE_LIMITED");
    assert!(err.to_string().to_lowercase().contains("quota"));

    // Auth error hides raw body and is not retryable.
    let err = classify_http_error(
        StatusCode::UNAUTHORIZED,
        r#"{"error":{"message":"bad key sk-secret"}}"#,
        None,
        "m",
    );
    assert_eq!(err.code(), "LLM_AUTH_ERROR");
    assert!(!err.is_retryable());
    assert!(!err.to_string().contains("sk-secret"));

    // Context too large vs unsupported model on 400.
    let err = classify_http_error(
        StatusCode::BAD_REQUEST,
        r#"{"error":{"message":"Input token count exceeds maximum context length"}}"#,
        None,
        "m",
    );
    assert_eq!(err.code(), "LLM_CONTEXT_TOO_LARGE");

    let err = classify_http_error(
        StatusCode::BAD_REQUEST,
        r#"{"error":{"message":"Model foo is deprecated"}}"#,
        None,
        "foo",
    );
    assert_eq!(err.code(), "LLM_MODEL_UNSUPPORTED");

    // xAI returns HTTP 400 with string error field for invalid API keys.
    let xai_bad_key = r#"{"code":"invalid-argument","error":"Incorrect API key provided. You can obtain an API key from https://console.x.ai."}"#;
    let err = classify_http_error(StatusCode::BAD_REQUEST, xai_bad_key, None, "grok-3-mini");
    assert_eq!(err.code(), "LLM_AUTH_ERROR");

    // 503 overloaded and 504 timeout are retryable.
    assert!(classify_http_error(StatusCode::SERVICE_UNAVAILABLE, "", None, "m").is_retryable());
    assert_eq!(
        classify_http_error(StatusCode::GATEWAY_TIMEOUT, "", None, "m").code(),
        "LLM_TIMEOUT"
    );

    assert_eq!(parse_retry_after(Some("15")), Some(15));
    assert_eq!(parse_retry_after(Some("99999")), Some(3600));
    assert_eq!(parse_retry_after(Some("invalid")), None);
}

#[test]
fn sse_parser_reports_mid_stream_error_chunk() {
    let (delta_tx, _delta_rx) = mpsc::unbounded_channel();
    let mut acc = StreamAccumulator::default();
    let mut buf =
        "data: {\"error\":{\"code\":429,\"message\":\"Resource exhausted quota\"}}\n\n".to_string();
    let err = process_sse_buffer(&mut buf, &mut acc, &delta_tx).unwrap_err();
    assert_eq!(err.code(), "LLM_RATE_LIMITED");
    assert!(err.is_retryable());
}

struct FailingThenOkLlm {
    fail_first: Mutex<bool>,
    empty_mode: bool,
    seen_messages: Arc<Mutex<Vec<Vec<String>>>>,
}

#[async_trait]
impl LlmClient for FailingThenOkLlm {
    fn is_configured(&self) -> bool {
        true
    }

    fn model_name(&self) -> &str {
        "fake-flaky"
    }

    async fn stream_chat(
        &self,
        request: LlmChatRequest,
        delta_tx: mpsc::UnboundedSender<String>,
        _cancel_rx: watch::Receiver<bool>,
    ) -> Result<LlmChatResponse, DomainError> {
        self.seen_messages.lock().unwrap().push(
            request
                .messages
                .iter()
                .filter_map(|m| m.content.clone())
                .collect(),
        );
        let mut fail = self.fail_first.lock().unwrap();
        if *fail {
            *fail = false;
            return Err(DomainError::rate_limited(
                "LLM_RATE_LIMITED",
                "Too many requests to Genie. Please try again in 5s.",
                Some(5),
            ));
        }
        if self.empty_mode {
            return Ok(LlmChatResponse {
                content: "   ".to_string(),
                tool_calls: Vec::new(),
                finish_reason: "stop".to_string(),
                usage: LlmUsage::default(),
                cancelled: false,
                model: None,
            });
        }
        let _ = delta_tx.send("Recovered!".to_string());
        Ok(LlmChatResponse {
            content: "Recovered!".to_string(),
            tool_calls: Vec::new(),
            finish_reason: "stop".to_string(),
            usage: LlmUsage::default(),
            cancelled: false,
            model: None,
        })
    }

    async fn generate_title(
        &self,
        _user_message: &str,
        _assistant_reply: &str,
    ) -> Result<String, DomainError> {
        Ok("Retry Chat".to_string())
    }
}

#[tokio::test]
async fn agent_loop_persists_chat_errors_and_skips_them_on_retry() {
    let user = sample_user();
    let repo = Arc::new(MemoryChatRepo::default());
    let seen = Arc::new(Mutex::new(Vec::new()));
    let llm = Arc::new(FailingThenOkLlm {
        fail_first: Mutex::new(true),
        empty_mode: false,
        seen_messages: seen.clone(),
    });
    let tools = Arc::new(FakeToolExecutor {
        calls: Arc::new(Mutex::new(Vec::new())),
    });
    let service = ChatService::new(
        repo,
        llm,
        tools,
        ChatServiceConfig {
            max_tool_iterations: 4,
            max_history_messages: 40,
            max_message_chars: 4000,
            stream_timeout_secs: 60,
        },
    );

    let conv = service.create_conversation(user.id, None).await.unwrap();
    let first = service
        .prepare_turn(&user, conv.id, "Find dosa")
        .await
        .unwrap();
    let first_res = service.run_turn_buffered(first).await.unwrap();
    assert_eq!(first_res.status, ChatMessageStatus::Error);

    let error_ev = first_res.events.iter().find_map(|ev| match ev {
        ChatSseEvent::Error {
            code,
            retryable,
            retry_after_secs,
            ..
        } => Some((code.as_str(), *retryable, *retry_after_secs)),
        _ => None,
    });
    assert_eq!(error_ev, Some(("LLM_RATE_LIMITED", true, Some(5))));

    // Persisted error row survives reload.
    let detail = service.get_conversation(user.id, conv.id).await.unwrap();
    assert!(
        detail
            .messages
            .iter()
            .any(|m| m.role == ChatRole::Assistant && m.status == ChatMessageStatus::Error)
    );

    // Next turn succeeds and does NOT replay the persisted error message back to the LLM.
    let second = service
        .prepare_turn(&user, conv.id, "Try again")
        .await
        .unwrap();
    let second_res = service.run_turn_buffered(second).await.unwrap();
    assert_eq!(second_res.status, ChatMessageStatus::Completed);
    assert_eq!(second_res.reply, "Recovered!");

    let replayed = &seen.lock().unwrap()[1];
    assert!(replayed.iter().all(|c| !c.contains("Too many requests")));
}

#[tokio::test]
async fn agent_loop_emits_error_on_empty_llm_reply() {
    let user = sample_user();
    let repo = Arc::new(MemoryChatRepo::default());
    let llm = Arc::new(FailingThenOkLlm {
        fail_first: Mutex::new(false),
        empty_mode: true,
        seen_messages: Arc::new(Mutex::new(Vec::new())),
    });
    let tools = Arc::new(FakeToolExecutor {
        calls: Arc::new(Mutex::new(Vec::new())),
    });
    let service = ChatService::new(
        repo,
        llm,
        tools,
        ChatServiceConfig {
            max_tool_iterations: 4,
            max_history_messages: 40,
            max_message_chars: 4000,
            stream_timeout_secs: 60,
        },
    );

    let conv = service.create_conversation(user.id, None).await.unwrap();
    let prepared = service.prepare_turn(&user, conv.id, "Hello").await.unwrap();
    let res = service.run_turn_buffered(prepared).await.unwrap();
    assert_eq!(res.status, ChatMessageStatus::Error);
    assert!(res.events.iter().any(|ev| matches!(
        ev,
        ChatSseEvent::Error { code, retryable: true, .. } if code == "LLM_EMPTY_RESPONSE"
    )));
}

#[test]
fn meal_slot_and_order_event_bus_work() {
    use twiggy_backend::domain::order::{OrderPushEvent, OrderStatus};
    use twiggy_backend::infrastructure::context::meal_slot_for_hour;
    use twiggy_backend::infrastructure::order_bus::OrderEventBus;

    assert_eq!(meal_slot_for_hour(8).0, "breakfast");
    assert_eq!(meal_slot_for_hour(13).0, "lunch");
    assert_eq!(meal_slot_for_hour(17).0, "evening snack");
    assert_eq!(meal_slot_for_hour(20).0, "dinner");
    assert_eq!(meal_slot_for_hour(1).0, "late night");

    let bus = OrderEventBus::new();
    let mut rx = bus.subscribe();
    let uid = Uuid::new_v4();
    let oid = Uuid::new_v4();
    bus.publish(OrderPushEvent {
        user_id: uid,
        order_id: oid,
        restaurant_name: "Test Kitchen".to_string(),
        from_status: Some(OrderStatus::Placed),
        to_status: OrderStatus::Accepted,
        note: None,
        updated_at: Utc::now(),
    });
    let ev = rx.try_recv().unwrap();
    assert_eq!(ev.user_id, uid);
    assert_eq!(ev.order_id, oid);
    assert_eq!(ev.to_status, OrderStatus::Accepted);
}

#[test]
fn encode_message_keeps_extra_content_only_for_gemini() {
    use twiggy_backend::application::ports::LlmMessage;

    assert!(should_include_extra_content(
        "https://generativelanguage.googleapis.com/v1beta/openai"
    ));
    assert!(!should_include_extra_content("https://api.x.ai/v1"));
    assert!(!should_include_extra_content(
        "https://openrouter.ai/api/v1"
    ));

    let msg = LlmMessage {
        role: "assistant".to_string(),
        content: None,
        tool_calls: Some(vec![ToolCall {
            id: "tc1".to_string(),
            kind: "function".to_string(),
            function: ToolCallFunction {
                name: "search_restaurants".to_string(),
                arguments: "{}".to_string(),
            },
            extra_content: Some(json!({ "google": { "thought_signature": "sig_1" } })),
        }]),
        tool_call_id: None,
        name: None,
    };

    let for_gemini = encode_message(&msg, true);
    assert!(for_gemini["tool_calls"][0].get("extra_content").is_some());

    let for_other = encode_message(&msg, false);
    assert!(for_other["tool_calls"][0].get("extra_content").is_none());
}

#[tokio::test]
async fn llm_client_fails_over_and_cools_down_bad_providers() {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use axum::extract::State;
    use axum::http::StatusCode;
    use axum::response::{IntoResponse, Response};
    use axum::routing::post;
    use axum::{Json, Router};

    #[derive(Clone, Default)]
    struct MockCounts {
        p1: Arc<AtomicUsize>,
        p2: Arc<AtomicUsize>,
        p3: Arc<AtomicUsize>,
    }

    async fn p1_bad_key(State(c): State<MockCounts>) -> Response {
        c.p1.fetch_add(1, Ordering::SeqCst);
        (
            StatusCode::BAD_REQUEST,
            Json(json!({ "code": "invalid-argument", "error": "Incorrect API key provided" })),
        )
            .into_response()
    }

    async fn p2_rate_limited(State(c): State<MockCounts>) -> Response {
        c.p2.fetch_add(1, Ordering::SeqCst);
        (
            StatusCode::TOO_MANY_REQUESTS,
            [("retry-after", "60")],
            Json(json!({ "error": { "message": "Rate limit exceeded" } })),
        )
            .into_response()
    }

    async fn p3_ok_sse(State(c): State<MockCounts>) -> Response {
        c.p3.fetch_add(1, Ordering::SeqCst);
        let body = concat!(
            "data: {\"choices\":[{\"delta\":{\"content\":\"Fallback ok\"},\"finish_reason\":\"stop\"}]}\n\n",
            "data: [DONE]\n\n"
        );
        (
            StatusCode::OK,
            [("content-type", "text/event-stream")],
            body,
        )
            .into_response()
    }

    let counts = MockCounts::default();
    let app = Router::new()
        .route("/p1/chat/completions", post(p1_bad_key))
        .route("/p2/chat/completions", post(p2_rate_limited))
        .route("/p3/chat/completions", post(p3_ok_sse))
        .with_state(counts.clone());

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let server = tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    let base = format!("http://{addr}");
    let client = OpenAiCompatClient::new(LlmConfig {
        providers: vec![
            LlmProviderConfig {
                name: "1:custom".to_string(),
                api_key: "secret-k1".to_string(),
                base_url: format!("{base}/p1"),
                model: "m1".to_string(),
                title_model: "m1".to_string(),
            },
            LlmProviderConfig {
                name: "2:custom".to_string(),
                api_key: "secret-k2".to_string(),
                base_url: format!("{base}/p2"),
                model: "m2".to_string(),
                title_model: "m2".to_string(),
            },
            LlmProviderConfig {
                name: "3:openrouter".to_string(),
                api_key: "secret-k3".to_string(),
                base_url: format!("{base}/p3"),
                model: "openrouter/free".to_string(),
                title_model: "openrouter/free".to_string(),
            },
        ],
        timeout_secs: 15,
        stream_timeout_secs: 30,
        max_tool_iterations: 4,
        max_history_messages: 40,
        max_message_chars: 4000,
    })
    .unwrap();

    let (tx1, mut rx1) = mpsc::unbounded_channel();
    let (_cancel_tx, cancel_rx) = watch::channel(false);
    let resp1 = client
        .stream_chat(
            LlmChatRequest {
                messages: Vec::new(),
                tools: Vec::new(),
            },
            tx1,
            cancel_rx.clone(),
        )
        .await
        .unwrap();
    assert_eq!(resp1.content, "Fallback ok");
    assert_eq!(resp1.model.as_deref(), Some("openrouter/free"));
    assert_eq!(rx1.try_recv().unwrap(), "Fallback ok");
    assert_eq!(counts.p1.load(Ordering::SeqCst), 1);
    assert_eq!(counts.p2.load(Ordering::SeqCst), 1);
    assert_eq!(counts.p3.load(Ordering::SeqCst), 1);

    // Second call skips cooled-down p1 & p2 and goes straight to p3.
    let (tx2, _rx2) = mpsc::unbounded_channel();
    let resp2 = client
        .stream_chat(
            LlmChatRequest {
                messages: Vec::new(),
                tools: Vec::new(),
            },
            tx2,
            cancel_rx,
        )
        .await
        .unwrap();
    assert_eq!(resp2.model.as_deref(), Some("openrouter/free"));
    assert_eq!(counts.p1.load(Ordering::SeqCst), 1);
    assert_eq!(counts.p2.load(Ordering::SeqCst), 1);
    assert_eq!(counts.p3.load(Ordering::SeqCst), 2);

    server.abort();
}
