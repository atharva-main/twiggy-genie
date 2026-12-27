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

/// Configuration for one OpenAI-compatible LLM provider/key slot.
#[derive(Clone)]
pub struct LlmProviderConfig {
    pub name: String,
    pub api_key: String,
    pub base_url: String,
    pub model: String,
    pub title_model: String,
}

impl fmt::Debug for LlmProviderConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("LlmProviderConfig")
            .field("name", &self.name)
            .field("api_key", &"<redacted>")
            .field("base_url", &self.base_url)
            .field("model", &self.model)
            .field("title_model", &self.title_model)
            .finish()
    }
}

/// Configuration for the OpenAI-compatible LLM chat client (supports ordered key/provider failover).
#[derive(Debug, Clone)]
pub struct LlmConfig {
    pub providers: Vec<LlmProviderConfig>,
    pub timeout_secs: u64,
    pub stream_timeout_secs: u64,
    pub max_tool_iterations: usize,
    pub max_history_messages: usize,
    pub max_message_chars: usize,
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
    pub db_statement_cache_capacity: usize,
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

        let db_max_connections = parse_env("DB_MAX_CONNECTIONS", 10u32)?;
        let db_min_connections = parse_env("DB_MIN_CONNECTIONS", 0u32)?.min(db_max_connections);
        if db_max_connections == 0 {
            return Err(ConfigError::Invalid {
                name: "DB_MAX_CONNECTIONS",
                reason: "must be >= 1".to_string(),
            });
        }
        let default_stmt_cache = if database_url.contains("-pooler.") {
            0usize
        } else {
            100usize
        };
        let db_statement_cache_capacity =
            parse_env("DB_STATEMENT_CACHE_CAPACITY", default_stmt_cache)?;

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

        let llm_providers = load_llm_providers()?;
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
            db_statement_cache_capacity,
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
                providers: llm_providers,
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

/// Loads ordered OpenAI-compatible LLM provider slots (`1..=10`).
///
/// Slot 1 keeps backward-compatible `LLM_API_KEY` / `LLM_BASE_URL` / `LLM_MODEL` names.
/// Slots 2 and 3 default to xAI (`api.x.ai`) and OpenRouter (`openrouter.ai`), overridable
/// via `LLM_BASE_URL_2` / `LLM_MODEL_2` and `LLM_BASE_URL_3` / `LLM_MODEL_3`.
fn load_llm_providers() -> Result<Vec<LlmProviderConfig>, ConfigError> {
    let mut providers = Vec::new();

    for slot in 1..=10usize {
        let key_var = format!("LLM_API_KEY_{slot}");
        let url_var = format!("LLM_BASE_URL_{slot}");
        let model_var = format!("LLM_MODEL_{slot}");
        let title_var = format!("LLM_TITLE_MODEL_{slot}");

        let api_key = if slot == 1 {
            env_non_empty("LLM_API_KEY").or_else(|| env_non_empty(&key_var))
        } else {
            env_non_empty(&key_var)
        };
        let Some(api_key) = api_key else {
            continue;
        };

        let base_url = match slot {
            1 => env_non_empty(&url_var)
                .or_else(|| env_non_empty("LLM_BASE_URL"))
                .unwrap_or_else(|| {
                    "https://generativelanguage.googleapis.com/v1beta/openai".to_string()
                }),
            2 => env_non_empty(&url_var).unwrap_or_else(|| "https://api.x.ai/v1".to_string()),
            3 => env_non_empty(&url_var)
                .unwrap_or_else(|| "https://openrouter.ai/api/v1".to_string()),
            _ => env_non_empty(&url_var).ok_or_else(|| ConfigError::Invalid {
                name: "LLM_BASE_URL_N",
                reason: format!("missing {url_var} for configured {key_var}"),
            })?,
        }
        .trim()
        .trim_end_matches('/')
        .to_string();

        let model = match slot {
            1 => env_non_empty(&model_var)
                .or_else(|| env_non_empty("LLM_MODEL"))
                .unwrap_or_else(|| "gemini-3.5-flash-lite".to_string()),
            2 => env_non_empty(&model_var).unwrap_or_else(|| "grok-3-mini".to_string()),
            3 => env_non_empty(&model_var).unwrap_or_else(|| "openrouter/free".to_string()),
            _ => env_non_empty(&model_var).ok_or_else(|| ConfigError::Invalid {
                name: "LLM_MODEL_N",
                reason: format!("missing {model_var} for configured {key_var}"),
            })?,
        }
        .trim()
        .to_string();

        let title_model = if slot == 1 {
            env_non_empty(&title_var)
                .or_else(|| env_non_empty("LLM_TITLE_MODEL"))
                .unwrap_or_else(|| model.clone())
        } else {
            env_non_empty(&title_var).unwrap_or_else(|| model.clone())
        };

        providers.push(LlmProviderConfig {
            name: provider_label(&base_url, slot),
            api_key,
            base_url,
            model,
            title_model,
        });
    }

    Ok(providers)
}

fn provider_label(base_url: &str, slot: usize) -> String {
    let lower = base_url.to_ascii_lowercase();
    let kind = if lower.contains("generativelanguage.googleapis.com") {
        "gemini"
    } else if lower.contains("api.x.ai") || lower.contains("api.grok.com") {
        "xai"
    } else if lower.contains("api.groq.com") {
        "groq"
    } else if lower.contains("openrouter.ai") {
        "openrouter"
    } else if lower.contains("api.openai.com") {
        "openai"
    } else {
        "custom"
    };
    format!("{slot}:{kind}")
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
