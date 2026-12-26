//! PostgreSQL implementation of `UserRepository`.

use std::sync::Arc;
use std::time::Instant;

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use sqlx::postgres::PgRow;
use sqlx::{PgPool, Row};
use uuid::Uuid;

use crate::application::ports::{NewUserParams, ProfileUpdateParams, UserRepository};
use crate::domain::errors::DomainError;
use crate::domain::user::{Diet, User, UserCredentials};
use crate::infrastructure::metrics::Metrics;
use crate::infrastructure::postgres::map_db_error;

pub struct PgUserRepository {
    pool: PgPool,
    metrics: Arc<Metrics>,
}

impl PgUserRepository {
    pub fn new(pool: PgPool, metrics: Arc<Metrics>) -> Self {
        Self { pool, metrics }
    }
}

#[async_trait]
impl UserRepository for PgUserRepository {
    async fn create_user_with_token(
        &self,
        user: NewUserParams,
        token_hash: String,
        token_expires_at: DateTime<Utc>,
    ) -> Result<User, DomainError> {
        let start = Instant::now();
        let mut tx = self
            .pool
            .begin()
            .await
            .map_err(|e| map_db_error(e, "begin create_user_with_token"))?;

        let row = sqlx::query(
            "INSERT INTO users ( \
                 id, email, password_hash, name, is_eval_user, address, \
                 city, lat, lng, diet, allergens, default_budget \
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) \
             RETURNING id, email, name, is_eval_user, address, city, lat, lng, \
                       diet, allergens, default_budget, created_at, updated_at",
        )
        .bind(user.id)
        .bind(&user.email)
        .bind(&user.password_hash)
        .bind(&user.name)
        .bind(user.is_eval_user)
        .bind(&user.address)
        .bind(&user.city)
        .bind(user.lat)
        .bind(user.lng)
        .bind(user.diet.as_str())
        .bind(&user.allergens)
        .bind(user.default_budget)
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| match &e {
            sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
                DomainError::conflict(
                    "EMAIL_ALREADY_EXISTS",
                    "An account with this email already exists.",
                    None,
                )
            }
            _ => map_db_error(e, "insert user"),
        })?;

        sqlx::query(
            "INSERT INTO auth_tokens (token_hash, user_id, expires_at) VALUES ($1, $2, $3)",
        )
        .bind(&token_hash)
        .bind(user.id)
        .bind(token_expires_at)
        .execute(&mut *tx)
        .await
        .map_err(|e| map_db_error(e, "insert auth_token"))?;

        tx.commit()
            .await
            .map_err(|e| map_db_error(e, "commit create_user_with_token"))?;

        self.metrics
            .observe_db("user_create_with_token", start.elapsed());
        row_to_user(&row)
    }

    async fn find_credentials_by_email(
        &self,
        email: &str,
    ) -> Result<Option<UserCredentials>, DomainError> {
        let start = Instant::now();
        let row = sqlx::query(
            "SELECT id, email, password_hash, name, is_eval_user, address, city, lat, lng, \
                    diet, allergens, default_budget, created_at, updated_at \
             FROM users \
             WHERE email = $1 AND is_eval_user = FALSE",
        )
        .bind(email)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| map_db_error(e, "find_credentials_by_email"))?;
        self.metrics
            .observe_db("user_find_by_email", start.elapsed());

        let Some(row) = row else {
            return Ok(None);
        };
        let password_hash: Option<String> = row.get("password_hash");
        let Some(password_hash) = password_hash else {
            return Ok(None);
        };
        Ok(Some(UserCredentials {
            user: row_to_user(&row)?,
            password_hash,
        }))
    }

    async fn create_token(
        &self,
        user_id: Uuid,
        token_hash: String,
        expires_at: DateTime<Utc>,
    ) -> Result<(), DomainError> {
        let start = Instant::now();
        sqlx::query(
            "INSERT INTO auth_tokens (token_hash, user_id, expires_at) VALUES ($1, $2, $3)",
        )
        .bind(&token_hash)
        .bind(user_id)
        .bind(expires_at)
        .execute(&self.pool)
        .await
        .map_err(|e| map_db_error(e, "create_token"))?;
        self.metrics
            .observe_db("auth_token_create", start.elapsed());
        Ok(())
    }

    async fn find_user_by_token_hash(&self, token_hash: &str) -> Result<Option<User>, DomainError> {
        let start = Instant::now();
        let row = sqlx::query(
            "SELECT u.id, u.email, u.name, u.is_eval_user, u.address, u.city, u.lat, u.lng, \
                    u.diet, u.allergens, u.default_budget, u.created_at, u.updated_at \
             FROM auth_tokens t \
             JOIN users u ON u.id = t.user_id \
             WHERE t.token_hash = $1 \
               AND t.revoked_at IS NULL \
               AND t.expires_at > NOW()",
        )
        .bind(token_hash)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| map_db_error(e, "find_user_by_token_hash"))?;
        self.metrics
            .observe_db("auth_token_lookup", start.elapsed());

        match row {
            Some(r) => Ok(Some(row_to_user(&r)?)),
            None => Ok(None),
        }
    }

    async fn find_user_by_id(&self, user_id: Uuid) -> Result<Option<User>, DomainError> {
        let start = Instant::now();
        let row = sqlx::query(
            "SELECT id, email, name, is_eval_user, address, city, lat, lng, \
                    diet, allergens, default_budget, created_at, updated_at \
             FROM users \
             WHERE id = $1",
        )
        .bind(user_id)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| map_db_error(e, "find_user_by_id"))?;
        self.metrics.observe_db("user_find_by_id", start.elapsed());

        match row {
            Some(r) => Ok(Some(row_to_user(&r)?)),
            None => Ok(None),
        }
    }

    async fn update_profile(
        &self,
        user_id: Uuid,
        update: ProfileUpdateParams,
    ) -> Result<User, DomainError> {
        let start = Instant::now();
        let update_budget = update.default_budget.is_some();
        let budget_value = update.default_budget.flatten();
        let diet_str = update.diet.map(|d| d.as_str().to_string());

        let row = sqlx::query(
            "UPDATE users SET \
                 name = COALESCE($2, name), \
                 address = COALESCE($3, address), \
                 city = COALESCE($4, city), \
                 lat = COALESCE($5, lat), \
                 lng = COALESCE($6, lng), \
                 diet = COALESCE($7, diet), \
                 allergens = COALESCE($8, allergens), \
                 default_budget = CASE WHEN $9 THEN $10 ELSE default_budget END, \
                 updated_at = NOW() \
             WHERE id = $1 \
             RETURNING id, email, name, is_eval_user, address, city, lat, lng, \
                       diet, allergens, default_budget, created_at, updated_at",
        )
        .bind(user_id)
        .bind(update.name)
        .bind(update.address)
        .bind(update.city)
        .bind(update.lat)
        .bind(update.lng)
        .bind(diet_str)
        .bind(update.allergens)
        .bind(update_budget)
        .bind(budget_value)
        .fetch_optional(&self.pool)
        .await
        .map_err(|e| map_db_error(e, "update_profile"))?;
        self.metrics
            .observe_db("user_update_profile", start.elapsed());

        let Some(row) = row else {
            return Err(DomainError::not_found("NOT_FOUND", "User not found."));
        };
        row_to_user(&row)
    }
}

pub(crate) fn row_to_user(row: &PgRow) -> Result<User, DomainError> {
    let diet_raw: String = row.get("diet");
    let diet: Diet = diet_raw
        .parse()
        .map_err(|_| DomainError::internal(format!("Invalid diet in DB: {diet_raw}")))?;

    Ok(User {
        id: row.get("id"),
        email: row.get("email"),
        name: row.get("name"),
        is_eval_user: row.get("is_eval_user"),
        address: row.get("address"),
        city: row.get("city"),
        lat: row.get("lat"),
        lng: row.get("lng"),
        diet,
        allergens: row.get("allergens"),
        default_budget: row.get("default_budget"),
        created_at: row.get("created_at"),
        updated_at: row.get("updated_at"),
    })
}
