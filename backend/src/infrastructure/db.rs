//! PostgreSQL connection pool construction and readiness probe.

use std::time::Duration;

use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use sqlx::{ConnectOptions, PgPool};
use std::str::FromStr;

use crate::infrastructure::config::AppConfig;

/// Creates a bounded PostgreSQL pool with explicit timeouts and per-session `statement_timeout`.
pub async fn create_pool(config: &AppConfig) -> Result<PgPool, sqlx::Error> {
    let connect_options = PgConnectOptions::from_str(&config.database_url)?
        .statement_cache_capacity(config.db_statement_cache_capacity)
        .disable_statement_logging();

    let statement_timeout_ms = config.db_statement_timeout_ms.max(100);
    let statement_sql = format!("SET statement_timeout = {statement_timeout_ms}");

    PgPoolOptions::new()
        .max_connections(config.db_max_connections)
        .min_connections(config.db_min_connections)
        .acquire_timeout(Duration::from_millis(config.db_acquire_timeout_ms))
        .idle_timeout(Duration::from_secs(config.db_idle_timeout_secs))
        .max_lifetime(Duration::from_secs(config.db_max_lifetime_secs))
        .after_connect(move |conn, _meta| {
            let sql = statement_sql.clone();
            Box::pin(async move {
                sqlx::query(&sql).execute(conn).await?;
                Ok(())
            })
        })
        .connect_with(connect_options)
        .await
}

/// Verifies database connectivity for `/health`.
pub async fn health_check(pool: &PgPool) -> Result<(), sqlx::Error> {
    sqlx::query_scalar::<_, i32>("SELECT 1")
        .fetch_one(pool)
        .await?;
    Ok(())
}
