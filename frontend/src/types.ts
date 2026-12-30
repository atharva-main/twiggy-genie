export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type VegType = 'veg' | 'egg' | 'nonveg';
export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export const CITIES = [
  'Bengaluru',
  'Chennai',
  'Delhi',
  'Hyderabad',
  'Mumbai',
  'Pune',
] as const;

export const CUISINES = [
  'Biryani',
  'Chinese',
  'Desserts',
  'Healthy',
  'North Indian',
  'Seafood',
  'South Indian',
  'Street Food',
] as const;

export const DIETS: { value: Diet; label: string; hint: string }[] = [
  { value: 'veg', label: 'Veg', hint: 'Plant & dairy only' },
  { value: 'jain', label: 'Jain', hint: 'Jain-friendly veg only' },
  { value: 'eggetarian', label: 'Eggetarian', hint: 'Veg & egg' },
  { value: 'nonveg', label: 'Non-Veg', hint: 'All dishes allowed' },
];

export const ALLERGENS: { value: string; label: string }[] = [
  { value: 'dairy', label: 'Dairy' },
  { value: 'egg', label: 'Egg' },
  { value: 'gluten', label: 'Gluten' },
  { value: 'peanut', label: 'Peanut' },
  { value: 'shellfish', label: 'Shellfish' },
  { value: 'soy', label: 'Soy' },
  { value: 'tree_nut', label: 'Tree Nut' },
];

export const ORDER_STEPS: OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

export interface User {
  id: string;
  email: string | null;
  name: string;
  is_eval_user: boolean;
  address: string;
  city: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  default_budget: number | null;
  created_at: string;
  updated_at: string;
}

export interface AuthResponse {
  token: string;
  user: User;
}

export interface EvalTokenResponse {
  token: string;
}

export interface SignupPayload {
  email: string;
  password: string;
  name?: string;
  address?: string;
  city: string;
  diet: Diet;
  allergens: string[];
  default_budget?: number | null;
}

export interface EvalTokenPayload {
  diet: Diet;
  allergens: string[];
  city: string;
  budget?: number | null;
}

export interface UpdateProfilePayload {
  name?: string;
  address?: string;
  city?: string;
  lat?: number;
  lng?: number;
  diet?: Diet;
  allergens?: string[];
  default_budget?: number | null;
}

export interface RestaurantSummary {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
  min_price_inr?: number | null;
  max_price_inr?: number | null;
  avg_price_inr?: number | null;
  image_key?: string | null;
  distance_km: number | null;
  eta_minutes: number | null;
}

export interface RestaurantSearchParams {
  city?: string;
  cuisine?: string;
  query?: string;
  veg_only?: boolean;
  open_only?: boolean;
  min_rating?: number;
  max_price_band?: number;
  max_eta_minutes?: number;
  sort?: 'rating' | 'distance' | 'eta';
  limit?: number;
  offset?: number;
}

export interface MenuDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
  is_available: boolean;
  image_key?: string | null;
  compatible_with_profile: boolean;
  blocked_reasons: string[];
}

export interface MenuResponse {
  restaurant: RestaurantSummary;
  dishes: MenuDish[];
}

export interface MenuFilterParams {
  max_price?: number;
  min_spice?: number;
  max_spice?: number;
  jain_only?: boolean;
  veg_only?: boolean;
  safe_only?: boolean;
}

export interface CartRestaurantInfo {
  id: string;
  name: string;
  city: string;
  is_open: boolean;
  lat: number;
  lng: number;
  image_key?: string | null;
}

export interface CartItemDetail {
  dish_id: string;
  dish_name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  unit_price_inr: number;
  quantity: number;
  line_total_inr: number;
  prep_minutes: number;
  is_available: boolean;
  image_key?: string | null;
}

export interface CartView {
  restaurant: CartRestaurantInfo | null;
  items: CartItemDetail[];
  subtotal_inr: number;
  delivery_fee_inr: number;
  tax_inr: number;
  total_inr: number;
  eta_minutes: number | null;
  requires_high_value_reconfirm: boolean;
  version: number;
}

export interface OrderPreview {
  confirmation_id: string;
  expires_at: string;
  restaurant_id: string;
  restaurant_name: string;
  items: CartItemDetail[];
  subtotal_inr: number;
  delivery_fee_inr: number;
  tax_inr: number;
  total_inr: number;
  eta_minutes: number;
  delivery_address: string;
  requires_high_value_reconfirm: boolean;
  warnings: string[];
}

