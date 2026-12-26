//! Authentication and ephemeral eval-user creation use cases.

use std::sync::Arc;

use chrono::{Duration, Utc};
use rand::RngCore;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::application::ports::{NewUserParams, PasswordHasher, UserRepository};
use crate::domain::errors::DomainError;
use crate::domain::user::{
    Diet, User, normalize_allergens, normalize_email, resolve_city, resolve_coordinates,
};

const MIN_PASSWORD_LEN: usize = 8;
const MAX_PASSWORD_LEN: usize = 128;

#[derive(Debug, Clone)]
pub struct SignupCommand {
    pub email: String,
    pub password: String,
    pub name: String,
    pub address: String,
    pub city: String,
    pub lat: Option<f64>,
    pub lng: Option<f64>,
    pub diet: String,
    pub allergens: Vec<String>,
    pub default_budget: Option<i32>,
}

#[derive(Debug, Clone)]
pub struct EvalTokenCommand {
    pub diet: String,
    pub allergens: Vec<String>,
    pub city: String,
    pub budget: Option<i32>,
}

#[derive(Debug, Clone)]
pub struct AuthResult {
    pub token: String,
    pub user: User,
}

#[derive(Clone)]
pub struct AuthService {
    users: Arc<dyn UserRepository>,
    hasher: Arc<dyn PasswordHasher>,
    token_ttl_hours: i64,
    eval_token_enabled: bool,
}

impl AuthService {
    pub fn new(
        users: Arc<dyn UserRepository>,
        hasher: Arc<dyn PasswordHasher>,
        token_ttl_hours: i64,
        eval_token_enabled: bool,
    ) -> Self {
        Self {
            users,
            hasher,
            token_ttl_hours: token_ttl_hours.max(1),
            eval_token_enabled,
        }
    }

    pub async fn signup(&self, cmd: SignupCommand) -> Result<AuthResult, DomainError> {
        let email = normalize_email(&cmd.email)?;
        if cmd.password.len() < MIN_PASSWORD_LEN || cmd.password.len() > MAX_PASSWORD_LEN {
            return Err(DomainError::bad_request(
                "INVALID_PASSWORD",
                format!(
                    "Password must be between {MIN_PASSWORD_LEN} and {MAX_PASSWORD_LEN} characters."
                ),
                None,
            ));
        }

        let diet: Diet = cmd.diet.parse()?;
        let city = resolve_city(&cmd.city)?;
        let (lat, lng) = resolve_coordinates(city, cmd.lat, cmd.lng)?;
        let allergens = normalize_allergens(&cmd.allergens);
        validate_budget(cmd.default_budget)?;

        let address = cmd.address.trim();
        let address = if address.is_empty() {
            format!("Default address, {}", city.name)
        } else {
            address.to_string()
        };

        let password_hash = self.hasher.hash_password(cmd.password).await?;
        let (raw_token, token_hash) = generate_bearer_token();
        let expires_at = Utc::now() + Duration::hours(self.token_ttl_hours);

        let user = self
            .users
            .create_user_with_token(
                NewUserParams {
                    id: Uuid::new_v4(),
                    email: Some(email),
                    password_hash: Some(password_hash),
                    name: cmd.name.trim().to_string(),
                    is_eval_user: false,
                    address,
                    city: city.name.to_string(),
                    lat,
                    lng,
                    diet,
                    allergens,
                    default_budget: cmd.default_budget,
                },
                token_hash,
                expires_at,
            )
            .await?;

        Ok(AuthResult {
            token: raw_token,
            user,
        })
    }

    pub async fn login(&self, email: String, password: String) -> Result<AuthResult, DomainError> {
        let email = normalize_email(&email)?;
        if password.is_empty() || password.len() > MAX_PASSWORD_LEN {
            return Err(DomainError::unauthenticated("Invalid email or password."));
        }

        let Some(creds) = self.users.find_credentials_by_email(&email).await? else {
            return Err(DomainError::unauthenticated("Invalid email or password."));
        };

        let valid = self
            .hasher
            .verify_password(password, creds.password_hash)
            .await?;
        if !valid {
            return Err(DomainError::unauthenticated("Invalid email or password."));
        }

        let (raw_token, token_hash) = generate_bearer_token();
        let expires_at = Utc::now() + Duration::hours(self.token_ttl_hours);
        self.users
            .create_token(creds.user.id, token_hash, expires_at)
            .await?;

        Ok(AuthResult {
            token: raw_token,
            user: creds.user,
        })
    }

    pub async fn create_eval_token(&self, cmd: EvalTokenCommand) -> Result<String, DomainError> {
        if !self.eval_token_enabled {
            return Err(DomainError::not_found(
                "NOT_FOUND",
                "Eval token endpoint is disabled in this environment.",
            ));
        }

        let diet: Diet = cmd.diet.parse()?;
        let city = resolve_city(&cmd.city)?;
        let allergens = normalize_allergens(&cmd.allergens);
        validate_budget(cmd.budget)?;

        let (raw_token, token_hash) = generate_bearer_token();
        let expires_at = Utc::now() + Duration::hours(self.token_ttl_hours);

        self.users
            .create_user_with_token(
                NewUserParams {
                    id: Uuid::new_v4(),
                    email: None,
                    password_hash: None,
                    name: "Eval User".to_string(),
                    is_eval_user: true,
                    address: format!("Eval address, {}", city.name),
                    city: city.name.to_string(),
                    lat: city.lat,
                    lng: city.lng,
                    diet,
                    allergens,
                    default_budget: cmd.budget,
                },
                token_hash,
                expires_at,
            )
            .await?;

        Ok(raw_token)
    }

    pub async fn authenticate_bearer(&self, raw_token: &str) -> Result<User, DomainError> {
        let trimmed = raw_token.trim();
        if trimmed.is_empty() || trimmed.len() > 256 {
            return Err(DomainError::unauthenticated(
                "Missing or invalid bearer token.",
            ));
        }
        let token_hash = hash_token(trimmed);
        self.users
            .find_user_by_token_hash(&token_hash)
            .await?
            .ok_or_else(|| DomainError::unauthenticated("Invalid or expired bearer token."))
    }
}

fn validate_budget(budget: Option<i32>) -> Result<(), DomainError> {
    if let Some(value) = budget
        && value <= 0
    {
        return Err(DomainError::bad_request(
            "INVALID_BUDGET",
            "Budget must be a positive integer (INR).",
            None,
        ));
    }
    Ok(())
}

/// Generates 32 cryptographically random bytes encoded as hex, plus its SHA-256 digest.
pub fn generate_bearer_token() -> (String, String) {
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    let raw = hex::encode(bytes);
    let hash = hash_token(&raw);
    (raw, hash)
}

pub fn hash_token(raw_token: &str) -> String {
    hex::encode(Sha256::digest(raw_token.as_bytes()))
}
