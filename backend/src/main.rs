//! Twiggy Genie commerce backend binary entry point.

use std::sync::Arc;

use tokio::sync::{Notify, Semaphore, watch};
use tracing::{error, info};
use tracing_subscriber::EnvFilter;

use twiggy_backend::api::mcp::dispatch::{McpServices, McpToolExecutor};
use twiggy_backend::api::routes::build_router;
use twiggy_backend::api::state::AppState;
use twiggy_backend::application::auth_service::AuthService;
use twiggy_backend::application::cart_service::CartService;
use twiggy_backend::application::catalog_service::CatalogService;
use twiggy_backend::application::chat_service::{
    ChatService, ChatServiceConfig, PromptContextProvider,
};
use twiggy_backend::application::order_service::OrderService;
use twiggy_backend::application::profile_service::ProfileService;
use twiggy_backend::domain::chat::PromptContext;
use twiggy_backend::domain::order::PricingConfig;
use twiggy_backend::domain::user::User;
use twiggy_backend::infrastructure::config::AppConfig;
use twiggy_backend::infrastructure::context::ContextService;
use twiggy_backend::infrastructure::db;
use twiggy_backend::infrastructure::llm::OpenAiCompatClient;
use twiggy_backend::infrastructure::metrics::{Metrics, spawn_resource_sampler};
use twiggy_backend::infrastructure::order_bus::OrderEventBus;
use twiggy_backend::infrastructure::postgres::cart_repo::PgCartRepository;
use twiggy_backend::infrastructure::postgres::catalog_repo::PgCatalogRepository;
use twiggy_backend::infrastructure::postgres::chat_repo::PgChatRepository;
use twiggy_backend::infrastructure::postgres::order_repo::PgOrderRepository;
use twiggy_backend::infrastructure::postgres::user_repo::PgUserRepository;
use twiggy_backend::infrastructure::security::Argon2PasswordHasher;
use twiggy_backend::infrastructure::simulator::spawn_order_simulator;

#[tokio::main]
async fn main() {
    // Load local `.env` from cwd or repo root without failing if absent in production.
    let _ = dotenvy::dotenv();
    let _ = dotenvy::from_filename("../.env");

    let config = match AppConfig::from_env() {
        Ok(cfg) => cfg,
        Err(err) => {
            eprintln!("Configuration error: {err}");
            std::process::exit(1);
        }
    };

    init_tracing(config.log_json);

    let pool = match db::create_pool(&config).await {
        Ok(pool) => pool,
        Err(err) => {
            error!(error = %err, "failed to connect to PostgreSQL");
            std::process::exit(1);
        }
    };

    let metrics = match Metrics::new(config.db_max_connections) {
        Ok(m) => Arc::new(m),
        Err(err) => {
            error!(error = %err, "failed to initialize Prometheus metrics");
            std::process::exit(1);
        }
    };

    let user_repo = Arc::new(PgUserRepository::new(pool.clone(), metrics.clone()));
    let catalog_repo = Arc::new(PgCatalogRepository::new(pool.clone(), metrics.clone()));
    let cart_repo = Arc::new(PgCartRepository::new(pool.clone(), metrics.clone()));
    let order_repo = Arc::new(PgOrderRepository::new(pool.clone(), metrics.clone()));
    let chat_repo = Arc::new(PgChatRepository::new(pool.clone(), metrics.clone()));
    let hasher = Arc::new(Argon2PasswordHasher);

    let llm_configured = !config.llm.providers.is_empty();
    let llm_providers: Vec<String> = config
        .llm
        .providers
        .iter()
        .map(|p| format!("{}({})", p.name, p.model))
        .collect();
    let llm_client = match OpenAiCompatClient::new(config.llm.clone()) {
        Ok(client) => Arc::new(client),
        Err(err) => {
            error!(error = %err, "failed to initialize LLM HTTP client");
            std::process::exit(1);
        }
    };

    let profile_service = ProfileService::new(user_repo.clone());
    let catalog_service = CatalogService::new(catalog_repo);
    let cart_service = CartService::new(cart_repo, config.pricing);
    let order_bus = OrderEventBus::new();
    let simulator_wake = Arc::new(Notify::new());
    let context_service = ContextService::new();
    let order_service = OrderService::new(
        order_repo,
        config.pricing,
        config.confirmation_ttl_secs,
        config.simulator_step_ms,
    )
    .with_event_bus(order_bus.clone())
    .with_simulator_wake(simulator_wake.clone());
    let mcp_executor = Arc::new(McpToolExecutor::new(McpServices {
        catalog_service: catalog_service.clone(),
        cart_service: cart_service.clone(),
        order_service: order_service.clone(),
        profile_service: profile_service.clone(),
    }));
    let prompt_provider = Arc::new(AppPromptContextProvider {
        order_service: order_service.clone(),
        context_service: context_service.clone(),
        pricing: config.pricing,
    });
    let chat_service = ChatService::new(
        chat_repo,
        llm_client,
        mcp_executor,
        ChatServiceConfig {
            max_tool_iterations: config.llm.max_tool_iterations,
            max_history_messages: config.llm.max_history_messages,
            max_message_chars: config.llm.max_message_chars,
            stream_timeout_secs: config.llm.stream_timeout_secs,
        },
    )
    .with_prompt_context(prompt_provider);

    let state = AppState {
        pool: pool.clone(),
        metrics: metrics.clone(),
        order_bus: order_bus.clone(),
        context_service,
        auth_service: AuthService::new(
            user_repo,
            hasher,
            config.token_ttl_hours,
            config.eval_token_enabled,
        ),
        profile_service,
        catalog_service,
        cart_service,
        order_service,
        chat_service,
        concurrency_limiter: Arc::new(Semaphore::new(config.max_concurrent_requests.max(1))),
        request_timeout_ms: config.request_timeout_ms,
        max_body_bytes: config.max_body_bytes,
        cors_origins: config.cors_origins.clone(),
    };

    let (shutdown_tx, shutdown_rx) = watch::channel(false);
    let sampler_handle = spawn_resource_sampler(metrics.clone(), pool.clone(), shutdown_rx.clone());
    let simulator_handle = if config.simulator_enabled {
        Some(spawn_order_simulator(
            pool.clone(),
            metrics,
            order_bus,
            simulator_wake,
            config.simulator_poll_ms,
            config.simulator_step_ms,
            shutdown_rx,
        ))
    } else {
        None
    };

    let listener = match tokio::net::TcpListener::bind(config.bind_addr).await {
        Ok(l) => l,
        Err(err) => {
            error!(error = %err, addr = %config.bind_addr, "failed to bind TCP listener");
            std::process::exit(1);
        }
    };

    info!(
        addr = %config.bind_addr,
        db_max_connections = config.db_max_connections,
        eval_token_enabled = config.eval_token_enabled,
        simulator_enabled = config.simulator_enabled,
        llm_configured = llm_configured,
        llm_providers = ?llm_providers,
        "twiggy backend listening"
    );

    let router = build_router(state);
    if let Err(err) = axum::serve(listener, router)
        .with_graceful_shutdown(shutdown_signal(shutdown_tx))
        .await
    {
        error!(error = %err, "HTTP server exited with error");
    }

    let _ = sampler_handle.await;
    if let Some(handle) = simulator_handle {
        let _ = handle.await;
    }
    pool.close().await;
    info!("twiggy backend stopped cleanly");
}