export interface OrderItem {
  dish_id: string;
  dish_name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  unit_price_inr: number;
  quantity: number;
  line_total_inr: number;
}

export interface OrderStatusEvent {
  from_status: OrderStatus | null;
  to_status: OrderStatus;
  note: string | null;
  created_at: string;
}

export interface Order {
  id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  status: OrderStatus;
  subtotal_inr: number;
  delivery_fee_inr: number;
  tax_inr: number;
  total_inr: number;
  eta_minutes: number;
  delivery_address: string;
  high_value_confirmed: boolean;
  cancel_reason: string | null;
  placed_at: string;
  updated_at: string;
  cancelled_at: string | null;
  delivered_at: string | null;
  items: OrderItem[];
  status_history: OrderStatusEvent[];
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
}

// --- Genie Chat & SSE (matches backend/src/domain/chat.rs) ---

export type PlanStepStatus = 'pending' | 'in_progress' | 'done' | 'skipped' | 'failed';

export interface PlanStep {
  id: string;
  title: string;
  status: PlanStepStatus;
}

export interface AgentPlan {
  goal: string;
  steps: PlanStep[];
}

export type ChatRole = 'user' | 'assistant' | 'tool';
export type ChatMessageStatus = 'completed' | 'cancelled' | 'error';

export interface ToolCallFunction {
  name: string;
  arguments: string;
}

export interface ToolCall {
  id: string;
  type: string;
  function: ToolCallFunction;
  extra_content?: Record<string, unknown>;
}

export interface ConversationSummary {
  id: string;
  title: string;
  title_is_auto: boolean;
  active_plan: AgentPlan | null;
  message_count: number;
  last_message_preview: string | null;
  created_at: string;
  updated_at: string;
}

export interface ChatMessage {
  id: string;
  seq: number;
  role: ChatRole;
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  tool_name?: string;
  is_error: boolean;
  plan_snapshot?: AgentPlan;
  status: ChatMessageStatus;
  model?: string;
  prompt_tokens?: number;
  completion_tokens?: number;
  created_at: string;
}

export interface ConversationDetail {
  id: string;
  title: string;
  title_is_auto: boolean;
  active_plan: AgentPlan | null;
  created_at: string;
  updated_at: string;
  messages: ChatMessage[];
}

export type ChatSseEvent =
  | {
      type: 'meta';
      conversation_id: string;
      user_message_id: string;
      turn_id: string;
    }
  | {
      type: 'plan';
      plan: AgentPlan;
    }
  | {
      type: 'tool_call';
      id: string;
      name: string;
      arguments: Record<string, unknown>;
    }
  | {
      type: 'tool_result';
      id: string;
      name: string;
      is_error: boolean;
      result: Record<string, unknown>;
    }
  | {
      type: 'delta';
      text: string;
    }
  | {
      type: 'title';
      title: string;
      auto_generated: boolean;
    }
  | {
      type: 'done';
      message_id: string | null;
      status: ChatMessageStatus;
      finish_reason: string;
      total_tool_calls: number;
      prompt_tokens: number | null;
      completion_tokens: number | null;
      latency_ms: number;
    }
  | {
      type: 'error';
      code: string;
      message: string;
      retryable?: boolean;
      retry_after_secs?: number;
    };

export type ChatMode = 'live' | 'sim';

export interface ToolTraceEntry {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  status: 'pending' | 'ok' | 'error';
  result?: Record<string, unknown>;
}

export interface ChatDisplayTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  plan?: AgentPlan | null;
  tools: ToolTraceEntry[];
  status: ChatMessageStatus | 'streaming';
  error?: import('./errors').UiError;
  simulated?: boolean;
  createdAt: string;
}

export interface FavoriteDish {
  dish_id: string;
  dish_name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  price_inr: number;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_is_open: boolean;
  order_count: number;
  last_ordered_at: string;
  compatible_with_profile: boolean;
  blocked_reasons: string[];
}

export interface WeatherInfo {
  temp_c: number;
  condition: string;
  is_rainy: boolean;
}

export interface MealContext {
  city: string;
  meal_slot: string;
  greeting: string;
  suggested_cuisines: string[];
  weather: WeatherInfo | null;
}

export interface OrderPushEvent {
  order_id: string;
  restaurant_name: string;
  from_status: OrderStatus | null;
  to_status: OrderStatus;
  note: string | null;
  updated_at: string;
}
