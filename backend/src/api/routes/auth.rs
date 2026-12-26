//! Auth routes: signup, login, and evaluator token issuance.

use axum::Json;
use axum::extract::State;
use axum::http::StatusCode;

use crate::api::dto::{
    AuthResponse, EvalTokenRequest, EvalTokenResponse, LoginRequest, SignupRequest,
};
use crate::api::error::{ApiError, AppJson};
use crate::api::state::AppState;
use crate::application::auth_service::{EvalTokenCommand, SignupCommand};

pub async fn signup(
    State(state): State<AppState>,
    AppJson(req): AppJson<SignupRequest>,
) -> Result<(StatusCode, Json<AuthResponse>), ApiError> {
    let result = state
        .auth_service
        .signup(SignupCommand {
            email: req.email,
            password: req.password,
            name: req.name,
            address: req.address,
            city: req.city,
            lat: req.lat,
            lng: req.lng,
            diet: req.diet,
            allergens: req.allergens,
            default_budget: req.default_budget,
        })
        .await?;

    Ok((
        StatusCode::CREATED,
        Json(AuthResponse {
            token: result.token,
            user: result.user,
        }),
    ))
}

pub async fn login(
    State(state): State<AppState>,
    AppJson(req): AppJson<LoginRequest>,
) -> Result<Json<AuthResponse>, ApiError> {
    let result = state.auth_service.login(req.email, req.password).await?;
    Ok(Json(AuthResponse {
        token: result.token,
        user: result.user,
    }))
}

pub async fn eval_token(
    State(state): State<AppState>,
    AppJson(req): AppJson<EvalTokenRequest>,
) -> Result<(StatusCode, Json<EvalTokenResponse>), ApiError> {
    let token = state
        .auth_service
        .create_eval_token(EvalTokenCommand {
            diet: req.diet,
            allergens: req.allergens,
            city: req.city,
            budget: req.budget,
        })
        .await?;

    Ok((StatusCode::CREATED, Json(EvalTokenResponse { token })))
}
