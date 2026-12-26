-- Twiggy Genie: Chat Conversations & Messages (Genie Agent)
-- Safe to re-run (uses IF NOT EXISTS).
-- Depends on: 003_create_users_and_auth.sql.

-- Each conversation belongs to exactly one user (UUID v4 ID, unguessable).
-- Deleting a conversation hard-deletes all its messages via ON DELETE CASCADE.
CREATE TABLE IF NOT EXISTS conversations (
    id             UUID PRIMARY KEY,
    user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title          TEXT NOT NULL DEFAULT 'New chat'
                       CHECK (CHAR_LENGTH(BTRIM(title)) BETWEEN 1 AND 120),
    title_is_auto  BOOLEAN NOT NULL DEFAULT TRUE,
    -- Latest structured agent plan ({ "goal": "...", "steps": [...] }) for UI reload.
    active_plan    JSONB,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Append-only ordered transcript storing user prompts, assistant replies/tool_calls
-- (including provider extra_content such as Gemini thought_signature), and tool results.
CREATE TABLE IF NOT EXISTS chat_messages (
    id                 UUID PRIMARY KEY,
    conversation_id    UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
    seq                BIGSERIAL NOT NULL,
    role               TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
    content            TEXT,
    tool_calls         JSONB,
    tool_call_id       TEXT,
    tool_name          TEXT,
    is_error           BOOLEAN NOT NULL DEFAULT FALSE,
    plan_snapshot      JSONB,
    status             TEXT NOT NULL DEFAULT 'completed'
                           CHECK (status IN ('completed', 'cancelled', 'error')),
    model              TEXT,
    prompt_tokens      INTEGER CHECK (prompt_tokens IS NULL OR prompt_tokens >= 0),
    completion_tokens  INTEGER CHECK (completion_tokens IS NULL OR completion_tokens >= 0),
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_conversations_user_updated
    ON conversations (user_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_chat_messages_conversation_seq
    ON chat_messages (conversation_id, seq ASC);
