import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  LogOut,
  ShoppingBag,
  Sparkles,
  UserRound,
  X,
} from 'lucide-react';
import {
  api,
  ApiRequestError,
  getStoredToken,
  setOnUnauthorized,
  setStoredToken,
} from './api';
import {
  formatErrorMessage,
  isBrowserOffline,
  persistedChatError,
  sseErrorToUiError,
  toUiError,
} from './errors';
import { useAppRoute, type Tab } from './router';
import type {
  AgentPlan,
  CartView,
  ChatDisplayTurn,
  ChatMessage,
  ChatSseEvent,
  ConversationSummary,
  FavoriteDish,
  MealContext,
  Order,
  OrderPreview,
  RestaurantSummary,
  ToolTraceEntry,
  User,
} from './types';
import { AuthView } from './components/AuthView';
import { DietBadge, formatAllergen, formatINR } from './components/Badges';
import { CartDrawer } from './components/CartDrawer';
import { ChatPage } from './components/ChatPage';
import { FloatingScrollbar } from './components/FloatingScrollbar';
import { HeaderNav } from './components/HeaderNav';
import { LiveCartCard } from './components/LiveCartCard';
import { MenuView } from './components/MenuView';
import { OrdersView } from './components/OrdersView';
import { ProfileModal } from './components/ProfileModal';
import { RestaurantsView } from './components/RestaurantsView';

const TERMINAL_ORDER_STATUSES = new Set(['DELIVERED', 'CANCELLED']);
const CART_TOOLS = new Set([
  'add_to_cart',
  'update_cart_item',
  'remove_from_cart',
  'clear_cart',
]);
const ORDER_TOOLS = new Set(['place_order', 'cancel_order']);

interface Toast {
  kind: 'error' | 'success';
  text: string;
}

function makeTempId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

function safeParseJsonObject(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : { value: parsed };
  } catch {
    return { raw };
  }
}

function convertMessagesToTurns(messages: ChatMessage[]): ChatDisplayTurn[] {
  const turns: ChatDisplayTurn[] = [];
  const toolIndexById = new Map<string, { turnIdx: number; toolIdx: number }>();

  for (const msg of messages) {
    if (msg.role === 'user') {
      turns.push({
        id: msg.id,
        role: 'user',
        text: msg.content ?? '',
        tools: [],
        status: msg.status,
        createdAt: msg.created_at,
      });
    } else if (msg.role === 'assistant') {
      const tools: ToolTraceEntry[] = (msg.tool_calls ?? [])
        .filter((tc) => tc.function.name !== 'update_plan')
        .map((tc) => ({
          id: tc.id,
          name: tc.function.name,
          arguments: safeParseJsonObject(tc.function.arguments),
          status: 'ok' as const,
        }));

      const turnIdx = turns.length;
      tools.forEach((t, idx) => {
        toolIndexById.set(t.id, { turnIdx, toolIdx: idx });
      });

      const lastTurn = turns[turns.length - 1];
      if (msg.status === 'error') {
        turns.push({
          id: msg.id,
          role: 'assistant',
          text: '',
          plan: msg.plan_snapshot ?? null,
          tools,
          status: 'error',
          error: persistedChatError(msg.content),
          createdAt: msg.created_at,
        });
      } else if (
        lastTurn &&
        lastTurn.role === 'assistant' &&
        lastTurn.status !== 'error' &&
        !msg.tool_calls?.length &&
        !lastTurn.text
      ) {
        lastTurn.text = msg.content ?? '';
        lastTurn.status = msg.status;
        if (msg.plan_snapshot) lastTurn.plan = msg.plan_snapshot;
      } else {
        turns.push({
          id: msg.id,
          role: 'assistant',
          text: msg.content ?? '',
          plan: msg.plan_snapshot ?? null,
          tools,
          status: msg.status,
          createdAt: msg.created_at,
        });
      }
    } else if (msg.role === 'tool' && msg.tool_call_id) {
      const ref = toolIndexById.get(msg.tool_call_id);
      const parsed = msg.content ? safeParseJsonObject(msg.content) : {};
      if (ref) {
        const entry = turns[ref.turnIdx]?.tools[ref.toolIdx];
        if (entry) {
          entry.result = parsed;
          entry.status = msg.is_error ? 'error' : 'ok';
        }
      }
    }
  }

  return turns;
}

