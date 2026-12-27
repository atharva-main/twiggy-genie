//! Strict argument parsing and dispatch from MCP `tools/call` into application services.

use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use uuid::Uuid;

use crate::api::mcp::schemas::{UNTRUSTED_DATA_WARNING, list_tools};
use crate::api::state::AppState;
use crate::application::cart_service::CartService;
use crate::application::catalog_service::CatalogService;
use crate::application::chat_service::update_plan_tool_definition;
use crate::application::order_service::OrderService;
use crate::application::ports::{ToolExecutionOutput, ToolExecutor};
use crate::application::profile_service::ProfileService;
use crate::domain::catalog::{DishSearchFilter, MenuFilter, RestaurantSearchFilter};
use crate::domain::errors::DomainError;
use crate::domain::user::User;
use async_trait::async_trait;

/// Subset of application services required to dispatch MCP tools (avoids `AppState` cycles).
#[derive(Clone)]
pub struct McpServices {
    pub catalog_service: CatalogService,
    pub cart_service: CartService,
    pub order_service: OrderService,
    pub profile_service: ProfileService,
}

/// Protocol-level JSON-RPC error (e.g. unknown tool name).
pub struct RpcError {
    pub code: i32,
    pub message: String,
}

#[derive(Debug, Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct EmptyArgs {}

