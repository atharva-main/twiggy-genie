import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  ShoppingBag,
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
import { FloatingScrollbar } from './components/FloatingScrollbar';
import { HeaderNav } from './components/HeaderNav';
import { LocationPopover } from './components/LocationPopover';
import { LogoutPopover } from './components/LogoutPopover';
import { getInitials, MobileAvatarPopover } from './components/MobileAvatarPopover';
import { MobileBottomNav } from './components/MobileBottomNav';
import { MobileCartBar } from './components/MobileCartBar';
import { RestaurantsView } from './components/RestaurantsView';

const CartDrawer = lazy(() =>
  import('./components/CartDrawer').then((m) => ({ default: m.CartDrawer })),
);
const ChatPage = lazy(() =>
  import('./components/ChatPage').then((m) => ({ default: m.ChatPage })),
);
const LiveCartCard = lazy(() =>
  import('./components/LiveCartCard').then((m) => ({ default: m.LiveCartCard })),
);
const MenuView = lazy(() =>
  import('./components/MenuView').then((m) => ({ default: m.MenuView })),
);
const OrdersView = lazy(() =>
  import('./components/OrdersView').then((m) => ({ default: m.OrdersView })),
);
const ProfileModal = lazy(() =>
  import('./components/ProfileModal').then((m) => ({ default: m.ProfileModal })),
);

