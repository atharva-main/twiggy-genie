//! Profile routes: read and update the authenticated user's profile.

use axum::Json;
use axum::extract::State;

use crate::api::auth::AuthUser;
use crate::api::dto::UpdateProfileRequest;
use crate::api::error::{ApiError, AppJson};
use crate::api::state::AppState;
use crate::application::profile_service::UpdateProfileCommand;
use crate::domain::user::User;

pub async fn get_profile(AuthUser(user): AuthUser) -> Json<User> {
    Json(user)
}

pub async fn update_profile(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    AppJson(req): AppJson<UpdateProfileRequest>,
) -> Result<Json<User>, ApiError> {
    let updated = state
        .profile_service
        .update_profile(
            &user,
            UpdateProfileCommand {
                name: req.name,
                address: req.address,
                city: req.city,
                lat: req.lat,
                lng: req.lng,
                diet: req.diet,
                allergens: req.allergens,
                default_budget: req.default_budget,
            },
        )
        .await?;
    Ok(Json(updated))
}
