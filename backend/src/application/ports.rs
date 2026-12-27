//! Narrow repository and security ports used by application services.

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use serde_json::Value;
use tokio::sync::{mpsc, watch};
use uuid::Uuid;

use crate::domain::catalog::{
    Dish, DishSearchFilter, DishSearchRow, MenuFilter, Restaurant, RestaurantSearchFilter,
};
use crate::domain::chat::{
    AgentPlan, ChatMessage, ChatMessageStatus, ChatRole, ConversationDetail, ConversationSummary,
    ToolCall,
};
use crate::domain::errors::DomainError;
use crate::domain::order::{CartView, FavoriteDish, Order, OrderPreview, PricingConfig};
use crate::domain::user::{Diet, User, UserCredentials};

/// Parameters for creating a new user account (real signup or ephemeral eval user).
#[derive(Debug, Clone)]
pub struct NewUserParams {
    pub id: Uuid,
    pub email: Option<String>,
    pub password_hash: Option<String>,
    pub name: String,
    pub is_eval_user: bool,
    pub address: String,
    pub city: String,
    pub lat: f64,
    pub lng: f64,
    pub diet: Diet,
    pub allergens: Vec<String>,
    pub default_budget: Option<i32>,
}

/// Parameters for updating mutable user profile fields.
#[derive(Debug, Clone)]
pub struct ProfileUpdateParams {
    pub name: Option<String>,
    pub address: Option<String>,
    pub city: Option<String>,
    pub lat: Option<f64>,
    pub lng: Option<f64>,
    pub diet: Option<Diet>,
    pub allergens: Option<Vec<String>>,
    /// Outer `Option` controls whether to update; inner `Option` allows clearing.
    pub default_budget: Option<Option<i32>>,
}

#[derive(Debug, Clone)]
pub struct PlaceOrderParams {
    pub user: User,
    pub confirmation_id: Uuid,
    pub high_value_confirmed: bool,
    pub idempotency_key: Option<String>,
    pub pricing: PricingConfig,
    pub simulator_step_ms: u64,
}

#[async_trait]
pub trait PasswordHasher: Send + Sync {
    async fn hash_password(&self, password: String) -> Result<String, DomainError>;
    async fn verify_password(&self, password: String, hash: String) -> Result<bool, DomainError>;
}

#[async_trait]
pub trait UserRepository: Send + Sync {
    async fn create_user_with_token(
        &self,
        user: NewUserParams,
        token_hash: String,
        token_expires_at: DateTime<Utc>,
    ) -> Result<User, DomainError>;

    async fn find_credentials_by_email(
        &self,
        email: &str,
    ) -> Result<Option<UserCredentials>, DomainError>;

    async fn create_token(
        &self,
        user_id: Uuid,
        token_hash: String,
        expires_at: DateTime<Utc>,
    ) -> Result<(), DomainError>;

    async fn find_user_by_token_hash(&self, token_hash: &str) -> Result<Option<User>, DomainError>;

    async fn find_user_by_id(&self, user_id: Uuid) -> Result<Option<User>, DomainError>;

    async fn update_profile(
        &self,
        user_id: Uuid,
        update: ProfileUpdateParams,
    ) -> Result<User, DomainError>;
}

#[async_trait]
pub trait CatalogRepository: Send + Sync {
    async fn search_restaurants(
        &self,
        filter: &RestaurantSearchFilter,
    ) -> Result<Vec<Restaurant>, DomainError>;

    async fn get_restaurant(&self, restaurant_id: &str) -> Result<Option<Restaurant>, DomainError>;

    async fn get_menu(
        &self,
        restaurant_id: &str,
        filter: &MenuFilter,
        user_diet: Option<Diet>,
        user_allergens: &[String],
    ) -> Result<Vec<Dish>, DomainError>;

    async fn search_dishes(
        &self,
        filter: &DishSearchFilter,
        user_diet: Option<Diet>,
        excluded_allergens: &[String],
    ) -> Result<Vec<DishSearchRow>, DomainError>;
}

#[async_trait]
pub trait CartRepository: Send + Sync {
    async fn get_cart(&self, user: &User, pricing: PricingConfig) -> Result<CartView, DomainError>;

    async fn add_item(
        &self,
        user: &User,
        dish_id: &str,
        quantity: i32,
        pricing: PricingConfig,
    ) -> Result<CartView, DomainError>;

    async fn set_item_quantity(
        &self,
        user: &User,
        dish_id: &str,
        quantity: i32,
        pricing: PricingConfig,
    ) -> Result<CartView, DomainError>;

    async fn remove_item(
        &self,
        user: &User,
        dish_id: &str,
        pricing: PricingConfig,
    ) -> Result<CartView, DomainError>;

    async fn clear_cart(
        &self,
        user: &User,
        pricing: PricingConfig,
    ) -> Result<CartView, DomainError>;
}

