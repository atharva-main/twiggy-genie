//! Runtime configuration loaded from environment variables.

use std::env;
use std::fmt;
use std::net::SocketAddr;

use thiserror::Error;

use crate::domain::order::PricingConfig;

#[derive(Debug, Error)]
pub enum ConfigError {
    #[error("Missing required environment variable: {0}")]
    Missing(&'static str),
    #[error("Invalid value for {name}: {reason}")]
    Invalid { name: &'static str, reason: String },
}

/// Configuration for the OpenAI-compatible LLM chat client.
#[derive(Clone)]
pub struct LlmConfig {
    pub api_key: Option<String>,
    pub base_url: String,
    pub model: String,
    pub title_model: String,
    pub timeout_secs: u64,
    pub stream_timeout_secs: u64,
    pub max_tool_iterations: usize,
    pub max_history_messages: usize,
    pub max_message_chars: usize,
}

impl fmt::Debug for LlmConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("LlmConfig")
            .field("api_key", &self.api_key.as_ref().map(|_| "<redacted>"))
            .field("base_url", &self.base_url)
            .field("model", &self.model)
            .field("title_model", &self.title_model)
            .field("timeout_secs", &self.timeout_secs)
            .field("stream_timeout_secs", &self.stream_timeout_secs)
            .field("max_tool_iterations", &self.max_tool_iterations)
            .field("max_history_messages", &self.max_history_messages)
            .field("max_message_chars", &self.max_message_chars)
            .finish()
    }
}

#[derive(Debug, Clone)]
pub struct AppConfig {
    pub database_url: String,
    pub bind_addr: SocketAddr,
    pub db_max_connections: u32,
    pub db_min_connections: u32,
    pub db_acquire_timeout_ms: u64,
    pub db_idle_timeout_secs: u64,
    pub db_max_lifetime_secs: u64,
    pub db_statement_timeout_ms: u64,
    pub request_timeout_ms: u64,
    pub max_body_bytes: usize,
    pub max_concurrent_requests: usize,
    pub token_ttl_hours: i64,
    pub confirmation_ttl_secs: u64,
    pub eval_token_enabled: bool,
    pub simulator_enabled: bool,
    pub simulator_poll_ms: u64,
    pub simulator_step_ms: u64,
    pub pricing: PricingConfig,
    pub llm: LlmConfig,
    pub cors_origins: Vec<String>,
    pub log_json: bool,
}

