//! Domain-specific error types with machine-readable error codes.

use serde_json::Value;
use thiserror::Error;

/// Canonical error type returned by domain validation and application services.
#[derive(Debug, Error)]
pub enum DomainError {
    #[error("{message}")]
    Unauthenticated { code: &'static str, message: String },

    #[error("{message}")]
    Forbidden { code: &'static str, message: String },

    #[error("{message}")]
    NotFound { code: &'static str, message: String },

    #[error("{message}")]
    BadRequest {
        code: &'static str,
        message: String,
        details: Option<Value>,
    },

    #[error("{message}")]
    Conflict {
        code: &'static str,
        message: String,
        details: Option<Value>,
    },

    #[error("{message}")]
    Unprocessable {
        code: &'static str,
        message: String,
        details: Option<Value>,
    },

    #[error("{message}")]
    RateLimited {
        code: &'static str,
        message: String,
        retry_after_secs: Option<u64>,
    },

    #[error("{message}")]
    BadGateway { code: &'static str, message: String },

    #[error("{message}")]
    GatewayTimeout { code: &'static str, message: String },

    #[error("{message}")]
    Unavailable { code: &'static str, message: String },

    #[error("Internal error: {message}")]
    Internal { message: String },
}

impl DomainError {
    pub fn unauthenticated(message: impl Into<String>) -> Self {
        Self::Unauthenticated {
            code: "UNAUTHENTICATED",
            message: message.into(),
        }
    }

    pub fn forbidden(code: &'static str, message: impl Into<String>) -> Self {
        Self::Forbidden {
            code,
            message: message.into(),
        }
    }

    pub fn not_found(code: &'static str, message: impl Into<String>) -> Self {
        Self::NotFound {
            code,
            message: message.into(),
        }
    }

    pub fn bad_request(
        code: &'static str,
        message: impl Into<String>,
        details: Option<Value>,
    ) -> Self {
        Self::BadRequest {
            code,
            message: message.into(),
            details,
        }
    }

    pub fn conflict(
        code: &'static str,
        message: impl Into<String>,
        details: Option<Value>,
    ) -> Self {
        Self::Conflict {
            code,
            message: message.into(),
            details,
        }
    }

    pub fn unprocessable(
        code: &'static str,
        message: impl Into<String>,
        details: Option<Value>,
    ) -> Self {
        Self::Unprocessable {
            code,
            message: message.into(),
            details,
        }
    }

    pub fn rate_limited(
        code: &'static str,
        message: impl Into<String>,
        retry_after_secs: Option<u64>,
    ) -> Self {
        Self::RateLimited {
            code,
            message: message.into(),
            retry_after_secs,
        }
    }

    pub fn bad_gateway(code: &'static str, message: impl Into<String>) -> Self {
        Self::BadGateway {
            code,
            message: message.into(),
        }
    }

    pub fn gateway_timeout(code: &'static str, message: impl Into<String>) -> Self {
        Self::GatewayTimeout {
            code,
            message: message.into(),
        }
    }

    pub fn unavailable(code: &'static str, message: impl Into<String>) -> Self {
        Self::Unavailable {
            code,
            message: message.into(),
        }
    }

    pub fn internal(message: impl Into<String>) -> Self {
        Self::Internal {
            message: message.into(),
        }
    }

    pub fn code(&self) -> &'static str {
        match self {
            Self::Unauthenticated { code, .. }
            | Self::Forbidden { code, .. }
            | Self::NotFound { code, .. }
            | Self::BadRequest { code, .. }
            | Self::Conflict { code, .. }
            | Self::Unprocessable { code, .. }
            | Self::RateLimited { code, .. }
            | Self::BadGateway { code, .. }
            | Self::GatewayTimeout { code, .. }
            | Self::Unavailable { code, .. } => code,
            Self::Internal { .. } => "INTERNAL_ERROR",
        }
    }

    pub fn retry_after_secs(&self) -> Option<u64> {
        match self {
            Self::RateLimited {
                retry_after_secs, ..
            } => *retry_after_secs,
            _ => None,
        }
    }

    pub fn is_retryable(&self) -> bool {
        matches!(
            self,
            Self::RateLimited { .. }
                | Self::Unavailable { .. }
                | Self::GatewayTimeout { .. }
                | Self::BadGateway {
                    code: "LLM_NETWORK_ERROR" | "LLM_STREAM_ERROR" | "LLM_PROVIDER_ERROR",
                    ..
                }
        )
    }

    pub fn details(&self) -> Option<&Value> {
        match self {
            Self::BadRequest { details, .. }
            | Self::Conflict { details, .. }
            | Self::Unprocessable { details, .. } => details.as_ref(),
            _ => None,
        }
    }
}
