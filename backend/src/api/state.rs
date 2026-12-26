//! Shared application state injected into Axum handlers.

use std::sync::Arc;

use sqlx::PgPool;
use tokio::sync::Semaphore;

use crate::application::auth_service::AuthService;
use crate::application::cart_service::CartService;
use crate::application::catalog_service::CatalogService;
use crate::application::chat_service::ChatService;
use crate::application::order_service::OrderService;
use crate::application::profile_service::ProfileService;
use crate::infrastructure::context::ContextService;
use crate::infrastructure::metrics::Metrics;
use crate::infrastructure::order_bus::OrderEventBus;

/// Cheaply cloneable state shared across all HTTP handler tasks.
#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
    pub metrics: Arc<Metrics>,
    pub order_bus: OrderEventBus,
    pub context_service: ContextService,
    pub auth_service: AuthService,
    pub profile_service: ProfileService,
    pub catalog_service: CatalogService,
    pub cart_service: CartService,
    pub order_service: OrderService,
    pub chat_service: ChatService,
    pub concurrency_limiter: Arc<Semaphore>,
    pub request_timeout_ms: u64,
    pub max_body_bytes: usize,
    pub cors_origins: Vec<String>,
}
