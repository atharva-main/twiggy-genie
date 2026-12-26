//! Consistent JSON error responses and validated JSON extractor.

use axum::Json;
use axum::extract::rejection::JsonRejection;
use axum::extract::{FromRequest, Request};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

use crate::domain::errors::DomainError;

#[derive(Debug, Serialize)]
pub struct ErrorBody {
    pub error: ErrorDetail,
}

#[derive(Debug, Serialize)]
pub struct ErrorDetail {
    pub code: &'static str,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<Value>,
}

/// API error wrapper serializing every failure into `{ "error": { "code", "message", "details?" } }`.
#[derive(Debug)]
pub struct ApiError {
    status: StatusCode,
    code: &'static str,
    message: String,
    details: Option<Value>,
    retry_after_secs: Option<u64>,
}

impl ApiError {
    pub fn new(
        status: StatusCode,
        code: &'static str,
        message: impl Into<String>,
        details: Option<Value>,
    ) -> Self {
        Self {
            status,
            code,
            message: message.into(),
            details,
            retry_after_secs: None,
        }
    }

    pub fn with_retry_after(mut self, secs: Option<u64>) -> Self {
        self.retry_after_secs = secs;
        self
    }
}

impl From<DomainError> for ApiError {
    fn from(err: DomainError) -> Self {
        let code = err.code();
        let details = err.details().cloned();
        match err {
            DomainError::Unauthenticated { message, .. } => {
                Self::new(StatusCode::UNAUTHORIZED, code, message, None)
            }
            DomainError::Forbidden { message, .. } => {
                Self::new(StatusCode::FORBIDDEN, code, message, None)
            }
            DomainError::NotFound { message, .. } => {
                Self::new(StatusCode::NOT_FOUND, code, message, None)
            }
            DomainError::BadRequest { message, .. } => {
                Self::new(StatusCode::BAD_REQUEST, code, message, details)
            }
            DomainError::Conflict { message, .. } => {
                Self::new(StatusCode::CONFLICT, code, message, details)
            }
            DomainError::Unprocessable { message, .. } => {
                Self::new(StatusCode::UNPROCESSABLE_ENTITY, code, message, details)
            }
            DomainError::RateLimited {
                message,
                retry_after_secs,
                ..
            } => {
                let details = retry_after_secs.map(|s| json!({ "retry_after_secs": s }));
                Self::new(StatusCode::TOO_MANY_REQUESTS, code, message, details)
                    .with_retry_after(retry_after_secs)
            }
            DomainError::BadGateway { message, .. } => {
                Self::new(StatusCode::BAD_GATEWAY, code, message, None)
            }
            DomainError::GatewayTimeout { message, .. } => {
                Self::new(StatusCode::GATEWAY_TIMEOUT, code, message, None)
            }
            DomainError::Unavailable { message, .. } => {
                Self::new(StatusCode::SERVICE_UNAVAILABLE, code, message, None)
            }
            DomainError::Internal { message } => {
                tracing::error!(error = %message, "internal error mapped to HTTP 500");
                Self::new(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "INTERNAL_ERROR",
                    "Something went wrong on our end. Please try again.",
                    None,
                )
            }
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let body = ErrorBody {
            error: ErrorDetail {
                code: self.code,
                message: self.message,
                details: self.details,
            },
        };
        let mut resp = (self.status, Json(body)).into_response();
        if let Some(secs) = self.retry_after_secs
            && let Ok(val) = HeaderValue::from_str(&secs.to_string())
        {
            resp.headers_mut().insert(header::RETRY_AFTER, val);
        }
        resp
    }
}

/// JSON extractor that converts parse/validation errors into `ApiError` JSON responses.
pub struct AppJson<T>(pub T);

impl<S, T> FromRequest<S> for AppJson<T>
where
    T: DeserializeOwned,
    S: Send + Sync,
{
    type Rejection = ApiError;

    async fn from_request(req: Request, state: &S) -> Result<Self, Self::Rejection> {
        match Json::<T>::from_request(req, state).await {
            Ok(Json(value)) => Ok(Self(value)),
            Err(rejection) => {
                let status = rejection.status();
                tracing::debug!(status = %status, detail = %rejection.body_text(), "JSON request rejected");
                let (code, message) = match rejection {
                    JsonRejection::BytesRejection(_) if status == StatusCode::PAYLOAD_TOO_LARGE => {
                        (
                            "PAYLOAD_TOO_LARGE",
                            "Request body is too large. Please shorten your input and try again.",
                        )
                    }
                    JsonRejection::MissingJsonContentType(_) => (
                        "INVALID_INPUT",
                        "Request must use Content-Type: application/json.",
                    ),
                    JsonRejection::JsonDataError(_) | JsonRejection::JsonSyntaxError(_) => (
                        "INVALID_INPUT",
                        "Invalid request data. Please check your input and try again.",
                    ),
                    _ => (
                        "INVALID_INPUT",
                        "Could not read the request body. Please try again.",
                    ),
                };
                Err(ApiError::new(status, code, message, None))
            }
        }
    }
}