export default function App() {
  const { route, navigate } = useAppRoute();
  const [token, setToken] = useState<string | null>(() => getStoredToken());
  const [user, setUser] = useState<User | null>(null);
  const [booting, setBooting] = useState(() => Boolean(getStoredToken()));
  const [sessionMessage, setSessionMessage] = useState<string | null>(null);

  // Cart & Orders
  const [cart, setCart] = useState<CartView | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [cartBusy, setCartBusy] = useState(false);
  const [cartPulse, setCartPulse] = useState(false);
  const [orders, setOrders] = useState<Order[]>([]);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [liveConnected, setLiveConnected] = useState(false);
  const [favorites, setFavorites] = useState<FavoriteDish[]>([]);
  const [mealContext, setMealContext] = useState<MealContext | null>(null);

  // Modals
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  // Genie Chat state
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [loadedConversationId, setLoadedConversationId] = useState<string | null>(null);
  const [turns, setTurns] = useState<ChatDisplayTurn[]>([]);
  const [activePlan, setActivePlan] = useState<AgentPlan | null>(null);
  const [streaming, setStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const pulseTimerRef = useRef<number | null>(null);
  const skipRouteLoadConvIdRef = useRef<string | null>(null);

  const [toast, setToast] = useState<Toast | null>(null);

  const tab = route.tab;
  const selectedRestaurantId = route.tab === 'browse' ? route.restaurantId : null;
  const routeConversationId = route.tab === 'genie' ? route.conversationId : null;
  const selectedOrderId = route.tab === 'orders' ? route.orderId : null;

  const showError = useCallback((text: string) => {
    setToast({ kind: 'error', text });
  }, []);

  const showSuccess = useCallback((text: string) => {
    setToast({ kind: 'success', text });
  }, []);

  const triggerCartPulse = useCallback(() => {
    setCartPulse(true);
    if (pulseTimerRef.current) window.clearTimeout(pulseTimerRef.current);
    pulseTimerRef.current = window.setTimeout(() => setCartPulse(false), 1200);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const ms = toast.kind === 'error' ? 6000 : 3500;
    const id = window.setTimeout(() => setToast(null), ms);
    return () => window.clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [route.tab, selectedRestaurantId]);

  const handleLogout = useCallback(
    (message?: string, resetUrl = true) => {
      abortRef.current?.abort();
      setStoredToken(null);
      setToken(null);
      setUser(null);
      setCart(null);
      setOrders([]);
      setLiveConnected(false);
      setFavorites([]);
      setMealContext(null);
      setPreview(null);
      setCartOpen(false);
      setProfileOpen(false);
      setConversations([]);
      setLoadedConversationId(null);
      setTurns([]);
      setActivePlan(null);
      setSessionMessage(message ?? null);
      if (resetUrl) {
        navigate({ tab: 'browse', restaurantId: null }, { replace: true });
      }
    },
    [navigate],
  );

  useEffect(() => {
    setOnUnauthorized(() => {
      handleLogout('Your session expired. Please sign in again.', false);
    });
    return () => setOnUnauthorized(null);
  }, [handleLogout]);

  const refreshCartAndOrders = useCallback(async () => {
    setOrdersLoading(true);
    try {
      const [cartData, orderList, favList] = await Promise.all([
        api.getCart(),
        api.listOrders(),
        api.getFavorites().catch(() => [] as FavoriteDish[]),
      ]);
      setCart(cartData);
      setOrders(orderList);
      setFavorites(favList);
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) return;
      showError(formatErrorMessage(err, 'Failed to sync cart and orders.'));
    } finally {
      setOrdersLoading(false);
    }
  }, [showError]);

  const refreshOrders = useCallback(async () => {
    setOrdersLoading(true);
    try {
      const orderList = await api.listOrders();
      setOrders(orderList);
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) return;
      showError(formatErrorMessage(err, 'Failed to refresh orders.'));
    } finally {
      setOrdersLoading(false);
    }
  }, [showError]);

  const loadConversations = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const list = await api.listConversations();
      setConversations(list);
    } catch {
      // Leave list empty if chat API isn't reachable yet
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  // Restore session on initial mount while preserving the requested URL route
  useEffect(() => {
    if (!token || user) {
      setBooting(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const profile = await api.getProfile(token);
        if (!cancelled) {
          setUser(profile);
          await Promise.all([refreshCartAndOrders(), loadConversations()]);
        }
      } catch (err) {
        if (!cancelled) {
          if (err instanceof ApiRequestError && err.status === 401) {
            handleLogout('Your previous session expired.', false);
          } else {
            showError(formatErrorMessage(err, 'Could not restore session.'));
          }
        }
      } finally {
        if (!cancelled) setBooting(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token, user, refreshCartAndOrders, loadConversations, handleLogout, showError]);

  // Load IST meal-time and cached weather context whenever the user's city changes.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    api
      .getContext(user.city)
      .then((ctx) => {
        if (!cancelled) setMealContext(ctx);
      })
      .catch(() => {
        // Optional context degrades gracefully if unavailable.
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  // G3: Subscribe to real-time order lifecycle SSE updates with automatic reconnect.
  useEffect(() => {
    if (!token || !user) return;
    let active = true;
    let retryTimer: number | null = null;
    let backoffMs = 2000;
    let controller: AbortController | null = null;

    const connect = async () => {
      if (!active || isBrowserOffline()) {
        setLiveConnected(false);
        if (active) {
          retryTimer = window.setTimeout(() => void connect(), 5000);
        }
        return;
      }

      controller = new AbortController();
      try {
        await api.streamOrderUpdates({
          signal: controller.signal,
          onOpen: () => {
            if (!active) return;
            setLiveConnected(true);
            backoffMs = 2000;
          },
          onEvent: (ev) => {
            if (!active) return;
            setOrders((prev) => {
              const found = prev.find((o) => o.id === ev.order_id);
              if (!found) {
                void refreshOrders();
                return prev;
              }
              const alreadyLogged = found.status_history.some(
                (h) => h.to_status === ev.to_status && h.created_at === ev.updated_at,
              );
              return prev.map((o) =>
                o.id === ev.order_id
                  ? {
                      ...o,
                      status: ev.to_status,
                      updated_at: ev.updated_at,
                      delivered_at:
                        ev.to_status === 'DELIVERED' ? ev.updated_at : o.delivered_at,
                      cancelled_at:
                        ev.to_status === 'CANCELLED' ? ev.updated_at : o.cancelled_at,
                      status_history: alreadyLogged
                        ? o.status_history
                        : [
                            ...o.status_history,
                            {
                              from_status: ev.from_status,
                              to_status: ev.to_status,
                              note: ev.note,
                              created_at: ev.updated_at,
                            },
                          ],
                    }
                  : o,
              );
            });
          },
        });
      } catch {
        // Reconnect quietly below when aborted or disconnected.
      } finally {
        if (active) {
          setLiveConnected(false);
          retryTimer = window.setTimeout(() => void connect(), backoffMs);
          backoffMs = Math.min(15000, backoffMs * 2);
        }
      }
    };

    void connect();
    const onOnline = () => {
      if (retryTimer) window.clearTimeout(retryTimer);
      controller?.abort();
      void refreshOrders();
      void connect();
    };
    window.addEventListener('online', onOnline);

    return () => {
      active = false;
      setLiveConnected(false);
      window.removeEventListener('online', onOnline);
      if (retryTimer) window.clearTimeout(retryTimer);
      controller?.abort();
    };
  }, [token, user, refreshOrders]);

  // Keep Genie chat transcript synchronized with `/genie` and `/genie/:conversationId`
  useEffect(() => {
    if (!user || route.tab !== 'genie') return;

    if (!route.conversationId) {
      if (loadedConversationId !== null) {
        abortRef.current?.abort();
        setStreaming(false);
        setLoadedConversationId(null);
        setTurns([]);
        setActivePlan(null);
      }
      return;
    }

    if (skipRouteLoadConvIdRef.current === route.conversationId) {
      skipRouteLoadConvIdRef.current = null;
      return;
    }

    if (loadedConversationId === route.conversationId) {
      return;
    }

    let cancelled = false;
    abortRef.current?.abort();
    setStreaming(false);
    (async () => {
      try {
        const detail = await api.getConversation(route.conversationId!);
        if (!cancelled) {
          setLoadedConversationId(detail.id);
          setTurns(convertMessagesToTurns(detail.messages));
          setActivePlan(detail.active_plan);
        }
      } catch (err) {
        if (!cancelled) {
          showError(formatErrorMessage(err, 'Failed to load conversation.'));
          navigate({ tab: 'genie', conversationId: null }, { replace: true });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, route, loadedConversationId, navigate, showError]);

  async function handleAuthenticated(newToken: string, newUser: User) {
    setStoredToken(newToken);
    setToken(newToken);
    setUser(newUser);
    setSessionMessage(null);
    await Promise.all([refreshCartAndOrders(), loadConversations()]);
  }

  function handleNavTab(nextTab: Tab) {
    if (nextTab === 'browse') {
      navigate({ tab: 'browse', restaurantId: null });
    } else if (nextTab === 'genie') {
      void loadConversations();
      navigate({ tab: 'genie', conversationId: loadedConversationId });
    } else {
      void refreshOrders();
      navigate({ tab: 'orders', orderId: null });
    }
  }

  function handleNewChat() {
    abortRef.current?.abort();
    setStreaming(false);
    setLoadedConversationId(null);
    setTurns([]);
    setActivePlan(null);
    navigate({ tab: 'genie', conversationId: null });
  }

  function handleSelectConversation(id: string) {
    navigate({ tab: 'genie', conversationId: id });
  }

  async function handleRenameConversation(id: string, title: string) {
    try {
      const updated = await api.renameConversation(id, title);
      setConversations((prev) => prev.map((c) => (c.id === id ? updated : c)));
    } catch (err) {
      showError(formatErrorMessage(err, 'Could not rename conversation.'));
    }
  }

  async function handleDeleteConversation(id: string) {
    try {
      await api.deleteConversation(id);
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (loadedConversationId === id || routeConversationId === id) {
        abortRef.current?.abort();
        setStreaming(false);
        setLoadedConversationId(null);
        setTurns([]);
        setActivePlan(null);
        navigate({ tab: 'genie', conversationId: null }, { replace: true });
      }
      showSuccess('Conversation deleted.');
    } catch (err) {
      showError(formatErrorMessage(err, 'Could not delete conversation.'));
    }
  }

  async function handleStopStreaming() {
    abortRef.current?.abort();
    if (loadedConversationId) {
      try {
        await api.cancelChatTurn(loadedConversationId);
      } catch {
        // Ignore if stream already finished
      }
    }
  }

  async function handleSendMessage(text: string): Promise<boolean> {
    if (!user || streaming) return false;

    if (isBrowserOffline()) {
      showError("You're offline. Check your internet connection and try again.");
      return false;
    }

    let convId = loadedConversationId;
    if (!convId) {
      try {
        const created = await api.createConversation();
        convId = created.id;
        skipRouteLoadConvIdRef.current = convId;
        setLoadedConversationId(convId);
        setConversations((prev) => [created, ...prev]);
        navigate({ tab: 'genie', conversationId: convId }, { replace: true });
      } catch (err) {
        showError(formatErrorMessage(err, 'Could not start conversation.'));
        return false;
      }
    }

    const userTurnId = makeTempId('u');
    const assistantTurnId = makeTempId('a');
    const now = new Date().toISOString();

    const userTurn: ChatDisplayTurn = {
      id: userTurnId,
      role: 'user',
      text,
      tools: [],
      status: 'completed',
      createdAt: now,
    };
    const assistantTurn: ChatDisplayTurn = {
      id: assistantTurnId,
      role: 'assistant',
      text: '',
      plan: activePlan,
      tools: [],
      status: 'streaming',
      createdAt: now,
    };

    const startingTurns = [...turns, userTurn, assistantTurn];
    setTurns(startingTurns);
    setStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    let localTurns = startingTurns;
    const patchAssistant = (updater: (t: ChatDisplayTurn) => ChatDisplayTurn) => {
      localTurns = localTurns.map((t) => (t.id === assistantTurnId ? updater(t) : t));
      setTurns(localTurns);
    };

    const onEvent = (event: ChatSseEvent) => {
      if (event.type === 'plan') {
        setActivePlan(event.plan);
        patchAssistant((t) => ({ ...t, plan: event.plan }));
      } else if (event.type === 'tool_call') {
        const entry: ToolTraceEntry = {
          id: event.id,
          name: event.name,
          arguments: event.arguments,
          status: 'pending',
        };
        patchAssistant((t) => ({ ...t, tools: [...t.tools, entry] }));
      } else if (event.type === 'tool_result') {
        patchAssistant((t) => ({
          ...t,
          tools: t.tools.map((entry) =>
            entry.id === event.id
              ? {
                  ...entry,
                  status: event.is_error ? 'error' : 'ok',
                  result: event.result,
                }
              : entry,
          ),
        }));

        if (!event.is_error) {
          if (CART_TOOLS.has(event.name)) {
            setPreview(null);
            if (Array.isArray(event.result.items)) {
              setCart(event.result as unknown as CartView);
              triggerCartPulse();
            } else {
              void api.getCart().then((c) => {
                setCart(c);
                triggerCartPulse();
              });
            }
          } else if (ORDER_TOOLS.has(event.name)) {
            setPreview(null);
            void refreshCartAndOrders();
            triggerCartPulse();
          }
        }
      } else if (event.type === 'delta') {
        patchAssistant((t) => ({ ...t, text: t.text + event.text }));
      } else if (event.type === 'title') {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId
              ? { ...c, title: event.title, title_is_auto: event.auto_generated }
              : c,
          ),
        );
      } else if (event.type === 'error') {
        patchAssistant((t) => ({
          ...t,
          status: 'error',
          error: sseErrorToUiError(event),
        }));
      } else if (event.type === 'done') {
        patchAssistant((t) => ({ ...t, status: event.status }));
      }
    };

    try {
      await api.streamChatMessage(convId, text, {
        signal: controller.signal,
        onEvent,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        patchAssistant((t) => ({ ...t, status: 'cancelled' }));
      } else {
        patchAssistant((t) => ({
          ...t,
          status: 'error',
          error: toUiError(err, 'Unexpected streaming error. Please try again.'),
        }));
      }
    } finally {
      setStreaming(false);
      abortRef.current = null;
      void loadConversations();
    }
    return true;
  }

  async function handleAddItem(dishId: string) {
    setCartBusy(true);
    try {
      const updated = await api.addCartItem(dishId, 1);
      setCart(updated);
      setPreview(null);
      triggerCartPulse();
      showSuccess('Added to cart.');
    } catch (err) {
      showError(formatErrorMessage(err, 'Could not add item to cart.'));
    } finally {
      setCartBusy(false);
    }
  }

  async function handleUpdateItem(dishId: string, quantity: number) {
    setCartBusy(true);
    try {
      const updated = await api.updateCartItem(dishId, quantity);
      setCart(updated);
      setPreview(null);
      triggerCartPulse();
    } catch (err) {
      showError(formatErrorMessage(err, 'Could not update cart.'));
    } finally {
      setCartBusy(false);
    }
  }

  async function handleRemoveItem(dishId: string) {
    setCartBusy(true);
    try {
      const updated = await api.removeCartItem(dishId);
      setCart(updated);
      setPreview(null);
      triggerCartPulse();
    } catch (err) {
      showError(formatErrorMessage(err, 'Could not remove item.'));
    } finally {
      setCartBusy(false);
    }
  }

  async function handleClearCart() {
    setCartBusy(true);
    try {
      const updated = await api.clearCart();
      setCart(updated);
      setPreview(null);
      triggerCartPulse();
      showSuccess('Cart cleared.');
    } catch (err) {
      showError(formatErrorMessage(err, 'Could not clear cart.'));
    } finally {
      setCartBusy(false);
    }
  }

  async function handlePreviewOrder() {
    setPreviewing(true);
    try {
      const orderPreview = await api.previewOrder();
      setPreview(orderPreview);
    } catch (err) {
      showError(formatErrorMessage(err, 'Could not preview order.'));
    } finally {
      setPreviewing(false);
    }
  }

  async function handlePlaceOrder(confirmationId: string, highValueConfirmed: boolean) {
    setPlacing(true);
    try {
      const idempotencyKey =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
      const placed = await api.placeOrder(confirmationId, highValueConfirmed, idempotencyKey);
      setPreview(null);
      setCartOpen(false);
      setOrders((prev) => [placed, ...prev.filter((o) => o.id !== placed.id)]);
      navigate({ tab: 'orders', orderId: placed.id });
      setCart(await api.getCart());
      api
        .getFavorites()
        .then(setFavorites)
        .catch(() => {});
      showSuccess(`Order placed! Total ${formatINR(placed.total_inr)}.`);
    } catch (err) {
      showError(formatErrorMessage(err, 'Could not place order.'));
    } finally {
      setPlacing(false);
    }
  }

  function handleSelectRestaurant(r: RestaurantSummary) {
    navigate({ tab: 'browse', restaurantId: r.id });
  }

  function handleOrderUpdated(updated: Order) {
    setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
  }

  if (booting) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-cream text-plum">
        <div className="flex items-center gap-2.5 text-base font-semibold">
          <Sparkles className="h-5 w-5 animate-pulse text-royal" />
          Loading Twiggy Genie...
        </div>
      </div>
    );
  }

  if (!token || !user) {
    return <AuthView onAuthenticated={handleAuthenticated} sessionMessage={sessionMessage} />;
  }

  const cartCount = cart ? cart.items.reduce((sum, i) => sum + i.quantity, 0) : 0;
  const activeTitle =
    conversations.find((c) => c.id === loadedConversationId)?.title ?? 'New chat';
  const activeOrder =
    orders.find((o) => !TERMINAL_ORDER_STATUSES.has(o.status)) ?? null;
  const isGeniePage = tab === 'genie';

  return (
    <div
      className={`flex flex-col bg-cream text-plum ${
        isGeniePage ? 'min-h-screen lg:h-screen lg:overflow-hidden' : 'min-h-screen'
      }`}
    >
      {/* Top header with animated segmented Browse | Genie | Orders switcher */}
      <header className="sticky top-0 z-30 shrink-0 border-b border-gold/30 bg-plum text-cream shadow-md shadow-plum/15">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-3.5">
          <div className="flex items-center gap-4">
            <a
              href="/"
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                navigate({ tab: 'browse', restaurantId: null });
              }}
              className="flex items-center gap-3 text-left"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gold text-plum">
                <Sparkles className="h-5 w-5" />
              </div>
              <div>
                <div className="text-lg font-bold leading-none tracking-tight">Twiggy Genie</div>
                <div className="mt-1 text-xs text-cream/75">{user.city}</div>
              </div>
            </a>

            <HeaderNav activeTab={tab} orderCount={orders.length} onNavigate={handleNavTab} />
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/10 px-3.5 py-2 text-sm font-semibold text-cream hover:bg-white/15"
            >
              <UserRound className="h-4 w-4 text-gold" />
              <span className="hidden sm:inline">{user.name || 'Profile'}</span>
              <DietBadge diet={user.diet} />
            </button>

            <button
              type="button"
              onClick={() => setCartOpen(true)}
              className={`inline-flex items-center gap-2 rounded-xl bg-royal px-4 py-2 text-sm font-semibold text-cream ring-1 ring-lavender/50 transition hover:bg-lavender hover:text-plum ${
                isGeniePage ? 'lg:hidden' : ''
              }`}
            >
              <ShoppingBag className="h-4 w-4" />
              <span>Cart</span>
              {cartCount > 0 && (
                <span className="rounded-full bg-gold px-2 py-0.5 text-xs font-bold leading-none text-plum">
                  {cartCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => handleLogout()}
              aria-label="Log out"
              title="Log out"
              className="rounded-xl p-2 text-cream/75 hover:bg-white/10 hover:text-cream"
            >
              <LogOut className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="border-t border-white/10 bg-royal/60">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2.5 px-5 py-1.5 text-xs text-cream/90">
            <span className="font-semibold text-gold">Active guards:</span>
            <span>Diet: {user.diet}</span>
            <span>•</span>
            <span>
              Blocked allergens:{' '}
              {user.allergens.length > 0
                ? user.allergens.map(formatAllergen).join(', ')
                : 'none'}
            </span>
            {user.default_budget !== null && (
              <>
                <span>•</span>
                <span>Budget: {formatINR(user.default_budget)}</span>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main
        className={`mx-auto w-full max-w-7xl flex-1 px-5 ${
          isGeniePage ? 'flex min-h-0 flex-col py-5' : 'py-8'
        }`}
      >
        {tab === 'browse' ? (
          selectedRestaurantId ? (
            <MenuView
              restaurantId={selectedRestaurantId}
              user={user}
              cart={cart}
              onBack={() => navigate({ tab: 'browse', restaurantId: null })}
              onAddItem={handleAddItem}
              onUpdateItem={handleUpdateItem}
              onError={showError}
            />
          ) : (
            <RestaurantsView
              user={user}
              mealContext={mealContext}
              onSelectRestaurant={handleSelectRestaurant}
              onError={showError}
            />
          )
        ) : tab === 'genie' ? (
          <div className="flex flex-1 flex-col gap-5 lg:min-h-0 lg:flex-row">
            <div className="min-h-[540px] min-w-0 flex-1 lg:min-h-0">
              <ChatPage
                user={user}
                favorites={favorites}
                conversations={conversations}
                activeConversationId={loadedConversationId}
                activeTitle={activeTitle}
                historyLoading={historyLoading}
                turns={turns}
                streaming={streaming}
                onSelectConversation={handleSelectConversation}
                onNewChat={handleNewChat}
                onRenameConversation={handleRenameConversation}
                onDeleteConversation={handleDeleteConversation}
                onSendMessage={handleSendMessage}
                onStopStreaming={handleStopStreaming}
              />
            </div>

            <aside className="w-full shrink-0 lg:h-full lg:w-[30%] lg:min-w-[300px] lg:max-w-[360px]">
              <LiveCartCard
                cart={cart}
                preview={preview}
                busy={cartBusy}
                previewing={previewing}
                placing={placing}
                highlightPulse={cartPulse}
                activeOrder={activeOrder}
                liveConnected={liveConnected}
                onUpdateItem={handleUpdateItem}
                onRemoveItem={handleRemoveItem}
                onClearCart={handleClearCart}
                onPreviewOrder={handlePreviewOrder}
                onBackFromPreview={() => setPreview(null)}
                onConfirmPlace={handlePlaceOrder}
                onOpenRestaurant={(id) => navigate({ tab: 'browse', restaurantId: id })}
                onOpenOrder={(id) => navigate({ tab: 'orders', orderId: id })}
                onRefreshOrders={refreshOrders}
              />
            </aside>
          </div>
        ) : (
          <OrdersView
            orders={orders}
            selectedOrderId={selectedOrderId}
            loading={ordersLoading}
            liveConnected={liveConnected}
            onSelectOrder={(orderId) => navigate({ tab: 'orders', orderId })}
            onRefresh={refreshOrders}
            onOrderUpdated={handleOrderUpdated}
            onError={showError}
            onSuccess={showSuccess}
          />
        )}
      </main>

      <CartDrawer
        open={cartOpen}
        cart={cart}
        preview={preview}
        busy={cartBusy}
        previewing={previewing}
        placing={placing}
        onClose={() => {
          setCartOpen(false);
          setPreview(null);
        }}
        onUpdateItem={handleUpdateItem}
        onRemoveItem={handleRemoveItem}
        onClearCart={handleClearCart}
        onPreviewOrder={handlePreviewOrder}
        onBackFromPreview={() => setPreview(null)}
        onConfirmPlace={handlePlaceOrder}
        onOpenRestaurant={(id) => navigate({ tab: 'browse', restaurantId: id })}
      />

      <ProfileModal
        open={profileOpen}
        user={user}
        onClose={() => setProfileOpen(false)}
        onSaved={(updated) => {
          setUser(updated);
          showSuccess('Profile updated.');
          void refreshCartAndOrders();
        }}
      />

      {toast && (
        <div
          role={toast.kind === 'error' ? 'alert' : 'status'}
          className="fixed bottom-6 right-6 z-50 flex max-w-md items-start gap-3 rounded-2xl border px-4 py-3.5 text-sm font-semibold shadow-xl"
          style={{
            backgroundColor: toast.kind === 'error' ? '#4A1525' : '#2A1236',
            borderColor: toast.kind === 'error' ? '#FDA4AF' : '#D2B45B',
            color: '#F6F0E2',
          }}
        >
          {toast.kind === 'error' ? (
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-300" />
          ) : (
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-gold" />
          )}
          <span className="flex-1 leading-relaxed">{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="text-cream/70 hover:text-cream"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      <FloatingScrollbar />
    </div>
  );
}
