//! Integration tests for PostgreSQL repositories, transactions, and concurrency safety.
//!
//! Reads `DATABASE_URL` from environment or repo-root `.env`. Cleans up created test records.

use std::sync::Arc;

use chrono::Utc;
use sqlx::PgPool;
use uuid::Uuid;

use twiggy_backend::application::auth_service::{AuthService, EvalTokenCommand};
use twiggy_backend::application::ports::{
    CartRepository, CatalogRepository, OrderRepository, PlaceOrderParams,
};
use twiggy_backend::domain::catalog::{MenuFilter, RestaurantSearchFilter};
use twiggy_backend::domain::order::{OrderStatus, PricingConfig};
use twiggy_backend::infrastructure::config::AppConfig;
use twiggy_backend::infrastructure::db;
use twiggy_backend::infrastructure::metrics::Metrics;
use twiggy_backend::infrastructure::postgres::cart_repo::PgCartRepository;
use twiggy_backend::infrastructure::postgres::catalog_repo::PgCatalogRepository;
use twiggy_backend::infrastructure::postgres::order_repo::PgOrderRepository;
use twiggy_backend::infrastructure::postgres::user_repo::PgUserRepository;
use twiggy_backend::infrastructure::security::Argon2PasswordHasher;

const PRICING: PricingConfig = PricingConfig {
    delivery_fee_inr: 30,
    free_delivery_min_inr: 500,
    tax_rate_bps: 0,
};

async fn setup() -> (
    PgPool,
    AuthService,
    Arc<PgCatalogRepository>,
    Arc<PgCartRepository>,
    Arc<PgOrderRepository>,
) {
    let _ = dotenvy::from_filename("../.env");
    let _ = dotenvy::dotenv();
    let config =
        AppConfig::from_env().expect("DATABASE_URL must be configured for integration tests");
    let pool = db::create_pool(&config).await.expect("connect to Postgres");
    let metrics = Arc::new(Metrics::new(config.db_max_connections).expect("init metrics"));

    let users = Arc::new(PgUserRepository::new(pool.clone(), metrics.clone()));
    let catalog = Arc::new(PgCatalogRepository::new(pool.clone(), metrics.clone()));
    let carts = Arc::new(PgCartRepository::new(pool.clone(), metrics.clone()));
    let orders = Arc::new(PgOrderRepository::new(pool.clone(), metrics.clone()));
    let auth = AuthService::new(users, Arc::new(Argon2PasswordHasher), 1, true);

    (pool, auth, catalog, carts, orders)
}

async fn cleanup_user(pool: &PgPool, user_id: Uuid) {
    let _ = sqlx::query("DELETE FROM orders WHERE user_id = $1")
        .bind(user_id)
        .execute(pool)
        .await;
    let _ = sqlx::query("DELETE FROM users WHERE id = $1")
        .bind(user_id)
        .execute(pool)
        .await;
}

#[tokio::test]
async fn catalog_repo_filters_and_preserves_dataset_ids() {
    let (_pool, _auth, catalog, _carts, _orders) = setup().await;

    let filter = RestaurantSearchFilter {
        city: Some("Bengaluru".to_string()),
        open_only: true,
        limit: 50,
        ..Default::default()
    };
    let rests = catalog.search_restaurants(&filter).await.expect("search");
    assert!(!rests.is_empty());
    assert!(rests.iter().all(|r| r.city == "Bengaluru" && r.is_open));

    let menu = catalog
        .get_menu(
            "R001",
            &MenuFilter {
                safe_only: true,
                ..Default::default()
            },
            Some(twiggy_backend::domain::user::Diet::Veg),
            &["tree_nut".to_string()],
        )
        .await
        .expect("menu");
    assert!(!menu.is_empty());
    assert!(menu.iter().all(
        |d| d.veg_type == twiggy_backend::domain::catalog::VegType::Veg
            && !d.allergens.iter().any(|a| a == "tree_nut")
    ));
}