function ViewFallback() {
  return (
    <div className="tg-card flex min-h-[220px] items-center justify-center gap-2.5 rounded-2xl bg-surface/85 p-8 text-sm font-medium text-plum/65">
      <Loader2 className="h-4 w-4 animate-spin text-royal" />
      <span>Loading…</span>
    </div>
  );
}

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
  let lastAssistantPlanJson: string | null = null;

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
      const planJson = msg.plan_snapshot ? JSON.stringify(msg.plan_snapshot) : null;

      const lastTurn = turns[turns.length - 1];
      if (msg.status === 'error') {
        const turnIdx = turns.length;
        tools.forEach((t, idx) => {
          toolIndexById.set(t.id, { turnIdx, toolIdx: idx });
        });
        const isStaleCarriedPlan =
          tools.length === 0 && planJson !== null && planJson === lastAssistantPlanJson;
        if (planJson !== null) lastAssistantPlanJson = planJson;
        turns.push({
          id: msg.id,
          role: 'assistant',
          text: '',
          plan: isStaleCarriedPlan ? null : (msg.plan_snapshot ?? null),
          tools,
          status: 'error',
          error: persistedChatError(msg.content),
          createdAt: msg.created_at,
        });
      } else if (
        lastTurn &&
        lastTurn.role === 'assistant' &&
        lastTurn.status !== 'error' &&
        !lastTurn.text
      ) {
        const turnIdx = turns.length - 1;
        const baseToolIdx = lastTurn.tools.length;
        tools.forEach((t, idx) => {
          toolIndexById.set(t.id, { turnIdx, toolIdx: baseToolIdx + idx });
        });
        if (tools.length > 0) {
          lastTurn.tools.push(...tools);
        }
        if (msg.content) {
          lastTurn.text = msg.content;
        }
        lastTurn.status = msg.status;
        if (msg.plan_snapshot) {
          lastTurn.plan = msg.plan_snapshot;
          lastAssistantPlanJson = planJson;
        }
      } else {
        const turnIdx = turns.length;
        tools.forEach((t, idx) => {
          toolIndexById.set(t.id, { turnIdx, toolIdx: idx });
        });
        const isStaleCarriedPlan =
          tools.length === 0 && planJson !== null && planJson === lastAssistantPlanJson;
        if (planJson !== null) lastAssistantPlanJson = planJson;
        turns.push({
          id: msg.id,
          role: 'assistant',
          text: msg.content ?? '',
          plan: isStaleCarriedPlan ? null : (msg.plan_snapshot ?? null),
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
  const [cartMounted, setCartMounted] = useState(false);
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
  const [profileMounted, setProfileMounted] = useState(false);

  // Genie Chat state
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [loadedConversationId, setLoadedConversationId] = useState<string | null>(null);
  const [turns, setTurns] = useState<ChatDisplayTurn[]>([]);
  const [streaming, setStreaming] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const pulseTimerRef = useRef<number | null>(null);
  const skipRouteLoadConvIdRef = useRef<string | null>(null);

  const [toast, setToast] = useState<Toast | null>(null);
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false,
  );
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const maxViewportHRef = useRef(0);
  const blurTimerRef = useRef<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const isGeniePageRef = useRef(false);

  const tab = route.tab;
  const selectedRestaurantId = route.tab === 'browse' ? route.restaurantId : null;
  const routeConversationId = route.tab === 'genie' ? route.conversationId : null;
  const selectedOrderId = route.tab === 'orders' ? route.orderId : null;
  isGeniePageRef.current = tab === 'genie';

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
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(max-width: 767px)');
    let rafId = 0;

    const clearBlurTimer = () => {
      if (blurTimerRef.current !== null) {
        window.clearTimeout(blurTimerRef.current);
        blurTimerRef.current = null;
      }
    };

    const clearRootPin = () => {
      const el = rootRef.current;
      if (!el) return;
      el.style.position = '';
      el.style.left = '';
      el.style.right = '';
      el.style.top = '';
      el.style.height = '';
    };

    const syncViewport = () => {
      rafId = 0;
      const mobile = mq.matches;
      setIsMobile(mobile);
      if (!mobile) {
        clearBlurTimer();
        clearRootPin();
        setKeyboardOpen(false);
        maxViewportHRef.current = 0;
        return;
      }

      const vv = window.visualViewport;
      const layoutH = window.innerHeight;
      const currentH = vv ? vv.height : layoutH;
      const offsetTop = vv ? Math.max(0, Math.round(vv.offsetTop)) : 0;
      const activeEl = document.activeElement;
      const isComposer = activeEl?.getAttribute('data-chat-composer') === 'true';
      const inputFocused =
        activeEl instanceof HTMLInputElement ||
        activeEl instanceof HTMLTextAreaElement ||
        activeEl instanceof HTMLSelectElement;

      if (!inputFocused) {
        maxViewportHRef.current = Math.max(maxViewportHRef.current, currentH, layoutH);
      } else if (maxViewportHRef.current === 0) {
        maxViewportHRef.current = Math.max(currentH, layoutH);
      }

      const baseline = Math.max(maxViewportHRef.current, layoutH);
      const shrink = baseline - currentH;
      // On Android Chrome (interactive-widget=resizes-content), layoutH itself shrinks with the keyboard.
      // Only pin the root element directly on browsers (e.g. iOS Safari) where only visualViewport shrinks.
      const visualOnlyShrink = layoutH - currentH > 80;
      const kbActive = inputFocused && (isComposer || shrink > 100);

      setKeyboardOpen(kbActive);

      const el = rootRef.current;
      if (el) {
        if (kbActive && isGeniePageRef.current && visualOnlyShrink) {
          el.style.position = 'fixed';
          el.style.left = '0';
          el.style.right = '0';
          el.style.top = `${offsetTop}px`;
          el.style.height = `${Math.round(currentH)}px`;
        } else {
          clearRootPin();
        }
      }
    };

    const scheduleSync = () => {
      if (!rafId) rafId = window.requestAnimationFrame(syncViewport);
    };

    const onFocusIn = () => {
      clearBlurTimer();
      syncViewport();
    };

    // Debounce focusout so tapping buttons (like Send) never shifts the layout mid-tap.
    const onFocusOut = () => {
      clearBlurTimer();
      blurTimerRef.current = window.setTimeout(() => {
        blurTimerRef.current = null;
        syncViewport();
      }, 180);
    };

    syncViewport();
    const vv = window.visualViewport;
    mq.addEventListener('change', syncViewport);
    window.addEventListener('resize', scheduleSync);
    window.addEventListener('focusin', onFocusIn);
    window.addEventListener('focusout', onFocusOut);
    vv?.addEventListener('resize', scheduleSync);
    vv?.addEventListener('scroll', scheduleSync);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      clearBlurTimer();
      clearRootPin();
      mq.removeEventListener('change', syncViewport);
      window.removeEventListener('resize', scheduleSync);
      window.removeEventListener('focusin', onFocusIn);
      window.removeEventListener('focusout', onFocusOut);
      vv?.removeEventListener('resize', scheduleSync);
      vv?.removeEventListener('scroll', scheduleSync);
    };
  }, []);

  useEffect(() => {
    if (cartOpen) setCartMounted(true);
  }, [cartOpen]);

  useEffect(() => {
    if (profileOpen) setProfileMounted(true);
  }, [profileOpen]);

  useEffect(() => {
    window.scrollTo({ top: 0 });
    mainRef.current?.scrollTo({ top: 0 });
  }, [route.tab, selectedRestaurantId]);

  // Subtle low-sensitivity parallax for the food watermark across desktop window and mobile <main> scrolling.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const FACTOR = 0.12;
    const TILE_H = 432;
    let rafId = 0;

    const applyOffset = () => {
      rafId = 0;
      const mainEl = mainRef.current;
      const scrollTop = Math.max(window.scrollY || 0, mainEl?.scrollTop || 0);
      const offsetY = -((scrollTop * FACTOR) % TILE_H);
      document.documentElement.style.setProperty('--bg-scroll-y', `${offsetY.toFixed(1)}px`);
    };

    const schedule = () => {
      if (!rafId) rafId = window.requestAnimationFrame(applyOffset);
    };

    const mainEl = mainRef.current;
    applyOffset();
    window.addEventListener('scroll', schedule, { passive: true });
    mainEl?.addEventListener('scroll', schedule, { passive: true });

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', schedule);
      mainEl?.removeEventListener('scroll', schedule);
    };
  }, [user, booting, route.tab]);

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
      plan: null,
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
      <div className="flex min-h-screen flex-col items-center justify-center gap-3.5 bg-food-watermark text-plum">
        <img
          src="/brand/svg/mark-on-light.svg"
          alt="Twiggy Genie"
          width={56}
          height={56}
          className="h-14 w-14 animate-pulse"
        />
        <span className="text-sm font-semibold tracking-tight text-plum/80">
          Loading Twiggy Genie…
        </span>
      </div>
    );
  }

  if (!token || !user) {
    return <AuthView onAuthenticated={handleAuthenticated} sessionMessage={sessionMessage} />;
  }

  const cartCount = cart ? cart.items.reduce((sum, i) => sum + i.quantity, 0) : 0;
  const activeTitle =
    conversations.find((c) => c.id === loadedConversationId)?.title ?? 'New chat';
  const liveOrders = orders.filter((o) => !TERMINAL_ORDER_STATUSES.has(o.status));
  const activeOrder = liveOrders[0] ?? null;
  const liveOrderCount = liveOrders.length;
  const isGeniePage = tab === 'genie';

  const hideMobileChrome = isMobile && keyboardOpen && isGeniePage;
  const showMobileCartBar = !hideMobileChrome && cartCount > 0;

  return (
    <div
      ref={rootRef}
      className={`flex h-[100dvh] flex-col overflow-hidden bg-food-watermark text-plum md:overflow-x-visible ${
        isGeniePage
          ? 'md:h-screen md:overflow-hidden'
          : 'md:h-auto md:min-h-screen md:overflow-visible'
      }`}
    >
      {/* Top header: compact mobile layout (< 768px) + full desktop header (>= 768px) */}
      <header className="sticky top-0 z-30 shrink-0 border-b border-gold/30 bg-plum text-cream shadow-[var(--shadow-header)]">
        {/* Mobile header (< 768px): logo beside stacked brand name + location, avatar on right */}
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 md:hidden">
          <div className="flex min-w-0 items-center gap-2.5">
            <a
              href="/"
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                e.preventDefault();
                navigate({ tab: 'browse', restaurantId: null });
              }}
              tabIndex={-1}
              aria-hidden="true"
              className="shrink-0"
            >
              <img
                src="/brand/svg/mark-on-dark.svg"
                alt=""
                width={36}
                height={36}
                className="h-9 w-9 object-contain"
              />
            </a>

            <div className="flex min-w-0 flex-col items-start">
              <a
                href="/"
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  navigate({ tab: 'browse', restaurantId: null });
                }}
                aria-label="Twiggy Genie home"
                className="text-lg font-bold leading-tight tracking-tight"
              >
                <span className="text-cream">Twiggy</span>{' '}
                <span className="text-gold">Genie</span>
              </a>

              <LocationPopover
                user={user}
                align="left"
                compact
                onUpdated={(updated, preset) => {
                  setUser(updated);
                  setPreview(null);
                  showSuccess(`Location set to ${preset.label}, ${preset.city}.`);
                  void refreshCartAndOrders();
                }}
                onError={showError}
              />
            </div>
          </div>

          <MobileAvatarPopover
            user={user}
            onEditProfile={() => setProfileOpen(true)}
            onConfirmLogout={() => handleLogout()}
          />
        </div>

        {/* Desktop header (>= 768px): progressive collapse before ever wrapping to a 2nd row */}
        <div className="mx-auto hidden max-w-7xl flex-wrap items-center justify-between gap-2.5 px-4 py-3 md:flex lg:gap-4 lg:px-5 lg:py-3.5">
          <div className="flex min-w-0 items-center gap-2.5 lg:gap-4">
            <div className="flex min-w-0 items-center gap-2.5">
              <a
                href="/"
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  navigate({ tab: 'browse', restaurantId: null });
                }}
                tabIndex={-1}
                aria-hidden="true"
                className="shrink-0"
              >
                <img
                  src="/brand/svg/mark-on-dark.svg"
                  alt=""
                  width={36}
                  height={36}
                  className="h-9 w-9 object-contain"
                />
              </a>

              <div className="flex min-w-0 flex-col items-start">
                <a
                  href="/"
                  onClick={(e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                    e.preventDefault();
                    navigate({ tab: 'browse', restaurantId: null });
                  }}
                  aria-label="Twiggy Genie home"
                  className="whitespace-nowrap text-xl font-bold leading-tight tracking-tight min-[910px]:leading-none"
                >
                  <span className="text-cream">Twiggy</span>{' '}
                  <span className="text-gold">Genie</span>
                </a>

                {/* Stage 4 (768px–909px): stack compact location right under the brand name */}
                <div className="min-[910px]:hidden">
                  <LocationPopover
                    user={user}
                    align="left"
                    compact
                    onUpdated={(updated, preset) => {
                      setUser(updated);
                      setPreview(null);
                      showSuccess(`Location set to ${preset.label}, ${preset.city}.`);
                      void refreshCartAndOrders();
                    }}
                    onError={showError}
                  />
                </div>
              </div>
            </div>

            <HeaderNav activeTab={tab} orderCount={liveOrderCount} onNavigate={handleNavTab} />
          </div>

          <div className="flex shrink-0 items-center gap-2 lg:gap-2.5">
            {/* Full inline location (>= 910px) */}
            <div className="hidden min-[910px]:block">
              <LocationPopover
                user={user}
                onUpdated={(updated, preset) => {
                  setUser(updated);
                  setPreview(null);
                  showSuccess(`Location set to ${preset.label}, ${preset.city}.`);
                  void refreshCartAndOrders();
                }}
                onError={showError}
              />
            </div>

            {/* Cart: full label + inline badge (>= 1020px) -> icon-only + top-right gold corner badge (< 1020px) */}
            <button
              type="button"
              onClick={() => setCartOpen(true)}
              title="Cart"
              aria-label={
                cartCount > 0
                  ? `Open cart (${cartCount} item${cartCount === 1 ? '' : 's'})`
                  : 'Open cart'
              }
              className={`relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-royal text-sm font-semibold text-cream ring-1 ring-lavender/45 transition-colors duration-150 hover:bg-lavender hover:text-plum active:scale-[0.97] min-[1020px]:w-auto min-[1020px]:gap-2 min-[1020px]:px-3.5 ${
                isGeniePage ? 'lg:hidden' : ''
              }`}
            >
              <ShoppingBag className="h-4 w-4 shrink-0" />
              <span className="hidden min-[1020px]:inline">Cart</span>
              {cartCount > 0 && (
                <>
                  <span
                    aria-hidden="true"
                    className="absolute -right-1.5 -top-1.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-gold px-1 text-[10px] font-bold leading-none tabular-nums text-plum ring-2 ring-plum min-[1020px]:hidden"
                  >
                    {cartCount}
                  </span>
                  <span className="hidden h-[18px] min-w-[18px] items-center justify-center rounded-full bg-gold px-1.5 text-[11px] font-bold leading-none tabular-nums text-plum min-[1020px]:inline-flex">
                    {cartCount}
                  </span>
                </>
              )}
            </button>

            {/* Profile: full truncated name (>= 1220px) -> tight truncate (1140px+) -> initials (< 1140px) */}
            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              title={user.name || 'Profile'}
              aria-label={`Edit profile (${user.name || 'Profile'})`}
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-2.5 text-sm font-semibold text-cream transition-colors duration-150 hover:border-white/25 hover:bg-white/15 min-[1140px]:gap-2 min-[1140px]:px-3.5"
            >
              <UserRound className="h-4 w-4 shrink-0 text-gold" />
              <span className="min-[1140px]:hidden">{getInitials(user.name, user.email)}</span>
              <span className="hidden max-w-[72px] truncate min-[1140px]:inline min-[1220px]:max-w-[140px]">
                {user.name || 'Profile'}
              </span>
              <DietBadge diet={user.diet} />
            </button>

            <LogoutPopover onConfirmLogout={() => handleLogout()} />
          </div>
        </div>

        {/* Active guards: compact single-line strip on mobile, wrapped bar on desktop */}
        <div className="border-t border-white/10 bg-royal/60">
          {/* Mobile (< 768px): concise labels so guards fit on one line at 360px */}
          <div className="no-scrollbar flex flex-nowrap items-center gap-2 overflow-x-auto whitespace-nowrap px-4 py-1.5 text-[11px] tabular-nums text-cream/90 md:hidden">
            <span className="shrink-0 font-semibold text-gold">Guards:</span>
            <span className="shrink-0 capitalize">{user.diet}</span>
            <span className="shrink-0 text-cream/45">•</span>
            <span className="shrink-0">
              {user.allergens.length > 0
                ? `No ${user.allergens.map(formatAllergen).join(', ')}`
                : 'No allergens'}
            </span>
            {user.default_budget !== null && (
              <>
                <span className="shrink-0 text-cream/45">•</span>
                <span className="shrink-0">≤ {formatINR(user.default_budget)}</span>
              </>
            )}
          </div>

          {/* Desktop (>= 768px) */}
          <div className="mx-auto hidden max-w-7xl flex-wrap items-center gap-2 px-5 py-1.5 text-xs tabular-nums text-cream/90 md:flex">
            <span className="font-semibold text-gold">Active guards:</span>
            <span className="capitalize">Diet: {user.diet}</span>
            <span className="text-cream/45">•</span>
            <span>
              Blocked allergens:{' '}
              {user.allergens.length > 0
                ? user.allergens.map(formatAllergen).join(', ')
                : 'none'}
            </span>
            {user.default_budget !== null && (
              <>
                <span className="text-cream/45">•</span>
                <span>Budget: {formatINR(user.default_budget)}</span>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main Content (scrolls cleanly between fixed header and bottom bars on mobile) */}
      <main
        ref={mainRef}
        className={`mx-auto min-h-0 w-full max-w-7xl flex-1 overflow-x-hidden md:overflow-visible md:px-5 ${
          isGeniePage
            ? 'flex flex-col overflow-hidden p-0 md:py-5'
            : 'overflow-y-auto px-3.5 py-4 sm:px-5 md:py-7'
        }`}
      >
        {tab === 'browse' ? (
          selectedRestaurantId ? (
            <Suspense fallback={<ViewFallback />}>
              <MenuView
                restaurantId={selectedRestaurantId}
                user={user}
                cart={cart}
                onBack={() => navigate({ tab: 'browse', restaurantId: null })}
                onAddItem={handleAddItem}
                onUpdateItem={handleUpdateItem}
                onError={showError}
              />
            </Suspense>
          ) : (
            <RestaurantsView
              user={user}
              mealContext={mealContext}
              onSelectRestaurant={handleSelectRestaurant}
              onOpenGenie={() => handleNavTab('genie')}
              onError={showError}
            />
          )
        ) : tab === 'genie' ? (
          <div className="flex min-h-0 flex-1 flex-col gap-5 lg:flex-row">
            <div className="flex min-h-0 min-w-0 flex-1 flex-col md:min-h-[360px] lg:min-h-0">
              <Suspense fallback={<ViewFallback />}>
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
              </Suspense>
            </div>

            <aside className="hidden w-full shrink-0 md:block lg:h-full lg:w-[30%] lg:min-w-[300px] lg:max-w-[360px]">
              <Suspense fallback={<ViewFallback />}>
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
              </Suspense>
            </aside>
          </div>
        ) : (
          <Suspense fallback={<ViewFallback />}>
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
          </Suspense>
        )}
      </main>

      <div
        aria-hidden={hideMobileChrome}
        className={`shrink-0 transition-[max-height,opacity,visibility] duration-[180ms] ease-out motion-reduce:transition-none md:hidden ${
          hideMobileChrome
            ? 'pointer-events-none invisible max-h-0 overflow-hidden opacity-0'
            : 'visible max-h-[160px] opacity-100'
        }`}
      >
        <MobileCartBar cart={cart} onOpen={() => setCartOpen(true)} />
        <MobileBottomNav
          activeTab={tab}
          orderCount={liveOrderCount}
          onNavigate={handleNavTab}
        />
      </div>

      {cartMounted && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {profileMounted && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {toast && (
        <div
          role={toast.kind === 'error' ? 'alert' : 'status'}
          className={`animate-toast-in fixed left-3 right-3 z-50 flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-sm font-semibold text-cream shadow-xl md:bottom-6 md:left-auto md:right-6 md:max-w-md ${
            showMobileCartBar ? 'bottom-[132px]' : hideMobileChrome ? 'bottom-4' : 'bottom-[72px]'
          } ${
            toast.kind === 'error'
              ? 'border-rose-300/85 bg-[#4A1525]'
              : 'border-gold/80 bg-plum'
          }`}
        >
          {toast.kind === 'error' ? (
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-300" />
          ) : (
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-gold" />
          )}
          <span className="flex-1 leading-snug">{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="rounded-lg p-1 text-cream/70 transition-colors hover:bg-white/10 hover:text-cream"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      <FloatingScrollbar />
    </div>
  );
}
