//! Bearer-token authentication extractors for Axum handlers.

use axum::extract::FromRequestParts;
use axum::http::header::AUTHORIZATION;
use axum::http::request::Parts;

use crate::api::error::ApiError;
use crate::api::state::AppState;
use crate::domain::errors::DomainError;
use crate::domain::user::User;

/// Requires a valid `Authorization: Bearer <token>` header and resolves the owning user.
pub struct AuthUser(pub User);

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let token = extract_bearer_token(parts).ok_or_else(|| {
            ApiError::from(DomainError::unauthenticated(
                "Missing Authorization: Bearer <token> header.",
            ))
        })?;
        let user = state.auth_service.authenticate_bearer(token).await?;
        Ok(Self(user))
    }
}

/// Optional bearer auth extractor: returns `None` when unauthenticated,
/// or rejects invalid tokens when an `Authorization` header was supplied.
pub struct OptionalAuthUser(pub Option<User>);

impl FromRequestParts<AppState> for OptionalAuthUser {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        if !parts.headers.contains_key(AUTHORIZATION) {
            return Ok(Self(None));
        }
        let token = extract_bearer_token(parts).ok_or_else(|| {
            ApiError::from(DomainError::unauthenticated(
                "Malformed Authorization header. Expected: Bearer <token>.",
            ))
        })?;
        let user = state.auth_service.authenticate_bearer(token).await?;
        Ok(Self(Some(user)))
    }
}

fn extract_bearer_token(parts: &Parts) -> Option<&str> {
    let raw = parts.headers.get(AUTHORIZATION)?.to_str().ok()?;
    let (scheme, token) = raw.split_once(' ')?;
    if !scheme.eq_ignore_ascii_case("bearer") {
        return None;
    }
    let token = token.trim();
    if token.is_empty() {
        return None;
    }
    Some(token)
}