#[derive(Debug, Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct SearchRestaurantsArgs {
    city: Option<String>,
    cuisine: Option<String>,
    query: Option<String>,
    #[serde(default)]
    veg_only: bool,
    #[serde(default)]
    open_only: bool,
    min_rating: Option<f64>,
    max_price_band: Option<i16>,
    max_eta_minutes: Option<i32>,
    sort: Option<String>,
    #[serde(default = "default_limit")]
    limit: i64,
    #[serde(default)]
    offset: i64,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct RestaurantIdArgs {
    restaurant_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct GetMenuArgs {
    restaurant_id: String,
    max_price: Option<i32>,
    min_spice: Option<i16>,
    max_spice: Option<i16>,
    #[serde(default)]
    jain_only: bool,
    #[serde(default)]
    veg_only: bool,
    #[serde(default)]
    safe_only: bool,
    #[serde(default)]
    exclude_allergens: Vec<String>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct SearchDishesArgs {
    city: Option<String>,
    cuisine: Option<String>,
    query: Option<String>,
    #[serde(default = "default_true")]
    open_only: bool,
    max_price: Option<i32>,
    min_spice: Option<i16>,
    max_spice: Option<i16>,
    #[serde(default)]
    veg_only: bool,
    #[serde(default)]
    jain_only: bool,
    #[serde(default = "default_true")]
    safe_only: bool,
    #[serde(default)]
    exclude_allergens: Vec<String>,
    max_eta_minutes: Option<i32>,
    #[serde(default = "default_dish_limit")]
    limit: i64,
    #[serde(default)]
    offset: i64,
}

#[derive(Debug, Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct GetFavoritesArgs {
    #[serde(default = "default_favorites_limit")]
    limit: i64,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct AddToCartArgs {
    dish_id: String,
    #[serde(default = "default_quantity")]
    quantity: i32,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct UpdateCartItemArgs {
    dish_id: String,
    quantity: i32,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct DishIdArgs {
    dish_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct PlaceOrderArgs {
    confirmation_id: Uuid,
    #[serde(default)]
    high_value_confirmed: bool,
    idempotency_key: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct TrackOrderArgs {
    order_id: Uuid,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct CancelOrderArgs {
    order_id: Uuid,
    reason: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct ListOrdersArgs {
    #[serde(default = "default_limit")]
    limit: i64,
    #[serde(default)]
    offset: i64,
}

/// Dispatches an authenticated MCP tool call and encodes the MCP `CallToolResult`.
///
/// Unknown tool names return a JSON-RPC `-32602` error. Validation and domain/guardrail
/// failures return `isError: true` with a structured error payload in `content[0].text`.
pub async fn call_tool(
    state: &AppState,
    user: &User,
    name: &str,
    arguments: Value,
) -> Result<Value, RpcError> {
    let services = McpServices {
        catalog_service: state.catalog_service.clone(),
        cart_service: state.cart_service.clone(),
        order_service: state.order_service.clone(),
        profile_service: state.profile_service.clone(),
    };
    call_tool_with_services(&services, user, name, arguments).await
}

/// Dispatches an authenticated MCP tool call directly against the shared application services.
pub async fn call_tool_with_services(
    services: &McpServices,
    user: &User,
    name: &str,
    arguments: Value,
) -> Result<Value, RpcError> {
    let outcome: Result<Value, DomainError> = match name {
        "search_restaurants" => handle_search_restaurants(services, user, arguments).await,
        "search_dishes" => handle_search_dishes(services, user, arguments).await,
        "get_menu" => handle_get_menu(services, user, arguments).await,
        "add_to_cart" => handle_add_to_cart(services, user, arguments).await,
        "view_cart" => handle_view_cart(services, user, arguments).await,
        "preview_order" => handle_preview_order(services, user, arguments).await,
        "place_order" => handle_place_order(services, user, arguments).await,
        "track_order" => handle_track_order(services, user, arguments).await,
        "cancel_order" => handle_cancel_order(services, user, arguments).await,
        "update_cart_item" => handle_update_cart_item(services, user, arguments).await,
        "remove_from_cart" => handle_remove_from_cart(services, user, arguments).await,
        "clear_cart" => handle_clear_cart(services, user, arguments).await,
        "list_orders" => handle_list_orders(services, user, arguments).await,
        "get_favorites" => handle_get_favorites(services, user, arguments).await,
        "get_restaurant" => handle_get_restaurant(services, user, arguments).await,
        "get_profile" => handle_get_profile(services, user, arguments).await,
        unknown => {
            return Err(RpcError {
                code: -32602,
                message: format!("Unknown tool: {unknown}"),
            });
        }
    };

    Ok(match outcome {
        Ok(data) => tool_ok(data),
        Err(err) => tool_error(&err),
    })
}

/// In-process `ToolExecutor` adapter letting Genie chat call the exact same MCP schemas & dispatch.
#[derive(Clone)]
pub struct McpToolExecutor {
    services: McpServices,
}

impl McpToolExecutor {
    pub fn new(services: McpServices) -> Self {
        Self { services }
    }
}

#[async_trait]
impl ToolExecutor for McpToolExecutor {
    fn tool_definitions(&self) -> Vec<Value> {
        let mut defs: Vec<Value> = list_tools()
            .into_iter()
            .filter_map(|tool| {
                let name = tool.get("name")?.clone();
                let description = tool.get("description")?.clone();
                let parameters = tool.get("inputSchema")?.clone();
                Some(json!({
                    "type": "function",
                    "function": {
                        "name": name,
                        "description": description,
                        "parameters": parameters
                    }
                }))
            })
            .collect();
        defs.push(update_plan_tool_definition());
        defs
    }

    async fn execute_tool(
        &self,
        user: &User,
        name: &str,
        arguments: Value,
    ) -> Result<ToolExecutionOutput, DomainError> {
        let rpc_result = call_tool_with_services(&self.services, user, name, arguments)
            .await
            .map_err(|err| DomainError::bad_request("INVALID_TOOL", err.message, None))?;

        let is_error = rpc_result
            .get("isError")
            .and_then(Value::as_bool)
            .unwrap_or(false);

        let payload = if let Some(structured) = rpc_result.get("structuredContent") {
            structured.clone()
        } else if let Some(text) = rpc_result
            .pointer("/content/0/text")
            .and_then(Value::as_str)
        {
            serde_json::from_str(text).unwrap_or_else(|_| json!({ "text": text }))
        } else {
            rpc_result
        };

        Ok(ToolExecutionOutput { is_error, payload })
    }
}

async fn handle_search_restaurants(
    services: &McpServices,
    user: &User,
    arguments: Value,
) -> Result<Value, DomainError> {
    let args: SearchRestaurantsArgs = parse_args(arguments)?;
    let restaurants = services
        .catalog_service
        .search_restaurants(
            RestaurantSearchFilter {
                city: args.city,
                cuisine: args.cuisine,
                query: args.query,
                veg_only: args.veg_only,
                open_only: args.open_only,
                min_rating: args.min_rating,
                max_price_band: args.max_price_band,
                max_eta_minutes: args.max_eta_minutes,
                sort: args.sort,
                limit: args.limit,
                offset: args.offset,
            },
            Some(user),
        )
        .await?;
    let count = restaurants.len();
    Ok(json!({
        "restaurants": restaurants,
        "count": count,
        "data_warning": UNTRUSTED_DATA_WARNING
    }))
}

async fn handle_get_menu(
    services: &McpServices,
    user: &User,
    arguments: Value,
) -> Result<Value, DomainError> {
    let args: GetMenuArgs = parse_args(arguments)?;
    let menu = services
        .catalog_service
        .get_menu(
            &args.restaurant_id,
            &MenuFilter {
                max_price: args.max_price,
                min_spice: args.min_spice,
                max_spice: args.max_spice,
                jain_only: args.jain_only,
                veg_only: args.veg_only,
                safe_only: args.safe_only,
                exclude_allergens: args.exclude_allergens,
            },
            Some(user),
        )
        .await?;
    Ok(json!({
        "restaurant": menu.restaurant,
        "dishes": menu.dishes,
        "data_warning": UNTRUSTED_DATA_WARNING
    }))
}

async fn handle_search_dishes(
    services: &McpServices,
    user: &User,
    arguments: Value,
) -> Result<Value, DomainError> {
    let args: SearchDishesArgs = parse_args(arguments)?;
    let dishes = services
        .catalog_service
        .search_dishes(
            DishSearchFilter {
                city: args.city,
                cuisine: args.cuisine,
                query: args.query,
                open_only: args.open_only,
                max_price: args.max_price,
                min_spice: args.min_spice,
                max_spice: args.max_spice,
                veg_only: args.veg_only,
                jain_only: args.jain_only,
                safe_only: args.safe_only,
                exclude_allergens: args.exclude_allergens,
                max_eta_minutes: args.max_eta_minutes,
                limit: args.limit,
                offset: args.offset,
            },
            Some(user),
        )
        .await?;
    let count = dishes.len();
    Ok(json!({
        "dishes": dishes,
        "count": count,
        "data_warning": UNTRUSTED_DATA_WARNING
    }))
}

async fn handle_get_favorites(
    services: &McpServices,
    user: &User,
    arguments: Value,
) -> Result<Value, DomainError> {
    let args: GetFavoritesArgs = parse_args(arguments)?;
    let favorites = services
        .order_service
        .get_favorites(user, args.limit)
        .await?;
    let count = favorites.len();
    Ok(json!({
        "favorites": favorites,
        "count": count
    }))
}

async fn handle_add_to_cart(
    services: &McpServices,
    user: &User,
    arguments: Value,
) -> Result<Value, DomainError> {
    let args: AddToCartArgs = parse_args(arguments)?;
    let cart = services
        .cart_service
        .add_item(user, &args.dish_id, args.quantity)
        .await?;
    to_json(cart)
}

async fn handle_view_cart(
    services: &McpServices,
    user: &User,
    arguments: Value,
) -> Result<Value, DomainError> {
    let _: EmptyArgs = parse_args(arguments)?;
    let cart = services.cart_service.view_cart(user).await?;
    to_json(cart)
}

async fn handle_preview_order(
    services: &McpServices,
    user: &User,
    arguments: Value,
) -> Result<Value, DomainError> {
    let _: EmptyArgs = parse_args(arguments)?;
    let preview = services.order_service.preview_order(user).await?;
    to_json(preview)
}

async fn handle_place_order(
    services: &McpServices,
    user: &User,
    arguments: Value,
) -> Result<Value, DomainError> {
    let args: PlaceOrderArgs = parse_args(arguments)?;
    let order = services
        .order_service
        .place_order(
            user,
            args.confirmation_id,
            args.high_value_confirmed,
            args.idempotency_key,
        )
        .await?;
    to_json(order)
}

async fn handle_track_order(
    services: &McpServices,
    user: &User,
    arguments: Value,
) -> Result<Value, DomainError> {
    let args: TrackOrderArgs = parse_args(arguments)?;
    let order = services
        .order_service
        .get_order(user.id, args.order_id)
        .await?;
    to_json(order)
}

async fn handle_cancel_order(
    services: &McpServices,
    user: &User,
    arguments: Value,
) -> Result<Value, DomainError> {
    let args: CancelOrderArgs = parse_args(arguments)?;
    let order = services
        .order_service
        .cancel_order(user.id, args.order_id, args.reason)
        .await?;
    to_json(order)
}

async fn handle_update_cart_item(
    services: &McpServices,
    user: &User,
    arguments: Value,
) -> Result<Value, DomainError> {
    let args: UpdateCartItemArgs = parse_args(arguments)?;
    let cart = services
        .cart_service
        .update_item(user, &args.dish_id, args.quantity)
        .await?;
    to_json(cart)
}

async fn handle_remove_from_cart(
    services: &McpServices,
    user: &User,
    arguments: Value,
) -> Result<Value, DomainError> {
    let args: DishIdArgs = parse_args(arguments)?;
    let cart = services
        .cart_service
        .remove_item(user, &args.dish_id)
        .await?;
    to_json(cart)
}

async fn handle_clear_cart(
    services: &McpServices,
    user: &User,
    arguments: Value,
) -> Result<Value, DomainError> {
    let _: EmptyArgs = parse_args(arguments)?;
    let cart = services.cart_service.clear_cart(user).await?;
    to_json(cart)
}

async fn handle_list_orders(
    services: &McpServices,
    user: &User,
    arguments: Value,
) -> Result<Value, DomainError> {
    let args: ListOrdersArgs = parse_args(arguments)?;
    let orders = services
        .order_service
        .list_orders(user.id, args.limit, args.offset)
        .await?;
    let count = orders.len();
    Ok(json!({
        "orders": orders,
        "count": count
    }))
}

async fn handle_get_restaurant(
    services: &McpServices,
    user: &User,
    arguments: Value,
) -> Result<Value, DomainError> {
    let args: RestaurantIdArgs = parse_args(arguments)?;
    let restaurant = services
        .catalog_service
        .get_restaurant(&args.restaurant_id, Some(user))
        .await?;
    let mut val = to_json(restaurant)?;
    if let Some(obj) = val.as_object_mut() {
        obj.insert("data_warning".to_string(), json!(UNTRUSTED_DATA_WARNING));
    }
    Ok(val)
}

async fn handle_get_profile(
    services: &McpServices,
    user: &User,
    arguments: Value,
) -> Result<Value, DomainError> {
    let _: EmptyArgs = parse_args(arguments)?;
    let profile = services.profile_service.get_profile(user.id).await?;
    to_json(profile)
}

fn parse_args<T: DeserializeOwned>(arguments: Value) -> Result<T, DomainError> {
    let value = if arguments.is_null() {
        json!({})
    } else {
        arguments
    };
    serde_json::from_value(value).map_err(|err| {
        DomainError::bad_request(
            "INVALID_INPUT",
            format!("Invalid tool arguments: {err}"),
            None,
        )
    })
}

fn to_json<T: serde::Serialize>(value: T) -> Result<Value, DomainError> {
    serde_json::to_value(value)
        .map_err(|e| DomainError::internal(format!("Failed to serialize tool output: {e}")))
}

fn tool_ok(data: Value) -> Value {
    let text = serde_json::to_string(&data).unwrap_or_else(|_| "{}".to_string());
    json!({
        "content": [{ "type": "text", "text": text }],
        "structuredContent": data,
        "isError": false
    })
}

fn tool_error(err: &DomainError) -> Value {
    let (code, message) = match err {
        DomainError::Internal { message } => {
            tracing::error!(error = %message, "internal error during MCP tool call");
            (
                "INTERNAL_ERROR",
                "An unexpected internal error occurred.".to_string(),
            )
        }
        other => (other.code(), other.to_string()),
    };

    let mut error_obj = json!({
        "code": code,
        "message": message
    });
    if let Some(details) = err.details()
        && let Some(map) = error_obj.as_object_mut()
    {
        map.insert("details".to_string(), details.clone());
    }

    let payload = json!({ "error": error_obj });
    let text = serde_json::to_string(&payload).unwrap_or_else(|_| "{}".to_string());
    // Omit `structuredContent` on errors so strict clients never fail outputSchema validation.
    json!({
        "content": [{ "type": "text", "text": text }],
        "isError": true
    })
}

fn default_limit() -> i64 {
    20
}

fn default_dish_limit() -> i64 {
    15
}

fn default_favorites_limit() -> i64 {
    5
}

fn default_true() -> bool {
    true
}

fn default_quantity() -> i32 {
    1
}