#[async_trait]
pub trait OrderRepository: Send + Sync {
    async fn preview_order(
        &self,
        user: &User,
        pricing: PricingConfig,
        confirmation_ttl_secs: u64,
    ) -> Result<OrderPreview, DomainError>;

    async fn place_order(&self, params: PlaceOrderParams) -> Result<Order, DomainError>;

    async fn list_orders(
        &self,
        user_id: Uuid,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<Order>, DomainError>;

    async fn get_order(&self, user_id: Uuid, order_id: Uuid) -> Result<Order, DomainError>;

    async fn cancel_order(
        &self,
        user_id: Uuid,
        order_id: Uuid,
        reason: Option<String>,
    ) -> Result<Order, DomainError>;

    async fn get_favorites(
        &self,
        user: &User,
        limit: i64,
    ) -> Result<Vec<FavoriteDish>, DomainError>;
}

/// Parameters for persisting a new chat transcript message.
#[derive(Debug, Clone)]
pub struct NewChatMessageParams {
    pub id: Uuid,
    pub conversation_id: Uuid,
    pub role: ChatRole,
    pub content: Option<String>,
    pub tool_calls: Option<Vec<ToolCall>>,
    pub tool_call_id: Option<String>,
    pub tool_name: Option<String>,
    pub is_error: bool,
    pub plan_snapshot: Option<AgentPlan>,
    pub status: ChatMessageStatus,
    pub model: Option<String>,
    pub prompt_tokens: Option<i32>,
    pub completion_tokens: Option<i32>,
}

/// Message format passed to the OpenAI-compatible LLM client.
#[derive(Debug, Clone)]
pub struct LlmMessage {
    pub role: String,
    pub content: Option<String>,
    pub tool_calls: Option<Vec<ToolCall>>,
    pub tool_call_id: Option<String>,
    pub name: Option<String>,
}

#[derive(Debug, Clone)]
pub struct LlmChatRequest {
    pub messages: Vec<LlmMessage>,
    pub tools: Vec<Value>,
}

#[derive(Debug, Clone, Default)]
pub struct LlmUsage {
    pub prompt_tokens: Option<i32>,
    pub completion_tokens: Option<i32>,
}

#[derive(Debug, Clone)]
pub struct LlmChatResponse {
    pub content: String,
    pub tool_calls: Vec<ToolCall>,
    pub finish_reason: String,
    pub usage: LlmUsage,
    pub cancelled: bool,
    pub model: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ToolExecutionOutput {
    pub is_error: bool,
    pub payload: Value,
}

#[async_trait]
pub trait ChatRepository: Send + Sync {
    async fn create_conversation(
        &self,
        user_id: Uuid,
        title: &str,
        title_is_auto: bool,
    ) -> Result<ConversationSummary, DomainError>;

    async fn list_conversations(
        &self,
        user_id: Uuid,
        limit: i64,
        offset: i64,
    ) -> Result<Vec<ConversationSummary>, DomainError>;

    async fn get_conversation(
        &self,
        user_id: Uuid,
        conversation_id: Uuid,
    ) -> Result<ConversationDetail, DomainError>;

    /// Updates the title. When `only_if_auto` is true, skips the update if the user manually renamed it.
    async fn update_conversation_title(
        &self,
        user_id: Uuid,
        conversation_id: Uuid,
        title: &str,
        title_is_auto: bool,
        only_if_auto: bool,
    ) -> Result<Option<ConversationSummary>, DomainError>;

    async fn update_conversation_plan(
        &self,
        user_id: Uuid,
        conversation_id: Uuid,
        plan: &AgentPlan,
    ) -> Result<(), DomainError>;

    async fn delete_conversation(
        &self,
        user_id: Uuid,
        conversation_id: Uuid,
    ) -> Result<bool, DomainError>;

    async fn append_message(
        &self,
        params: NewChatMessageParams,
    ) -> Result<ChatMessage, DomainError>;
}

#[async_trait]
pub trait LlmClient: Send + Sync {
    fn is_configured(&self) -> bool;
    fn model_name(&self) -> &str;

    async fn stream_chat(
        &self,
        request: LlmChatRequest,
        delta_tx: mpsc::UnboundedSender<String>,
        cancel_rx: watch::Receiver<bool>,
    ) -> Result<LlmChatResponse, DomainError>;

    async fn generate_title(
        &self,
        user_message: &str,
        assistant_reply: &str,
    ) -> Result<String, DomainError>;
}

#[async_trait]
pub trait ToolExecutor: Send + Sync {
    /// Returns OpenAI function-calling tool definitions (MCP tools + internal `update_plan`).
    fn tool_definitions(&self) -> Vec<Value>;

    /// Executes an MCP tool on behalf of the authenticated user.
    async fn execute_tool(
        &self,
        user: &User,
        name: &str,
        arguments: Value,
    ) -> Result<ToolExecutionOutput, DomainError>;
}
