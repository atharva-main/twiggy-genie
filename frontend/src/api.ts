import type {
  ApiErrorBody,
  AuthResponse,
  CartView,
  ChatSseEvent,
  ConversationDetail,
  ConversationSummary,
  EvalTokenPayload,
  EvalTokenResponse,
  FavoriteDish,
  MealContext,
  MenuFilterParams,
  MenuResponse,
  Order,
  OrderPreview,
  OrderPushEvent,
  RestaurantSearchParams,
  RestaurantSummary,
  SignupPayload,
  UpdateProfilePayload,
  User,
} from './types';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');
const TOKEN_KEY = 'twiggy_token';

export class ApiRequestError extends Error {
  status: number;
  code: string;
  details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(TOKEN_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // Ignore storage errors (private mode, quota, etc.)
  }
}

let onUnauthorizedHandler: (() => void) | null = null;

export function setOnUnauthorized(handler: (() => void) | null): void {
  onUnauthorizedHandler = handler;
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  token?: string | null;
  headers?: Record<string, string>;
  skipAuthRedirect?: boolean;
}

function createNetworkError(): ApiRequestError {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return new ApiRequestError(
      0,
      'OFFLINE',
      "You're offline. Check your internet connection and try again.",
    );
  }
  return new ApiRequestError(
    0,
    'NETWORK_ERROR',
    "Couldn't reach Twiggy right now. Please check your connection and try again.",
  );
}

function parseRetryAfterHeader(res: Response): number | undefined {
  const raw = res.headers.get('retry-after');
  if (!raw) return undefined;
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return undefined;
  return Math.min(parsed, 3600);
}

