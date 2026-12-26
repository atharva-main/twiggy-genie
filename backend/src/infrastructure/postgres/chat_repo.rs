//! PostgreSQL implementation of `ChatRepository`.

use std::sync::Arc;
use std::time::Instant;

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use serde_json::Value;
use sqlx::{FromRow, PgPool};
use uuid::Uuid;

use crate::application::ports::{ChatRepository, NewChatMessageParams};
use crate::domain::chat::{
    AgentPlan, ChatMessage, ChatMessageStatus, ChatRole, ConversationDetail, ConversationSummary,
    ToolCall,
};
use crate::domain::errors::DomainError;
use crate::infrastructure::metrics::Metrics;
use crate::infrastructure::postgres::map_db_error;

#[derive(Clone)]
pub struct PgChatRepository {
    pool: PgPool,
    metrics: Arc<Metrics>,
}

impl PgChatRepository {
    pub fn new(pool: PgPool, metrics: Arc<Metrics>) -> Self {
        Self { pool, metrics }
    }
}

#[derive(FromRow)]
struct ConversationSummaryRow {
    id: Uuid,
    title: String,
    title_is_auto: bool,
    active_plan: Option<Value>,
    message_count: i64,
    last_message_preview: Option<String>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

#[derive(FromRow)]
struct ConversationRow {
    id: Uuid,
    title: String,
    title_is_auto: bool,
    active_plan: Option<Value>,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

#[derive(FromRow)]
struct ChatMessageRow {
    id: Uuid,
    seq: i64,
    role: String,
    content: Option<String>,
    tool_calls: Option<Value>,
    tool_call_id: Option<String>,
    tool_name: Option<String>,
    is_error: bool,
    plan_snapshot: Option<Value>,
    status: String,
    model: Option<String>,
    prompt_tokens: Option<i32>,
    completion_tokens: Option<i32>,
    created_at: DateTime<Utc>,
}

#[async_trait]
impl ChatRepository for PgChatRepository {
    async fn create_conversation(
        &self,
        user_id: Uuid,
        title: &str,
        title_is_auto: bool,
    ) -> Result<ConversationSummary, DomainError> {
        let start = Instant::now();
        let id = Uuid::new_v4();
        let row: ConversationRow = sqlx::query_as(
            r#"
            INSERT INTO conversations (id, user_id, title, title_is_auto)
            VALUES ($1, $2, $3, $4)
            RETURNING id, title, title_is_auto, active_plan, created_at, updated_at
            "#,
        )
        .bind(id)
        .bind(user_id)
        .bind(title)
        .bind(title_is_auto)
        .fetch_one(&self.pool)
        .await
        .map_err(|e| map_db_error(e, "create conversation"))?;

        self.metrics
            .observe_db("chat_create_conversation", start.elapsed());

        Ok(ConversationSummary {
            id: row.id,
            title: row.title,
            title_is_auto: row.title_is_auto,
            active_plan: parse_opt_json(row.active_plan),
            message_count: 0,
            last_message_preview: None,
            created_at: row.created_at,
            updated_at: row.updated_at,
        })
    }

    async fn list_conversations(
        &self,
        user_id: Uuid,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<ConversationSummary>, DomainError> {
        let start = Instant::now();
        let rows: Vec<ConversationSummaryRow> = sqlx::query_as(
            r#"
            SELECT
                c.id,
                c.title,
                c.title_is_auto,
                c.active_plan,
                COUNT(m.id) FILTER (WHERE m.role IN ('user', 'assistant') AND m.content IS NOT NULL AND m.status <> 'error') AS message_count,
                (
                    SELECT LEFT(lm.content, 120)
                    FROM chat_messages lm
                    WHERE lm.conversation_id = c.id
                      AND lm.role IN ('user', 'assistant')
                      AND lm.status <> 'error'
                      AND lm.content IS NOT NULL
                      AND BTRIM(lm.content) <> ''
                    ORDER BY lm.seq DESC
                    LIMIT 1
                ) AS last_message_preview,
                c.created_at,
                c.updated_at
            FROM conversations c
            LEFT JOIN chat_messages m ON m.conversation_id = c.id
            WHERE c.user_id = $1
            GROUP BY c.id
            ORDER BY c.updated_at DESC, c.id DESC
            LIMIT $2 OFFSET $3
            "#,
        )
        .bind(user_id)
        .bind(limit)
        .bind(offset)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| map_db_error(e, "list conversations"))?;

        self.metrics
            .observe_db("chat_list_conversations", start.elapsed());

        Ok(rows
            .into_iter()
            .map(|r| ConversationSummary {
                id: r.id,
                title: r.title,
                title_is_auto: r.title_is_auto,
                active_plan: parse_opt_json(r.active_plan),
                message_count: r.message_count,
                last_message_preview: r.last_message_preview,
                created_at: r.created_at,
                updated_at: r.updated_at,
            })
            .collect())
    }