fn init_tracing(json: bool) {
    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("info,sqlx::query=warn,tower_http=info"));
    if json {
        tracing_subscriber::fmt()
            .with_env_filter(filter)
            .json()
            .with_current_span(false)
            .init();
    } else {
        tracing_subscriber::fmt().with_env_filter(filter).init();
    }
}

async fn shutdown_signal(shutdown_tx: watch::Sender<bool>) {
    let ctrl_c = async {
        if let Err(err) = tokio::signal::ctrl_c().await {
            error!(error = %err, "failed to install Ctrl+C handler");
        }
    };

    #[cfg(unix)]
    let terminate = async {
        if let Ok(mut sig) =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
        {
            sig.recv().await;
        }
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {}
        _ = terminate => {}
    }

    info!("shutdown signal received");
    let _ = shutdown_tx.send(true);
}

struct AppPromptContextProvider {
    order_service: OrderService,
    context_service: ContextService,
    pricing: PricingConfig,
}

#[async_trait::async_trait]
impl PromptContextProvider for AppPromptContextProvider {
    async fn build_context(&self, user: &User) -> PromptContext {
        let pricing_note = format!(
            "Delivery fee is ₹{} on subtotals under ₹{} (free at ₹{}+), tax {:.1}%. Always check total_inr (subtotal + fee + tax) against any budget.",
            self.pricing.delivery_fee_inr,
            self.pricing.free_delivery_min_inr,
            self.pricing.free_delivery_min_inr,
            self.pricing.tax_rate_bps as f64 / 100.0
        );

        let meal_ctx = self.context_service.get_context(&user.city).await;
        let favorites_note = match self.order_service.get_favorites(user, 5).await {
            Ok(favs) if !favs.is_empty() => {
                let items: Vec<String> = favs
                    .into_iter()
                    .map(|f| {
                        let flag = if f.compatible_with_profile {
                            "safe"
                        } else {
                            "currently blocked"
                        };
                        format!(
                            "{} ({}, ₹{}, {}, ordered {}x)",
                            f.dish_name, f.restaurant_name, f.price_inr, flag, f.order_count
                        )
                    })
                    .collect();
                Some(items.join("; "))
            }
            _ => None,
        };

        PromptContext {
            pricing_note: Some(pricing_note),
            context_note: Some(meal_ctx.prompt_summary()),
            favorites_note,
        }
    }
}