function mergeRetryDetails(
  res: Response,
  details?: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (details && typeof details.retry_after_secs === 'number') {
    return details;
  }
  const headerSecs = parseRetryAfterHeader(res);
  if (headerSecs === undefined) return details;
  return { ...(details ?? {}), retry_after_secs: headerSecs };
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, headers = {}, skipAuthRedirect = false } = options;
  const token = options.token !== undefined ? options.token : getStoredToken();

  const reqHeaders: Record<string, string> = {
    Accept: 'application/json',
    ...headers,
  };
  if (token) {
    reqHeaders.Authorization = `Bearer ${token}`;
  }
  if (body !== undefined) {
    reqHeaders['Content-Type'] = 'application/json';
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers: reqHeaders,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw createNetworkError();
  }

  if (!res.ok) {
    let code = `HTTP_${res.status}`;
    let message =
      res.status === 429
        ? 'Too many requests right now. Please wait a moment and try again.'
        : res.status >= 500
          ? 'Twiggy ran into a temporary issue. Please try again.'
          : res.statusText || 'Request failed. Please try again.';
    let details: Record<string, unknown> | undefined;

    try {
      const data = (await res.json()) as Partial<ApiErrorBody>;
      if (data.error) {
        code = data.error.code || code;
        message = data.error.message || message;
        details = data.error.details;
      }
    } catch {
      // Non-JSON error body
    }

    details = mergeRetryDetails(res, details);

    if (res.status === 401 && !skipAuthRedirect && onUnauthorizedHandler) {
      onUnauthorizedHandler();
    }
    throw new ApiRequestError(res.status, code, message, details);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

function toQueryString(params: Record<string, string | number | boolean | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === '' || v === false) continue;
    sp.set(k, String(v));
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

export const api = {
  // Auth & Eval
  signup: (payload: SignupPayload) =>
    request<AuthResponse>('/api/auth/signup', {
      method: 'POST',
      body: payload,
      token: null,
      skipAuthRedirect: true,
    }),

  login: (email: string, password: string) =>
    request<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      token: null,
      skipAuthRedirect: true,
    }),

  createEvalToken: (payload: EvalTokenPayload) =>
    request<EvalTokenResponse>('/api/eval/token', {
      method: 'POST',
      body: payload,
      token: null,
      skipAuthRedirect: true,
    }),

  // Profile
  getProfile: (token?: string) =>
    request<User>('/api/profile', token ? { token } : undefined),

  updateProfile: (payload: UpdateProfilePayload) =>
    request<User>('/api/profile', { method: 'PATCH', body: payload }),

  // Catalog
  searchRestaurants: (params: RestaurantSearchParams) => {
    const qs = toQueryString({
      city: params.city,
      cuisine: params.cuisine,
      query: params.query,
      veg_only: params.veg_only,
      open_only: params.open_only,
      min_rating: params.min_rating,
      max_price_band: params.max_price_band,
      max_eta_minutes: params.max_eta_minutes,
      sort: params.sort,
      limit: params.limit,
      offset: params.offset,
    });
    return request<RestaurantSummary[]>(`/api/restaurants${qs}`);
  },

  getMenu: (restaurantId: string, filters: MenuFilterParams = {}) => {
    const qs = toQueryString({
      max_price: filters.max_price,
      min_spice: filters.min_spice,
      max_spice: filters.max_spice,
      jain_only: filters.jain_only,
      veg_only: filters.veg_only,
      safe_only: filters.safe_only,
    });
    return request<MenuResponse>(
      `/api/restaurants/${encodeURIComponent(restaurantId)}/menu${qs}`,
    );
  },

  // Cart
  getCart: () => request<CartView>('/api/cart'),

  addCartItem: (dishId: string, quantity = 1) =>
    request<CartView>('/api/cart/items', {
      method: 'POST',
      body: { dish_id: dishId, quantity },
    }),

  updateCartItem: (dishId: string, quantity: number) =>
    request<CartView>(`/api/cart/items/${encodeURIComponent(dishId)}`, {
      method: 'PATCH',
      body: { quantity },
    }),

  removeCartItem: (dishId: string) =>
    request<CartView>(`/api/cart/items/${encodeURIComponent(dishId)}`, {
      method: 'DELETE',
    }),

  clearCart: () => request<CartView>('/api/cart', { method: 'DELETE' }),

  // Orders
  previewOrder: () =>
    request<OrderPreview>('/api/orders/preview', { method: 'POST' }),

  placeOrder: (
    confirmationId: string,
    highValueConfirmed: boolean,
    idempotencyKey: string,
  ) =>
    request<Order>('/api/orders', {
      method: 'POST',
      body: {
        confirmation_id: confirmationId,
        high_value_confirmed: highValueConfirmed,
      },
      headers: { 'Idempotency-Key': idempotencyKey },
    }),

  listOrders: (limit = 30, offset = 0) =>
    request<Order[]>(`/api/orders?limit=${limit}&offset=${offset}`),

  getOrder: (orderId: string) =>
    request<Order>(`/api/orders/${encodeURIComponent(orderId)}`),

  cancelOrder: (orderId: string, reason?: string) =>
    request<Order>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: 'POST',
      body: reason && reason.trim() ? { reason: reason.trim() } : {},
    }),

  // G2 Preference Memory & Time/Weather Context
  getFavorites: (limit = 6) => request<FavoriteDish[]>(`/api/orders/favorites?limit=${limit}`),

  getContext: (city?: string) =>
    request<MealContext>(`/api/context${toQueryString({ city })}`),

  /** G3: Live SSE stream of order lifecycle transitions for the authenticated user. */
  streamOrderUpdates: async (options: {
    signal?: AbortSignal;
    onOpen?: () => void;
    onEvent: (event: OrderPushEvent) => void;
  }): Promise<void> => {
    const token = getStoredToken();
    if (!token) return;
    const res = await fetch(`${API_BASE}/api/orders/stream`, {
      method: 'GET',
      headers: {
        Accept: 'text/event-stream',
        Authorization: `Bearer ${token}`,
      },
      signal: options.signal,
    });
    if (!res.ok) {
      if (res.status === 401 && onUnauthorizedHandler) {
        onUnauthorizedHandler();
      }
      throw new ApiRequestError(res.status, `HTTP_${res.status}`, 'Order stream unavailable.');
    }
    if (!res.body) {
      throw new ApiRequestError(502, 'EMPTY_STREAM', 'Order stream returned no body.');
    }
    options.onOpen?.();

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const processBlock = (rawBlock: string) => {
      const lines = rawBlock.split(/\r?\n/);
      let eventName = '';
      const dataLines: string[] = [];
      for (const line of lines) {
        if (!line || line.startsWith(':')) continue;
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trimStart());
        }
      }
      if (eventName !== 'order_update' || dataLines.length === 0) return;
      try {
        const parsed = JSON.parse(dataLines.join('\n')) as OrderPushEvent;
        if (parsed && parsed.order_id && parsed.to_status) {
          options.onEvent(parsed);
        }
      } catch {
        // Ignore malformed SSE frame
      }
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split(/\r?\n\r?\n/);
        buffer = parts.pop() ?? '';
        for (const part of parts) {
          processBlock(part);
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) {
        processBlock(buffer);
      }
    } finally {
      reader.releaseLock();
    }
  },

  // Genie Chat CRUD
  createConversation: (title?: string) =>
    request<ConversationSummary>('/api/chat', {
      method: 'POST',
      body: title && title.trim() ? { title: title.trim() } : undefined,
    }),

  listConversations: async (limit = 40, offset = 0) => {
    const res = await request<{ conversations: ConversationSummary[]; count: number }>(
      `/api/chat?limit=${limit}&offset=${offset}`,
    );
    return res.conversations;
  },

  getConversation: (conversationId: string) =>
    request<ConversationDetail>(`/api/chat/${encodeURIComponent(conversationId)}`),

  renameConversation: (conversationId: string, title: string) =>
    request<ConversationSummary>(`/api/chat/${encodeURIComponent(conversationId)}`, {
      method: 'PATCH',
      body: { title: title.trim() },
    }),

  deleteConversation: (conversationId: string) =>
    request<void>(`/api/chat/${encodeURIComponent(conversationId)}`, {
      method: 'DELETE',
    }),

  cancelChatTurn: (conversationId: string) =>
    request<{ conversation_id: string; cancelled: boolean }>(
      `/api/chat/${encodeURIComponent(conversationId)}/cancel`,
      { method: 'POST' },
    ),

  /** Streams SSE events from `POST /api/chat/{id}/messages?stream=true`. */
  streamChatMessage: async (
    conversationId: string,
    content: string,
    options: {
      signal?: AbortSignal;
      onEvent: (event: ChatSseEvent) => void;
    },
  ): Promise<void> => {
    const token = getStoredToken();
    const headers: Record<string, string> = {
      Accept: 'text/event-stream',
      'Content-Type': 'application/json',
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    let res: Response;
    try {
      res = await fetch(
        `${API_BASE}/api/chat/${encodeURIComponent(conversationId)}/messages?stream=true`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ content }),
          signal: options.signal,
        },
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      throw createNetworkError();
    }

    if (!res.ok) {
      let code = `HTTP_${res.status}`;
      let message =
        res.status === 429
          ? 'Too many requests to Genie right now. Please wait a moment and try again.'
          : res.status >= 500
            ? 'Genie ran into a temporary issue. Please try again.'
            : res.statusText || 'Chat request failed. Please try again.';
      let details: Record<string, unknown> | undefined;
      try {
        const data = (await res.json()) as Partial<ApiErrorBody>;
        if (data.error) {
          code = data.error.code || code;
          message = data.error.message || message;
          details = data.error.details;
        }
      } catch {
        // Non-JSON error body
      }
      details = mergeRetryDetails(res, details);
      if (res.status === 401 && onUnauthorizedHandler) {
        onUnauthorizedHandler();
      }
      throw new ApiRequestError(res.status, code, message, details);
    }

    if (!res.body) {
      throw new ApiRequestError(
        502,
        'EMPTY_STREAM',
        'Genie returned an empty stream. Please try again.',
      );
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let sawTerminalEvent = false;

    const processBlock = (rawBlock: string) => {
      const lines = rawBlock.split(/\r?\n/);
      const dataLines: string[] = [];
      for (const line of lines) {
        if (!line || line.startsWith(':')) continue;
        if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trimStart());
        }
      }
      if (dataLines.length === 0) return;
      const payload = dataLines.join('\n');
      try {
        const parsed = JSON.parse(payload) as ChatSseEvent;
        if (parsed && typeof parsed === 'object' && 'type' in parsed) {
          if (parsed.type === 'done' || parsed.type === 'error') {
            sawTerminalEvent = true;
          }
          options.onEvent(parsed);
        }
      } catch {
        // Ignore malformed SSE frames
      }
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split(/\r?\n\r?\n/);
        buffer = parts.pop() ?? '';
        for (const part of parts) {
          processBlock(part);
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) {
        processBlock(buffer);
      }
      if (!sawTerminalEvent && !options.signal?.aborted) {
        throw new ApiRequestError(
          0,
          'STREAM_INTERRUPTED',
          'Connection dropped before Genie finished replying. Please try again.',
        );
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      if (err instanceof ApiRequestError) {
        throw err;
      }
      throw new ApiRequestError(
        0,
        typeof navigator !== 'undefined' && navigator.onLine === false
          ? 'OFFLINE'
          : 'STREAM_INTERRUPTED',
        typeof navigator !== 'undefined' && navigator.onLine === false
          ? "You're offline. Check your internet connection and try again."
          : 'Connection dropped while Genie was responding. Please try again.',
      );
    } finally {
      reader.releaseLock();
    }
  },
};