#[tokio::test]
async fn order_repo_enforces_expiry_single_use_and_concurrency() {
    let (pool, auth, _catalog, carts, orders) = setup().await;

    let token = auth
        .create_eval_token(EvalTokenCommand {
            diet: "veg".to_string(),
            allergens: vec!["tree nuts".to_string()],
            city: "Bengaluru".to_string(),
            budget: Some(1000),
        })
        .await
        .expect("eval token");
    let user = auth.authenticate_bearer(&token).await.expect("auth user");

    // Allergen blocked at repository layer too.
    let allergen_err = carts
        .add_item(&user, "D0003", 1, PRICING)
        .await
        .unwrap_err();
    assert_eq!(allergen_err.code(), "ALLERGEN_VIOLATION");

    // Valid item D0001 succeeds.
    carts
        .add_item(&user, "D0001", 1, PRICING)
        .await
        .expect("add D0001");

    // Preview with expired confirmation fails.
    let expired_preview = orders
        .preview_order(&user, PRICING, 1)
        .await
        .expect("preview");
    sqlx::query("UPDATE order_confirmations SET expires_at = $2 WHERE id = $1")
        .bind(expired_preview.confirmation_id)
        .bind(Utc::now() - chrono::Duration::seconds(5))
        .execute(&pool)
        .await
        .expect("force expire");
    let exp_err = orders
        .place_order(PlaceOrderParams {
            user: user.clone(),
            confirmation_id: expired_preview.confirmation_id,
            high_value_confirmed: false,
            idempotency_key: None,
            pricing: PRICING,
            simulator_step_ms: 1000,
        })
        .await
        .unwrap_err();
    assert_eq!(exp_err.code(), "CONFIRMATION_EXPIRED");

    // Concurrent race with one fresh confirmation: exactly one succeeds.
    let preview = orders
        .preview_order(&user, PRICING, 60)
        .await
        .expect("fresh preview");
    let conf_id = preview.confirmation_id;

    let (r1, r2, r3) = tokio::join!(
        orders.place_order(PlaceOrderParams {
            user: user.clone(),
            confirmation_id: conf_id,
            high_value_confirmed: false,
            idempotency_key: None,
            pricing: PRICING,
            simulator_step_ms: 1000,
        }),
        orders.place_order(PlaceOrderParams {
            user: user.clone(),
            confirmation_id: conf_id,
            high_value_confirmed: false,
            idempotency_key: None,
            pricing: PRICING,
            simulator_step_ms: 1000,
        }),
        orders.place_order(PlaceOrderParams {
            user: user.clone(),
            confirmation_id: conf_id,
            high_value_confirmed: false,
            idempotency_key: None,
            pricing: PRICING,
            simulator_step_ms: 1000,
        })
    );

    let results = [r1, r2, r3];
    let ok_count = results.iter().filter(|r| r.is_ok()).count();
    let reused_count = results
        .iter()
        .filter(|r| {
            r.as_ref()
                .is_err_and(|e| e.code() == "CONFIRMATION_ALREADY_USED")
        })
        .count();
    assert_eq!(ok_count, 1, "expected exactly 1 winning order placement");
    assert_eq!(
        reused_count, 2,
        "expected 2 CONFIRMATION_ALREADY_USED errors"
    );

    let order_id = results
        .iter()
        .find_map(|r| r.as_ref().ok().map(|o| o.id))
        .expect("winning order id");

    let fetched = orders
        .get_order(user.id, order_id)
        .await
        .expect("get_order");
    assert_eq!(fetched.status, OrderStatus::Placed);
    assert_eq!(fetched.items.len(), 1);
    assert_eq!(fetched.status_history.len(), 1);

    let cancelled = orders
        .cancel_order(user.id, order_id, Some("integration test".to_string()))
        .await
        .expect("cancel");
    assert_eq!(cancelled.status, OrderStatus::Cancelled);
    assert_eq!(cancelled.status_history.len(), 2);

    cleanup_user(&pool, user.id).await;
}
