import { api, ApiRequestError } from './api';
import {
  CUISINES,
  type AgentPlan,
  type ChatDisplayTurn,
  type ChatSseEvent,
  type ConversationSummary,
  type MenuDish,
  type RestaurantSummary,
  type User,
} from './types';

const SIM_STORAGE_KEY = 'twiggy_sim_chats_v1';

interface StoredSimConversation {
  summary: ConversationSummary;
  turns: ChatDisplayTurn[];
}

function loadSimStore(): StoredSimConversation[] {
  try {
    const raw = localStorage.getItem(SIM_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as StoredSimConversation[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveSimStore(items: StoredSimConversation[]): void {
  try {
    localStorage.setItem(SIM_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota issues
  }
}

function uid(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(16).slice(2, 10);
  return `${prefix}-${rand}`;
}

export function listSimConversations(): ConversationSummary[] {
  return loadSimStore()
    .map((c) => c.summary)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export function createSimConversation(title?: string): ConversationSummary {
  const now = new Date().toISOString();
  const cleanTitle = title?.trim() || 'New chat (sim)';
  const summary: ConversationSummary = {
    id: uid('sim'),
    title: cleanTitle,
    title_is_auto: !title?.trim(),
    active_plan: null,
    message_count: 0,
    last_message_preview: null,
    created_at: now,
    updated_at: now,
  };
  const store = loadSimStore();
  store.unshift({ summary, turns: [] });
  saveSimStore(store);
  return summary;
}

export function getSimConversation(id: string): StoredSimConversation | null {
  return loadSimStore().find((c) => c.summary.id === id) ?? null;
}

export function renameSimConversation(id: string, title: string): ConversationSummary | null {
  const store = loadSimStore();
  const found = store.find((c) => c.summary.id === id);
  if (!found) return null;
  found.summary.title = title.trim();
  found.summary.title_is_auto = false;
  found.summary.updated_at = new Date().toISOString();
  saveSimStore(store);
  return { ...found.summary };
}

export function deleteSimConversation(id: string): void {
  saveSimStore(loadSimStore().filter((c) => c.summary.id !== id));
}

export function persistSimConversationTurns(
  id: string,
  turns: ChatDisplayTurn[],
  activePlan: AgentPlan | null,
  title?: string,
): void {
  const store = loadSimStore();
  const found = store.find((c) => c.summary.id === id);
  if (!found) return;
  found.turns = turns;
  found.summary.active_plan = activePlan;
  found.summary.message_count = turns.length;
  found.summary.last_message_preview = turns[turns.length - 1]?.text.slice(0, 80) ?? null;
  if (title) {
    found.summary.title = title;
    found.summary.title_is_auto = true;
  }
  found.summary.updated_at = new Date().toISOString();
  saveSimStore(store);
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const id = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(id);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function extractErrorPayload(err: unknown): Record<string, unknown> {
  if (err instanceof ApiRequestError) {
    return {
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      },
    };
  }
  return {
    error: {
      code: 'SIM_ERROR',
      message: err instanceof Error ? err.message : 'Unexpected simulator error',
    },
  };
}

function autoTitle(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return 'New chat (sim)';
  return clean.length > 44 ? `${clean.slice(0, 41).trimEnd()}...` : clean;
}

/**
 * Frontend-only SSE simulator that emits the exact backend `ChatSseEvent` contract
 * while calling real commerce REST APIs (catalog, cart, preview, orders) so Showcase
 * updates, Live Cart sync, and backend safety guardrails can be tested without an LLM.
 */
export async function runSimulatedTurn(options: {
  conversationId: string;
  content: string;
  user: User;
  titleIsAuto: boolean;
  lastRestaurantId?: string | null;
  lastDishes?: MenuDish[];
  signal?: AbortSignal;
  onEvent: (event: ChatSseEvent) => void;
}): Promise<void> {
  const { conversationId, content, user, titleIsAuto, signal, onEvent } = options;
  const startedAt = Date.now();
  const lower = content.toLowerCase();
  let toolCount = 0;

  const emitDelta = async (text: string) => {
    const words = text.split(/(\s+)/);
    for (const chunk of words) {
      await wait(16, signal);
      onEvent({ type: 'delta', text: chunk });
    }
  };

  onEvent({
    type: 'meta',
    conversation_id: conversationId,
    user_message_id: uid('sim-u'),
    turn_id: uid('sim-t'),
  });
  await wait(120, signal);

  const restaurantMatch = content.match(/\b(R\d{3})\b/i);
  const dishMatch = content.match(/\b(D\d{4})\b/i);
  const budgetMatch = lower.match(/(?:under|below|max|<=|₹|rs\.?)\s*(\d{2,4})/);
  const etaMatch = lower.match(/(?:in|within|under|<=)\s*(\d{1,3})\s*(?:min|mins|minutes)/);
  const matchedCuisine = CUISINES.find((c) => lower.includes(c.toLowerCase()));
  const wantsOpen = /\b(open|near|nearest|closest|now)\b/.test(lower);
  const wantsVeg = /\bveg\b/.test(lower) && !/\bnon[\s-]?veg\b/.test(lower);
  const wantsJain = /\bjain\b/.test(lower);
  const wantsSpicy = /\bspicy|hot\b/.test(lower);
  const wantsClear = /\bclear\s+cart|empty\s+cart\b/.test(lower);
  const wantsViewCart = /\b(view|show|my)\s+cart\b/.test(lower) || lower.trim() === 'cart';
  const wantsPreview = /\b(preview|checkout|place\s+order|confirm)\b/.test(lower);
  const wantsOrders = /\b(track|orders|order\s+status)\b/.test(lower);
  const wantsAdd = /\badd\b/.test(lower) || Boolean(dishMatch);

  const runTool = async (
    name: string,
    args: Record<string, unknown>,
    fn: () => Promise<Record<string, unknown>>,
  ): Promise<{ isError: boolean; result: Record<string, unknown> }> => {
    const id = uid('tc');
    toolCount += 1;
    onEvent({ type: 'tool_call', id, name, arguments: args });
    await wait(240, signal);
    try {
      const result = await fn();
      onEvent({ type: 'tool_result', id, name, is_error: false, result });
      return { isError: false, result };
    } catch (err) {
      const payload = extractErrorPayload(err);
      onEvent({ type: 'tool_result', id, name, is_error: true, result: payload });
      return { isError: true, result: payload };
    }
  };

  let reply = '';
  let plan: AgentPlan | null = null;

  if (wantsClear) {
    plan = {
      goal: 'Clear active cart',
      steps: [{ id: 's1', title: 'Clear cart', status: 'in_progress' }],
    };
    onEvent({ type: 'plan', plan });
    const res = await runTool('clear_cart', {}, async () => {
      const cart = await api.clearCart();
      return cart as unknown as Record<string, unknown>;
    });
    plan = {
      ...plan,
      steps: [{ id: 's1', title: 'Clear cart', status: res.isError ? 'failed' : 'done' }],
    };
    onEvent({ type: 'plan', plan });
    reply = res.isError
      ? 'Could not clear your cart. Check the tool trace above for details.'
      : 'Cleared your cart — the Live Cart panel is now empty.';
  } else if (wantsViewCart) {
    plan = {
      goal: 'Check active cart',
      steps: [{ id: 's1', title: 'Load cart', status: 'in_progress' }],
    };
    onEvent({ type: 'plan', plan });
    const res = await runTool('view_cart', {}, async () => {
      const cart = await api.getCart();
      return cart as unknown as Record<string, unknown>;
    });
    plan = {
      ...plan,
      steps: [{ id: 's1', title: 'Load cart', status: res.isError ? 'failed' : 'done' }],
    };
    onEvent({ type: 'plan', plan });
    if (res.isError) {
      reply = 'Could not load your cart right now.';
    } else {
      const items = (res.result.items as unknown[] | undefined) ?? [];
      const total = Number(res.result.total_inr ?? 0);
      reply =
        items.length === 0
          ? 'Your cart is empty. Ask me for restaurants or dishes to add something!'
          : `You have ${items.length} line item(s) totaling ₹${total}. Say "preview order" or click Preview Order on the right when ready.`;
    }
  } else if (wantsPreview) {
    plan = {
      goal: 'Preview order safely',
      steps: [
        { id: 's1', title: 'Validate cart & lock confirmation', status: 'in_progress' },
        { id: 's2', title: 'Wait for explicit confirmation', status: 'pending' },
      ],
    };
    onEvent({ type: 'plan', plan });
    const res = await runTool('preview_order', {}, async () => {
      const preview = await api.previewOrder();
      return preview as unknown as Record<string, unknown>;
    });
    plan = {
      ...plan,
      steps: [
        {
          id: 's1',
          title: 'Validate cart & lock confirmation',
          status: res.isError ? 'failed' : 'done',
        },
        {
          id: 's2',
          title: 'Wait for explicit confirmation',
          status: res.isError ? 'skipped' : 'in_progress',
        },
      ],
    };
    onEvent({ type: 'plan', plan });
    if (res.isError) {
      const errObj = res.result.error as { message?: string } | undefined;
      reply = `Cannot preview order: ${errObj?.message ?? 'Check the tool trace.'}`;
    } else {
      const total = Number(res.result.total_inr ?? 0);
      const hv = Boolean(res.result.requires_high_value_reconfirm);
      reply = hv
        ? `Preview locked in the showcase above for ₹${total}. Because this exceeds ₹2,000, use Preview Order on the right to explicitly confirm before placing.`
        : `Preview locked in the showcase above for ₹${total} (ETA ${res.result.eta_minutes} min). I will not place the order automatically — confirm via the Preview Order modal when ready.`;
    }
  } else if (wantsOrders) {
    plan = {
      goal: 'Check recent orders',
      steps: [{ id: 's1', title: 'Fetch orders', status: 'in_progress' }],
    };
    onEvent({ type: 'plan', plan });
    const res = await runTool('list_orders', { limit: 10 }, async () => {
      const orders = await api.listOrders(10, 0);
      return { orders, count: orders.length };
    });
    plan = {
      ...plan,
      steps: [{ id: 's1', title: 'Fetch orders', status: res.isError ? 'failed' : 'done' }],
    };
    onEvent({ type: 'plan', plan });
    const orders = (res.result.orders as Array<{ status?: string; restaurant_name?: string }> | undefined) ?? [];
    reply = res.isError
      ? 'Could not fetch orders.'
      : orders.length === 0
        ? 'You have no orders yet.'
        : `Found ${orders.length} order(s). Latest: ${orders[0].restaurant_name ?? 'Order'} (${orders[0].status ?? 'UNKNOWN'}).`;
  } else if (wantsAdd) {
    let targetDishId = dishMatch?.[1]?.toUpperCase();
    const cachedDishes = options.lastDishes ?? [];
    if (!targetDishId && cachedDishes.length > 0) {
      if (/\bcheapest\b/.test(lower)) {
        const safe = cachedDishes.filter((d) => d.compatible_with_profile);
        targetDishId = (safe.length ? safe : cachedDishes).sort((a, b) => a.price - b.price)[0]?.id;
      } else {
        targetDishId = cachedDishes.find((d) => lower.includes(d.name.toLowerCase()))?.id;
        if (!targetDishId) {
          targetDishId = cachedDishes.find((d) => d.compatible_with_profile)?.id ?? cachedDishes[0]?.id;
        }
      }
    }

    plan = {
      goal: 'Add dish to cart',
      steps: [
        { id: 's1', title: targetDishId ? `Add ${targetDishId}` : 'Find matching dish', status: 'in_progress' },
        { id: 's2', title: 'Sync Live Cart', status: 'pending' },
      ],
    };
    onEvent({ type: 'plan', plan });

    if (!targetDishId) {
      plan = {
        ...plan,
        steps: [
          { id: 's1', title: 'Find matching dish', status: 'failed' },
          { id: 's2', title: 'Sync Live Cart', status: 'skipped' },
        ],
      };
      onEvent({ type: 'plan', plan });
      reply = 'Tell me a dish ID (e.g. "add D0001") or ask me to open a restaurant menu first.';
    } else {
      const qtyMatch = lower.match(/\b(\d{1,2})\s*(?:x|qty|plates?|bowls?)?\b/);
      const quantity = qtyMatch && !dishMatch?.[1]?.includes(qtyMatch[1]) ? Math.min(10, Math.max(1, Number(qtyMatch[1]))) : 1;
      const res = await runTool(
        'add_to_cart',
        { dish_id: targetDishId, quantity },
        async () => (await api.addCartItem(targetDishId!, quantity)) as unknown as Record<string, unknown>,
      );
      plan = {
        ...plan,
        steps: [
          { id: 's1', title: `Add ${targetDishId}`, status: res.isError ? 'failed' : 'done' },
          { id: 's2', title: 'Sync Live Cart', status: res.isError ? 'skipped' : 'done' },
        ],
      };
      onEvent({ type: 'plan', plan });
      if (res.isError) {
        const errObj = res.result.error as { code?: string; message?: string } | undefined;
        reply = `Backend guardrail blocked adding ${targetDishId} (${errObj?.code ?? 'ERROR'}): ${errObj?.message ?? 'Check the tool trace.'}`;
      } else {
        reply = `Added ${quantity} × ${targetDishId} to your cart! Total is now ₹${res.result.total_inr}. Check the Live Cart card on the right.`;
      }
    }
  } else if (restaurantMatch || (/\bmenu\b/.test(lower) && options.lastRestaurantId)) {
    const rid = restaurantMatch?.[1]?.toUpperCase() ?? options.lastRestaurantId!;
    const maxPrice = budgetMatch ? Number(budgetMatch[1]) : undefined;
    plan = {
      goal: `Inspect menu for ${rid}`,
      steps: [
        { id: 's1', title: `Load menu (${rid})`, status: 'in_progress' },
        { id: 's2', title: 'Update visual showcase', status: 'pending' },
      ],
    };
    onEvent({ type: 'plan', plan });

    const menuArgs: Record<string, unknown> = {
      restaurant_id: rid,
      safe_only: true,
      ...(maxPrice ? { max_price: maxPrice } : {}),
      ...(wantsVeg ? { veg_only: true } : {}),
      ...(wantsJain ? { jain_only: true } : {}),
      ...(wantsSpicy ? { min_spice: 3 } : {}),
    };
    const res = await runTool('get_menu', menuArgs, async () => {
      const menu = await api.getMenu(rid, {
        safe_only: true,
        max_price: maxPrice,
        veg_only: wantsVeg,
        jain_only: wantsJain,
        min_spice: wantsSpicy ? 3 : undefined,
      });
      return { restaurant: menu.restaurant, dishes: menu.dishes };
    });
    plan = {
      ...plan,
      steps: [
        { id: 's1', title: `Load menu (${rid})`, status: res.isError ? 'failed' : 'done' },
        { id: 's2', title: 'Update visual showcase', status: res.isError ? 'skipped' : 'done' },
      ],
    };
    onEvent({ type: 'plan', plan });
    if (res.isError) {
      reply = `Could not load menu for ${rid}.`;
    } else {
      const dishes = (res.result.dishes as MenuDish[] | undefined) ?? [];
      const restaurant = res.result.restaurant as RestaurantSummary | undefined;
      reply = dishes.length
        ? `Showing ${dishes.length} safe dish(es) from ${restaurant?.name ?? rid} in the showcase above. Say "add first dish" or "add DXXXX" to test Live Cart.`
        : `No safe dishes matched those filters at ${restaurant?.name ?? rid}.`;
    }
  } else {
    // Search restaurants (+ inspect top open restaurant menu when dish intent hints appear)
    const maxEta = etaMatch ? Number(etaMatch[1]) : undefined;
    const maxPrice = budgetMatch ? Number(budgetMatch[1]) : undefined;
    const inspectMenu = Boolean(maxPrice || wantsSpicy || wantsJain);

    plan = {
      goal: 'Find matching options for you',
      steps: [
        { id: 's1', title: 'Search restaurants', status: 'in_progress' },
        ...(inspectMenu ? [{ id: 's2', title: 'Check safe dishes', status: 'pending' as const }] : []),
        { id: 's3', title: 'Update showcase strip', status: 'pending' },
      ],
    };
    onEvent({ type: 'plan', plan });

    const searchArgs: Record<string, unknown> = {
      city: user.city,
      ...(matchedCuisine ? { cuisine: matchedCuisine } : {}),
      ...(wantsOpen || maxEta ? { open_only: true } : {}),
      ...(wantsVeg ? { veg_only: true } : {}),
      ...(maxEta ? { max_eta_minutes: maxEta } : {}),
      limit: 12,
    };

    const searchRes = await runTool('search_restaurants', searchArgs, async () => {
      const restaurants = await api.searchRestaurants({
        city: user.city,
        cuisine: matchedCuisine,
        open_only: wantsOpen || Boolean(maxEta),
        veg_only: wantsVeg,
        max_eta_minutes: maxEta,
        limit: 12,
      });
      return { restaurants, count: restaurants.length };
    });

    if (searchRes.isError) {
      plan = {
        ...plan,
        steps: plan.steps.map((s) =>
          s.id === 's1' ? { ...s, status: 'failed' } : { ...s, status: 'skipped' },
        ),
      };
      onEvent({ type: 'plan', plan });
      reply =
        'Simulated turn tried calling the real backend catalog API, but it could not be reached. Start PostgreSQL + backend on port 8080 to test live data.';
    } else {
      const restaurants = (searchRes.result.restaurants as RestaurantSummary[] | undefined) ?? [];
      if (inspectMenu && restaurants.length > 0) {
        const pick = restaurants.find((r) => r.is_open) ?? restaurants[0];
        plan = {
          ...plan,
          steps: [
            { id: 's1', title: 'Search restaurants', status: 'done' },
            { id: 's2', title: `Check safe dishes (${pick.id})`, status: 'in_progress' },
            { id: 's3', title: 'Update showcase strip', status: 'pending' },
          ],
        };
        onEvent({ type: 'plan', plan });

        const menuRes = await runTool(
          'get_menu',
          {
            restaurant_id: pick.id,
            safe_only: true,
            ...(maxPrice ? { max_price: maxPrice } : {}),
            ...(wantsVeg ? { veg_only: true } : {}),
            ...(wantsJain ? { jain_only: true } : {}),
            ...(wantsSpicy ? { min_spice: 3 } : {}),
          },
          async () => {
            const menu = await api.getMenu(pick.id, {
              safe_only: true,
              max_price: maxPrice,
              veg_only: wantsVeg,
              jain_only: wantsJain,
              min_spice: wantsSpicy ? 3 : undefined,
            });
            return { restaurant: menu.restaurant, dishes: menu.dishes };
          },
        );

        plan = {
          ...plan,
          steps: [
            { id: 's1', title: 'Search restaurants', status: 'done' },
            {
              id: 's2',
              title: `Check safe dishes (${pick.id})`,
              status: menuRes.isError ? 'failed' : 'done',
            },
            { id: 's3', title: 'Update showcase strip', status: 'done' },
          ],
        };
        onEvent({ type: 'plan', plan });

        const dishes = (menuRes.result.dishes as MenuDish[] | undefined) ?? [];
        reply =
          dishes.length > 0
            ? `Found ${dishes.length} safe dish(es) at ${pick.name} (${pick.eta_minutes ?? '?'} min ETA) matching your filters. I updated the showcase above — click any dish to add it, or say "add first dish".`
            : `Checked ${pick.name} (${pick.id}), and no safe dishes matched all filters. Try relaxing the price or spice limit, or ask for another restaurant.`;
      } else {
        plan = {
          ...plan,
          steps: [
            { id: 's1', title: 'Search restaurants', status: 'done' },
            ...(inspectMenu ? [{ id: 's2', title: 'Check safe dishes', status: 'skipped' as const }] : []),
            { id: 's3', title: 'Update showcase strip', status: 'done' },
          ],
        };
        onEvent({ type: 'plan', plan });
        reply =
          restaurants.length > 0
            ? `Updated the showcase above with ${restaurants.length} restaurant(s) in ${user.city}. Click any card to view its menu, or tell me your budget/spice preference (e.g. "spicy veg under ₹300").`
            : `No restaurants matched in ${user.city}. Try broadening your filters or switching city in your profile.`;
      }
    }
  }

  await emitDelta(reply);

  if (titleIsAuto) {
    onEvent({
      type: 'title',
      title: autoTitle(content),
      auto_generated: true,
    });
  }

  onEvent({
    type: 'done',
    message_id: uid('sim-a'),
    status: 'completed',
    finish_reason: 'stop',
    total_tool_calls: toolCount,
    prompt_tokens: null,
    completion_tokens: null,
    latency_ms: Date.now() - startedAt,
  });
}