    async fn get_conversation(
        &self,
        user_id: Uuid,
        conversation_id: Uuid,
    ) -> Result<ConversationDetail, DomainError> {
        let start = Instant::now();
        let row: Option<ConversationRow> = sqlx::query_as(
            r#"
            SELECT id, title, title_is_auto, active_plan, created_at, updated_at
            FROM conversations
            WHERE id = $1 AND user_id = $2
            "#,
        )
        .bind(conversation_id)
        .bind(user_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| map_db_error(e, "get conversation"))?;

        let Some(conv) = row else {
            return Err(DomainError::not_found(
                "NOT_FOUND",
                "Conversation not found.",
            ));
        };

        let message_rows: Vec<ChatMessageRow> = sqlx::query_as(
            r#"
            SELECT
                id, seq, role, content, tool_calls, tool_call_id, tool_name,
                is_error, plan_snapshot, status, model, prompt_tokens, completion_tokens,
                created_at
            FROM chat_messages
            WHERE conversation_id = $1
            ORDER BY seq ASC
            "#,
        )
        .bind(conversation_id)
        .fetch_all(&self.pool)
        .await
        .map_err(|e| map_db_error(e, "list chat messages"))?;

        self.metrics
            .observe_db("chat_get_conversation", start.elapsed());

        let mut messages = Vec::with_capacity(message_rows.len());
        for m in message_rows {
            messages.push(row_to_message(m)?);
        }

        Ok(ConversationDetail {
            id: conv.id,
            title: conv.title,
            title_is_auto: conv.title_is_auto,
            active_plan: parse_opt_json(conv.active_plan),
            created_at: conv.created_at,
            updated_at: conv.updated_at,
            messages,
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
        let start = Instant::now();
        let row: Option<ConversationRow> = if only_if_auto {
            sqlx::query_as(
                r#"
                UPDATE conversations
                SET title = $3, title_is_auto = $4, updated_at = NOW()
                WHERE id = $1 AND user_id = $2 AND title_is_auto = TRUE
                RETURNING id, title, title_is_auto, active_plan, created_at, updated_at
                "#,
            )
            .bind(conversation_id)
            .bind(user_id)
            .bind(title)
            .bind(title_is_auto)
            .fetch_optional(&self.pool)
            .await
            .map_err(|e| map_db_error(e, "auto-update conversation title"))?
        } else {
            sqlx::query_as(
                r#"
                UPDATE conversations
                SET title = $3, title_is_auto = $4, updated_at = NOW()
                WHERE id = $1 AND user_id = $2
                RETURNING id, title, title_is_auto, active_plan, created_at, updated_at
                "#,
            )
            .bind(conversation_id)
            .bind(user_id)
            .bind(title)
            .bind(title_is_auto)
            .fetch_optional(&self.pool)
            .await
            .map_err(|e| map_db_error(e, "update conversation title"))?
        };

        self.metrics
            .observe_db("chat_update_title", start.elapsed());

        Ok(row.map(|r| ConversationSummary {
            id: r.id,
            title: r.title,
            title_is_auto: r.title_is_auto,
            active_plan: parse_opt_json(r.active_plan),
            message_count: 0,
            last_message_preview: None,
            created_at: r.created_at,
            updated_at: r.updated_at,
        }))
    }

    async fn update_conversation_plan(
        &self,
        user_id: Uuid,
        conversation_id: Uuid,
        plan: &AgentPlan,
    ) -> Result<(), DomainError> {
        let start = Instant::now();
        let plan_json = serde_json::to_value(plan)
            .map_err(|e| DomainError::internal(format!("Failed to serialize agent plan: {e}")))?;

        sqlx::query(
            r#"
            UPDATE conversations
            SET active_plan = $3, updated_at = NOW()
            WHERE id = $1 AND user_id = $2
            "#,
        )
        .bind(conversation_id)
        .bind(user_id)
        .bind(plan_json)
        .execute(&self.pool)
        .await
        .map_err(|e| map_db_error(e, "update conversation plan"))?;

        self.metrics.observe_db("chat_update_plan", start.elapsed());
        Ok(())
    }

    async fn delete_conversation(
        &self,
        user_id: Uuid,
        conversation_id: Uuid,
    ) -> Result<bool, DomainError> {
        let start = Instant::now();
        let result = sqlx::query(
            r#"
            DELETE FROM conversations
            WHERE id = $1 AND user_id = $2
            "#,
        )
        .bind(conversation_id)
        .bind(user_id)
        .execute(&self.pool)
        .await
        .map_err(|e| map_db_error(e, "delete conversation"))?;

        self.metrics
            .observe_db("chat_delete_conversation", start.elapsed());
        Ok(result.rows_affected() > 0)
    }

    async fn append_message(
        &self,
        params: NewChatMessageParams,
    ) -> Result<ChatMessage, DomainError> {
        let start = Instant::now();
        let tool_calls_json: Option<Value> = match params.tool_calls {
            Some(calls) => Some(serde_json::to_value(calls).map_err(|e| {
                DomainError::internal(format!("Failed to serialize tool calls: {e}"))
            })?),
            None => None,
        };
        let plan_json: Option<Value> = match params.plan_snapshot {
            Some(plan) => Some(serde_json::to_value(plan).map_err(|e| {
                DomainError::internal(format!("Failed to serialize plan snapshot: {e}"))
            })?),
            None => None,
        };

        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| map_db_error(e, "begin chat message tx"))?;

        let row: ChatMessageRow = sqlx::query_as(
            r#"
            INSERT INTO chat_messages (
                id, conversation_id, role, content, tool_calls, tool_call_id, tool_name,
                is_error, plan_snapshot, status, model, prompt_tokens, completion_tokens
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
            RETURNING
                id, seq, role, content, tool_calls, tool_call_id, tool_name,
                is_error, plan_snapshot, status, model, prompt_tokens, completion_tokens,
                created_at
            "#,
        )
        .bind(params.id)
        .bind(params.conversation_id)
        .bind(params.role.as_str())
        .bind(params.content)
        .bind(tool_calls_json)
        .bind(params.tool_call_id)
        .bind(params.tool_name)
        .bind(params.is_error)
        .bind(plan_json)
        .bind(params.status.as_str())
        .bind(params.model)
        .bind(params.prompt_tokens)
        .bind(params.completion_tokens)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| match &e {
            sqlx::Error::Database(db_err) if db_err.code().as_deref() == Some("23503") => {
                DomainError::not_found("NOT_FOUND", "Conversation no longer exists.")
            }
            _ => map_db_error(e, "append chat message"),
        })?;

        sqlx::query("UPDATE conversations SET updated_at = NOW() WHERE id = $1")
            .bind(params.conversation_id)
            .execute(&mut *tx)
            .await
            .map_err(|e| map_db_error(e, "touch conversation updated_at"))?;

        tx.commit()
            .await
            .map_err(|e| map_db_error(e, "commit chat message tx"))?;

        self.metrics
            .observe_db("chat_append_message", start.elapsed());

        row_to_message(row)
    }
}

fn row_to_message(row: ChatMessageRow) -> Result<ChatMessage, DomainError> {
    let tool_calls: Option<Vec<ToolCall>> = parse_opt_json(row.tool_calls);
    let plan_snapshot: Option<AgentPlan> = parse_opt_json(row.plan_snapshot);

    Ok(ChatMessage {
        id: row.id,
        seq: row.seq,
        role: ChatRole::parse(&row.role)?,
        content: row.content,
        tool_calls,
        tool_call_id: row.tool_call_id,
        tool_name: row.tool_name,
        is_error: row.is_error,
        plan_snapshot,
        status: ChatMessageStatus::parse(&row.status)?,
        model: row.model,
        prompt_tokens: row.prompt_tokens,
        completion_tokens: row.completion_tokens,
        created_at: row.created_at,
    })
}

fn parse_opt_json<T: serde::de::DeserializeOwned>(raw: Option<Value>) -> Option<T> {
    raw.and_then(|v| serde_json::from_value(v).ok())
}
