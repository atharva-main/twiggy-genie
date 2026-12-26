//! PostgreSQL repository implementations and shared row-mapping helpers.

pub mod cart_repo;
pub mod catalog_repo;
pub mod chat_repo;
pub mod order_repo;
pub mod user_repo;

use sqlx::Error as SqlxError;

use crate::domain::errors::DomainError;

/// Maps SQLx errors to clean domain errors without leaking SQL internals to clients.
pub(crate) fn map_db_error(err: SqlxError, context: &str) -> DomainError {
    match err {
        SqlxError::Database(db_err) => match db_err.code().as_deref() {
            Some("23505") => {
                tracing::debug!(context = context, "duplicate record conflict");
                DomainError::conflict("CONFLICT", "This record already exists.", None)
            }
            Some("57014") => {
                DomainError::unavailable("DB_TIMEOUT", "That took too long. Please try again.")
            }
            _ => {
                tracing::error!(error = %db_err, context = context, "database constraint/query error");
                DomainError::internal(format!("{context} failed."))
            }
        },
        SqlxError::PoolTimedOut | SqlxError::PoolClosed => {
            tracing::error!(error = %err, context = context, "database pool unavailable");
            DomainError::unavailable(
                "DB_UNAVAILABLE",
                "Service is temporarily unavailable. Please try again shortly.",
            )
        }
        other => {
            tracing::error!(error = %other, context = context, "unexpected database error");
            DomainError::internal(format!("{context} failed."))
        }
    }
}