impl AppConfig {
    pub fn from_env() -> Result<Self, ConfigError> {
        let database_url =
            env::var("DATABASE_URL").map_err(|_| ConfigError::Missing("DATABASE_URL"))?;
        if database_url.trim().is_empty() {
            return Err(ConfigError::Invalid {
                name: "DATABASE_URL",
                reason: "must not be empty".to_string(),
            });
        }

        let bind_raw = env_or("BIND_ADDR", "127.0.0.1:8080");
        let bind_addr: SocketAddr = bind_raw.parse().map_err(|e| ConfigError::Invalid {
            name: "BIND_ADDR",
            reason: format!("invalid socket address '{bind_raw}': {e}"),
        })?;

        let db_max_connections = parse_env("DB_MAX_CONNECTIONS", 20u32)?;
        let db_min_connections = parse_env("DB_MIN_CONNECTIONS", 2u32)?.min(db_max_connections);
        if db_max_connections == 0 {
            return Err(ConfigError::Invalid {
                name: "DB_MAX_CONNECTIONS",
                reason: "must be >= 1".to_string(),
            });
        }

        let cors_raw = env_or(
            "CORS_ORIGINS",
            "http://localhost:3000,http://127.0.0.1:3000",
        );
        let cors_origins: Vec<String> = cors_raw
            .split(',')
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();

        let log_json = env_or("LOG_FORMAT", "pretty").eq_ignore_ascii_case("json");

        let llm_api_key = env_non_empty("LLM_API_KEY").or_else(|| env_non_empty("LLM_API_KEY_1"));
        let llm_base_url = env_or(
            "LLM_BASE_URL",
            "https://generativelanguage.googleapis.com/v1beta/openai",
        )
        .trim()
        .trim_end_matches('/')
        .to_string();
        let llm_model = env_or("LLM_MODEL", "gemini-3.5-flash-lite")
            .trim()
            .to_string();
        let llm_title_model = env_non_empty("LLM_TITLE_MODEL").unwrap_or_else(|| llm_model.clone());
        let llm_timeout_secs = parse_env("LLM_TIMEOUT_SECS", 60u64)?.max(5);
        let chat_stream_timeout_secs = parse_env("CHAT_STREAM_TIMEOUT_SECS", 180u64)?.max(15);
        let chat_max_tool_iterations = parse_env("CHAT_MAX_TOOL_ITERATIONS", 10usize)?.clamp(1, 25);
        let chat_max_history_messages =
            parse_env("CHAT_MAX_HISTORY_MESSAGES", 40usize)?.clamp(4, 200);
        let chat_max_message_chars =
            parse_env("CHAT_MAX_MESSAGE_CHARS", 4_000usize)?.clamp(100, 16_000);

        Ok(Self {
            database_url,
            bind_addr,
            db_max_connections,
            db_min_connections,
            db_acquire_timeout_ms: parse_env("DB_ACQUIRE_TIMEOUT_MS", 5_000u64)?,
            db_idle_timeout_secs: parse_env("DB_IDLE_TIMEOUT_SECS", 300u64)?,
            db_max_lifetime_secs: parse_env("DB_MAX_LIFETIME_SECS", 1_800u64)?,
            db_statement_timeout_ms: parse_env("DB_STATEMENT_TIMEOUT_MS", 5_000u64)?,
            request_timeout_ms: parse_env("REQUEST_TIMEOUT_MS", 15_000u64)?,
            max_body_bytes: parse_env("MAX_BODY_BYTES", 1024 * 1024usize)?,
            max_concurrent_requests: parse_env("MAX_CONCURRENT_REQUESTS", 256usize)?,
            token_ttl_hours: parse_env("TOKEN_TTL_HOURS", 24i64)?,
            confirmation_ttl_secs: parse_env("CONFIRMATION_TTL_SECS", 300u64)?,
            eval_token_enabled: parse_bool("ENABLE_EVAL_TOKEN", true)?,
            simulator_enabled: parse_bool("SIMULATOR_ENABLED", true)?,
            simulator_poll_ms: parse_env("SIMULATOR_POLL_MS", 1_000u64)?,
            simulator_step_ms: parse_env("SIMULATOR_STEP_MS", 15_000u64)?,
            pricing: PricingConfig {
                delivery_fee_inr: parse_env("DELIVERY_FEE_INR", 30i32)?,
                free_delivery_min_inr: parse_env("FREE_DELIVERY_MIN_INR", 500i32)?,
                tax_rate_bps: parse_env("TAX_RATE_BPS", 0i32)?,
            },
            llm: LlmConfig {
                api_key: llm_api_key,
                base_url: llm_base_url,
                model: llm_model,
                title_model: llm_title_model,
                timeout_secs: llm_timeout_secs,
                stream_timeout_secs: chat_stream_timeout_secs,
                max_tool_iterations: chat_max_tool_iterations,
                max_history_messages: chat_max_history_messages,
                max_message_chars: chat_max_message_chars,
            },
            cors_origins,
            log_json,
        })
    }
}

fn env_or(name: &str, default: &str) -> String {
    env::var(name).unwrap_or_else(|_| default.to_string())
}

fn env_non_empty(name: &str) -> Option<String> {
    env::var(name)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn parse_env<T>(name: &'static str, default: T) -> Result<T, ConfigError>
where
    T: std::str::FromStr,
    T::Err: std::fmt::Display,
{
    match env::var(name) {
        Ok(raw) if !raw.trim().is_empty() => {
            raw.trim().parse::<T>().map_err(|e| ConfigError::Invalid {
                name,
                reason: e.to_string(),
            })
        }
        _ => Ok(default),
    }
}

fn parse_bool(name: &'static str, default: bool) -> Result<bool, ConfigError> {
    match env::var(name) {
        Ok(raw) if !raw.trim().is_empty() => match raw.trim().to_ascii_lowercase().as_str() {
            "1" | "true" | "yes" => Ok(true),
            "0" | "false" | "no" => Ok(false),
            other => Err(ConfigError::Invalid {
                name,
                reason: format!("expected boolean, got '{other}'"),
            }),
        },
        _ => Ok(default),
    }
}
