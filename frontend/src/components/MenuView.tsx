import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Clock,
  FunnelX,
  Info,
  Minus,
  Plus,
  Search,
  ShieldAlert,
  Star,
  X,
} from 'lucide-react';
import { api } from '../api';
import { getDishImage, getRestaurantCover, resolveImageUrl } from '../dishImages';
import { formatErrorMessage } from '../errors';
import type { CartView, MenuDish, RestaurantSummary, User } from '../types';
import {
  CornerBracket,
  formatAllergen,
  formatBlockReason,
  formatINR,
  formatPriceRange,
  SpiceMeter,
  VegIndicator,
} from './Badges';
import { LazyPicture } from './LazyPicture';
import { MenuFilterPopover, type MenuFilterValues } from './MenuFilterPopover';
import { SortDropdown, type SortDropdownOption } from './SortDropdown';

interface MenuViewProps {
  restaurantId: string;
  user: User;
  cart: CartView | null;
  onBack: () => void;
  onAddItem: (dishId: string) => Promise<void>;
  onUpdateItem: (dishId: string, quantity: number) => Promise<void>;
  onError: (msg: string) => void;
}

type MenuSortOption = 'recommended' | 'price_asc' | 'price_desc' | 'rating_desc' | 'prep_asc';

const MENU_SORT_OPTIONS: SortDropdownOption<MenuSortOption>[] = [
  { value: 'recommended', label: 'Recommended', short: 'Recommended' },
  { value: 'price_asc', label: 'Price: Low to high', short: 'Low–High' },
  { value: 'price_desc', label: 'Price: High to low', short: 'High–Low' },
  { value: 'rating_desc', label: 'Highest rated', short: 'Top rated' },
  { value: 'prep_asc', label: 'Fastest prep', short: 'Fastest' },
];

const VARIANT_SECTIONS: { id: string; label: string; suffix: RegExp | null }[] = [
  { id: 'specials', label: 'Specials', suffix: /\s*\(Special\)\s*$/i },
  { id: 'combos', label: 'Combos', suffix: /\s*\(Combo\)\s*$/i },
  { id: 'classics', label: "Chef's Classics", suffix: null },
  { id: 'regular', label: 'Regular', suffix: /\s*\(Regular\)\s*$/i },
  { id: 'large', label: 'Large', suffix: /\s*\(Large\)\s*$/i },
];

const ANY_VARIANT_RE = /\s*\((Regular|Large|Special|Combo)\)\s*$/i;

interface MenuSection {
  id: string;
  label: string;
  dishes: MenuDish[];
  restricted?: boolean;
}

function sortDishes(dishes: MenuDish[], sortBy: MenuSortOption): MenuDish[] {
  if (sortBy === 'recommended') return dishes;
  const copy = [...dishes];
  switch (sortBy) {
    case 'price_asc':
      return copy.sort((a, b) => a.price - b.price || b.rating - a.rating);
    case 'price_desc':
      return copy.sort((a, b) => b.price - a.price || b.rating - a.rating);
    case 'rating_desc':
      return copy.sort((a, b) => b.rating - a.rating || a.price - b.price);
    case 'prep_asc':
      return copy.sort((a, b) => a.prep_minutes - b.prep_minutes || b.rating - a.rating);
  }
}

function groupDishesIntoSections(
  dishes: MenuDish[],
  restaurantClosed: boolean,
  sortBy: MenuSortOption,
): MenuSection[] {
  const buckets = new Map<string, MenuDish[]>();
  const restricted: MenuDish[] = [];

  for (const dish of dishes) {
    if (!restaurantClosed && !dish.compatible_with_profile) {
      restricted.push(dish);
      continue;
    }
    let matchedId = 'classics';
    for (const sec of VARIANT_SECTIONS) {
      if (sec.suffix && sec.suffix.test(dish.name)) {
        matchedId = sec.id;
        break;
      }
      if (!sec.suffix && !ANY_VARIANT_RE.test(dish.name)) {
        matchedId = sec.id;
        break;
      }
    }
    const list = buckets.get(matchedId) ?? [];
    list.push(dish);
    buckets.set(matchedId, list);
  }

  const sections: MenuSection[] = [];
  for (const sec of VARIANT_SECTIONS) {
    const items = buckets.get(sec.id);
    if (items && items.length > 0) {
      sections.push({ id: sec.id, label: sec.label, dishes: sortDishes(items, sortBy) });
    }
  }
  if (restricted.length > 0) {
    sections.push({
      id: 'restricted',
      label: 'Not for your profile',
      dishes: sortDishes(restricted, sortBy),
      restricted: true,
    });
  }
  return sections;
}

/** Slot-reel rolling counter: keeps stable keys so digits never remount or skip. */
function RollingQty({ value }: { value: number }) {
  const [state, setState] = useState<{
    current: number;
    prev: number | null;
    dir: 'up' | 'down';
    tick: number;
  }>({ current: value, prev: null, dir: 'up', tick: 0 });
  const clearTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setState((s) => {
      if (value === s.current) return s;
      return {
        current: value,
        prev: s.current,
        dir: value > s.current ? 'up' : 'down',
        tick: s.tick + 1,
      };
    });
  }, [value]);

  useEffect(() => {
    if (state.prev === null) return;
    if (clearTimerRef.current) window.clearTimeout(clearTimerRef.current);
    clearTimerRef.current = window.setTimeout(() => {
      setState((s) => ({ ...s, prev: null }));
    }, 280);
    return () => {
      if (clearTimerRef.current) window.clearTimeout(clearTimerRef.current);
    };
  }, [state.prev, state.tick]);

  const outClass = state.dir === 'up' ? 'animate-roll-out-up' : 'animate-roll-out-down';
  const inClass = state.dir === 'up' ? 'animate-roll-in-up' : 'animate-roll-in-down';

  return (
    <span
      style={{
        maskImage:
          'linear-gradient(to bottom, transparent 0%, black 18%, black 82%, transparent 100%)',
        WebkitMaskImage:
          'linear-gradient(to bottom, transparent 0%, black 18%, black 82%, transparent 100%)',
      }}
      className="relative inline-flex h-5 w-6 items-center justify-center overflow-hidden text-[13px] font-bold leading-none tabular-nums"
    >
      {state.prev !== null && (
        <span
          key={`out-${state.tick}`}
          aria-hidden="true"
          className={`absolute inset-0 flex items-center justify-center ${outClass}`}
        >
          {state.prev}
        </span>
      )}
      <span
        key={`in-${state.tick}`}
        className={`absolute inset-0 flex items-center justify-center ${
          state.tick > 0 ? inClass : ''
        }`}
      >
        {state.current}
      </span>
    </span>
  );
}

/**
 * Fixed-width Add ↔ Stepper morph control (never swaps the number for a spinner).
 * Pairs with optimistic updates in `MenuView` for instant, glitch-free rolls.
 */
function AddToCartButton({
  dishName,
  qty,
  blocked,
  onAdd,
  onUpdate,
}: {
  dishName: string;
  qty: number;
  blocked: boolean;
  onAdd: () => void;
  onUpdate: (nextQty: number) => void;
}) {
  const inCart = qty > 0;
  const lastQtyRef = useRef<number>(qty > 0 ? qty : 1);
  if (qty > 0) lastQtyRef.current = qty;

  const pillRef = useRef<HTMLDivElement>(null);
  const prevQtyRef = useRef(qty);
  useEffect(() => {
    if (qty !== prevQtyRef.current) {
      prevQtyRef.current = qty;
      const el = pillRef.current;
      if (el) {
        el.classList.remove('animate-qty-pop');
        void el.offsetWidth;
        el.classList.add('animate-qty-pop');
      }
    }
  }, [qty]);

  return (
    <div
      ref={pillRef}
      className={`relative h-9 w-[92px] overflow-hidden rounded-xl border shadow-md transition-[background-color,border-color,color,box-shadow,transform] duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] sm:h-8 ${
        blocked
          ? 'border-plum/15 bg-cream-dark text-plum/45 shadow-none'
          : inCart
            ? 'border-royal bg-royal text-cream shadow-md shadow-plum/25'
            : 'border-gold/65 bg-surface text-royal hover:border-royal hover:bg-royal hover:text-cream hover:shadow-lg hover:shadow-plum/20 active:scale-[0.95]'
      }`}
    >
      {/* ADD layer */}
      <button
        type="button"
        disabled={blocked || inCart}
        tabIndex={inCart ? -1 : 0}
        aria-hidden={inCart}
        onClick={onAdd}
        className={`absolute inset-0 inline-flex items-center justify-center gap-1 text-xs font-bold uppercase tracking-wide transition-[opacity,transform] duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
          blocked ? 'cursor-not-allowed' : ''
        } ${
          inCart
            ? 'pointer-events-none -translate-y-2.5 scale-90 opacity-0'
            : 'translate-y-0 scale-100 opacity-100'
        }`}
      >
        {blocked ? (
          'Blocked'
        ) : (
          <>
            <Plus className="h-3.5 w-3.5 stroke-[2.5]" />
            <span>Add</span>
          </>
        )}
      </button>

      {/* Stepper layer (RollingQty never unmounts on increment/decrement) */}
      <div
        aria-hidden={!inCart}
        className={`absolute inset-0 flex items-center justify-between px-1 transition-[opacity,transform] duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
          inCart
            ? 'translate-y-0 scale-100 opacity-100'
            : 'pointer-events-none translate-y-2.5 scale-90 opacity-0'
        }`}
      >
        <button
          type="button"
          disabled={!inCart}
          tabIndex={inCart ? 0 : -1}
          onClick={() => onUpdate(qty - 1)}
          aria-label={`Decrease quantity of ${dishName}`}
          className="flex h-7 w-7 items-center justify-center rounded-lg transition-[background-color,transform] duration-150 hover:bg-white/15 active:scale-90 disabled:opacity-40 sm:h-6 sm:w-6"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>

        <RollingQty value={inCart ? qty : lastQtyRef.current} />

        <button
          type="button"
          disabled={blocked || !inCart}
          tabIndex={inCart ? 0 : -1}
          onClick={() => onUpdate(qty + 1)}
          aria-label={`Increase quantity of ${dishName}`}
          className="flex h-7 w-7 items-center justify-center rounded-lg transition-[background-color,transform] duration-150 hover:bg-white/15 active:scale-90 disabled:opacity-40 sm:h-6 sm:w-6"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

function DishCard({
  dish,
  qty,
  closed,
  blocked,
  userAllergens,
  onAdd,
  onUpdate,
}: {
  dish: MenuDish;
  qty: number;
  closed: boolean;
  blocked: boolean;
  userAllergens: string[];
  onAdd: () => void;
  onUpdate: (nextQty: number) => void;
}) {
  const dishImg = resolveImageUrl(dish.image_key) ?? getDishImage(dish.id, dish.name);

  return (
    <div className="animate-card-enter group relative flex pb-2 pl-1.5 pr-2">
      {/* Japanese-inspired rounded L-bracket (「) hugging the top-left corner */}
      <CornerBracket tone={blocked ? 'blocked' : 'default'} />

      {/* Static symmetrical offset backplate: exact 6px down & 6px right of card canvas */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute bottom-0.5 left-3 right-0.5 top-1.5 rounded-2xl border ${
          blocked
            ? 'border-rose-400/55 bg-rose-100/35'
            : 'border-plum/22 bg-plum/[0.05]'
        }`}
      />

      {/* Full-bleed photo canvas with Restaurant-card proportions & lighter plum fade */}
      <div
        className={`relative flex min-h-[172px] w-full flex-col justify-end overflow-hidden rounded-2xl border bg-plum shadow-sm transition-shadow duration-300 group-hover:shadow-md group-hover:shadow-plum/20 sm:min-h-[196px] ${
          blocked ? 'border-rose-300/45' : 'border-plum/18'
        }`}
      >
        {dishImg && (
          <div className="pointer-events-none absolute inset-0 overflow-hidden">
            <LazyPicture
              basePath={dishImg}
              alt={dish.name}
              width={640}
              height={360}
              className={`h-full w-full object-cover object-center ${
                blocked ? 'grayscale-[65%] opacity-55' : 'group-hover:scale-[1.07]'
              }`}
            />
          </div>
        )}

        {/* Lighter dual-axis plum fade matching Restaurant cards */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t ${
            blocked
              ? 'h-[82%] from-plum/95 via-plum/72 to-transparent'
              : 'h-[74%] from-plum/92 via-plum/48 to-transparent'
          }`}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 w-[60%] bg-gradient-to-r from-plum/44 via-plum/12 to-transparent"
        />

        {/* Top-right floating rating badge */}
        <div className="absolute right-2.5 top-2.5 z-10 inline-flex items-center gap-1 rounded-xl bg-plum/88 px-2.5 py-1 text-xs font-bold leading-none tabular-nums text-gold shadow-sm ring-1 ring-gold/40">
          <Star className="h-3 w-3 fill-gold text-gold" />
          {dish.rating.toFixed(1)}
        </div>

        {/* Bottom typography block sitting cleanly above the protruding price/Add bar */}
        <div className="relative z-10 flex flex-col gap-1 px-3.5 pb-11 pt-12 drop-shadow-[0_1px_2px_rgba(42,18,54,0.85)] sm:pb-10 sm:pt-14">
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium tabular-nums">
            <span className="font-mono text-[10px] text-gold/90">{dish.id}</span>
            <span className="text-cream/45">•</span>
            <span className="whitespace-nowrap text-cream/85">{dish.prep_minutes} min</span>
          </div>

          <h4 className="line-clamp-2 text-[15px] font-bold leading-snug text-cream transition-colors group-hover:text-gold sm:text-[16px]">
            {dish.name}
          </h4>

          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
            <SpiceMeter level={dish.spice_level} onDark />
            {dish.allergens.map((a) => {
              const conflict = userAllergens.includes(a);
              return (
                <span
                  key={a}
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold leading-tight capitalize ${
                    conflict
                      ? 'border-rose-200/80 bg-rose-700/95 text-white'
                      : 'border-white/20 bg-plum/70 text-cream/90'
                  }`}
                >
                  {formatAllergen(a)}
                </span>
              );
            })}
          </div>

          {(closed || dish.blocked_reasons.length > 0) && (
            <div className="flex flex-wrap gap-1 pt-0.5">
              {closed && (
                <span className="inline-flex items-center gap-1 rounded-full border border-rose-200/70 bg-rose-700/95 px-2 py-0.5 text-[10px] font-semibold leading-none text-white">
                  <ShieldAlert className="h-3 w-3 shrink-0" />
                  Restaurant closed
                </span>
              )}
              {!closed &&
                dish.blocked_reasons.map((reason) => (
                  <span
                    key={reason}
                    className="inline-flex items-center gap-1 rounded-full border border-rose-200/70 bg-rose-700/95 px-2 py-0.5 text-[10px] font-semibold leading-none text-white"
                  >
                    <ShieldAlert className="h-3 w-3 shrink-0" />
                    {formatBlockReason(reason, dish.veg_type)}
                  </span>
                ))}
            </div>
          )}
        </div>
      </div>

      {/* Offset top-left Veg + Jain badge breaking 6px past the left edge */}
      <div className="absolute left-0 top-3 z-20 flex items-center gap-1.5">
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-plum/15 bg-surface/95 px-2 py-1 shadow-md">
          <VegIndicator type={dish.veg_type} />
          {dish.jain_friendly && (
            <span className="text-[10px] font-bold uppercase tracking-wider leading-none text-royal">
              Jain
            </span>
          )}
        </span>
      </div>

      {/* Offset bottom-right floating Price + morphing Add / stepper module */}
      <div className="absolute bottom-0 right-3 z-20 inline-flex items-center gap-1.5">
        <span className="inline-flex h-9 items-center rounded-xl border border-gold/55 bg-plum px-2.5 text-xs font-bold leading-none tabular-nums text-gold shadow-md sm:h-8">
          {formatINR(dish.price)}
        </span>

        <AddToCartButton
          dishName={dish.name}
          qty={qty}
          blocked={blocked}
          onAdd={onAdd}
          onUpdate={onUpdate}
        />
      </div>
    </div>
  );
}

export function MenuView({
  restaurantId,
  user,
  cart,
  onBack,
  onAddItem,
  onUpdateItem,
  onError,
}: MenuViewProps) {
  const [restaurant, setRestaurant] = useState<RestaurantSummary | null>(null);
  const [dishes, setDishes] = useState<MenuDish[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [optimisticQty, setOptimisticQty] = useState<Record<string, number>>({});
  const targetQtyRef = useRef<Map<string, number>>(new Map());
  const inFlightRef = useRef<Set<string>>(new Set());

  // Filters, category tab & sort
  const [dishQuery, setDishQuery] = useState('');
  const [safeOnly, setSafeOnly] = useState(false);
  const [vegOnly, setVegOnly] = useState(false);
  const [jainOnly, setJainOnly] = useState(false);
  const [maxPrice, setMaxPrice] = useState('');
  const [maxSpice, setMaxSpice] = useState('');
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [sortBy, setSortBy] = useState<MenuSortOption>('recommended');

  useEffect(() => {
    setHasLoadedOnce(false);
    setActiveCategory('all');
    setSortBy('recommended');
  }, [restaurantId]);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await api.getMenu(restaurantId, {
          safe_only: safeOnly,
          veg_only: vegOnly,
          jain_only: jainOnly,
          max_price: maxPrice ? Number(maxPrice) : undefined,
          max_spice: maxSpice !== '' ? Number(maxSpice) : undefined,
        });
        if (!cancelled) {
          setRestaurant(res.restaurant);
          setDishes(res.dishes);
          setHasLoadedOnce(true);
        }
      } catch (err) {
        if (!cancelled) {
          onError(formatErrorMessage(err, 'Failed to load menu.'));
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [restaurantId, safeOnly, vegOnly, jainOnly, maxPrice, maxSpice, onError]);

  function getServerQty(dishId: string): number {
    if (!cart || cart.restaurant?.id !== restaurantId) return 0;
    return cart.items.find((i) => i.dish_id === dishId)?.quantity ?? 0;
  }

  function getQtyInCart(dishId: string): number {
    return optimisticQty[dishId] ?? getServerQty(dishId);
  }

  function setDishQtyOptimistic(dishId: string, desiredQty: number) {
    const clamped = Math.max(0, Math.min(50, desiredQty));
    const serverQtyAtStart = getServerQty(dishId);
    targetQtyRef.current.set(dishId, clamped);
    setOptimisticQty((prev) => ({ ...prev, [dishId]: clamped }));

    if (inFlightRef.current.has(dishId)) return;
    inFlightRef.current.add(dishId);

    void (async () => {
      let currentServerQty = serverQtyAtStart;
      try {
        while (targetQtyRef.current.has(dishId)) {
          const target = targetQtyRef.current.get(dishId)!;
          targetQtyRef.current.delete(dishId);
          if (target === currentServerQty) continue;
          if (currentServerQty === 0 && target > 0) {
            await onAddItem(dishId);
            currentServerQty = 1;
            if (target !== 1) {
              await onUpdateItem(dishId, target);
              currentServerQty = target;
            }
          } else {
            await onUpdateItem(dishId, target);
            currentServerQty = target;
          }
        }
      } finally {
        inFlightRef.current.delete(dishId);
        targetQtyRef.current.delete(dishId);
        setOptimisticQty((prev) => {
          if (!(dishId in prev)) return prev;
          const next = { ...prev };
          delete next[dishId];
          return next;
        });
      }
    })();
  }

  const filterValues: MenuFilterValues = {
    safeOnly,
    vegOnly,
    jainOnly,
    maxPrice,
    maxSpice,
  };

  function handleFilterChange<K extends keyof MenuFilterValues>(
    key: K,
    value: MenuFilterValues[K],
  ) {
    switch (key) {
      case 'safeOnly':
        setSafeOnly(value as boolean);
        break;
      case 'vegOnly':
        setVegOnly(value as boolean);
        break;
      case 'jainOnly':
        setJainOnly(value as boolean);
        break;
      case 'maxPrice':
        setMaxPrice(value as string);
        break;
      case 'maxSpice':
        setMaxSpice(value as string);
        break;
    }
  }

  function resetPopupFilters() {
    setSafeOnly(false);
    setVegOnly(false);
    setJainOnly(false);
    setMaxPrice('');
    setMaxSpice('');
  }

  function resetAllFilters() {
    resetPopupFilters();
    setDishQuery('');
    setActiveCategory('all');
    setSortBy('recommended');
  }

  const popupFilterCount =
    (safeOnly ? 1 : 0) +
    (vegOnly ? 1 : 0) +
    (jainOnly ? 1 : 0) +
    (maxPrice ? 1 : 0) +
    (maxSpice !== '' ? 1 : 0);

  const extraChips: { key: string; label: string; onClear: () => void }[] = [];
  if (maxPrice) {
    extraChips.push({
      key: 'price',
      label: `≤ ${formatINR(Number(maxPrice))}`,
      onClear: () => setMaxPrice(''),
    });
  }
  if (maxSpice !== '') {
    extraChips.push({
      key: 'spice',
      label: maxSpice === '0' ? 'No spice' : `Spice ≤ ${maxSpice}`,
      onClear: () => setMaxSpice(''),
    });
  }

  const hasAnyActiveFilter = Boolean(
    dishQuery.trim() ||
      popupFilterCount > 0 ||
      activeCategory !== 'all' ||
      sortBy !== 'recommended',
  );

  const trimmedQuery = dishQuery.trim().toLowerCase();
  const visibleDishes = useMemo(
    () =>
      trimmedQuery
        ? dishes.filter((d) => d.name.toLowerCase().includes(trimmedQuery))
        : dishes,
    [dishes, trimmedQuery],
  );

  const restaurantClosed = restaurant ? !restaurant.is_open : false;
  const allSections = useMemo(
    () => groupDishesIntoSections(visibleDishes, restaurantClosed, sortBy),
    [visibleDishes, restaurantClosed, sortBy],
  );

  const primarySections = allSections.filter((s) => !s.restricted);
  const restrictedSection = allSections.find((s) => s.restricted) ?? null;
  const primaryTotal = primarySections.reduce((sum, s) => sum + s.dishes.length, 0);

  // If a filter emptied the currently selected category, fall back cleanly to `all`.
  const resolvedCategory =
    activeCategory !== 'all' && !allSections.some((s) => s.id === activeCategory)
      ? 'all'
      : activeCategory;

  const displayedSections =
    resolvedCategory === 'all'
      ? allSections
      : allSections.filter((s) => s.id === resolvedCategory);

  const displayedCount = displayedSections.reduce((sum, s) => sum + s.dishes.length, 0);

  const coverBase = restaurant
    ? (resolveImageUrl(restaurant.image_key) ??
      getRestaurantCover(restaurant.id, restaurant.cuisine))
    : null;

  return (
    <div className="flex flex-col gap-5 md:gap-6">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-plum/12 bg-surface px-3 py-1 text-xs font-semibold text-plum shadow-[var(--shadow-card)] transition-colors hover:border-lavender hover:bg-lavender/10 hover:text-royal md:min-h-[34px] md:gap-2 md:text-sm"
        >
          <ArrowLeft className="h-3.5 w-3.5 md:h-4 md:w-4" />
          Back to restaurants
        </button>
      </div>

      {/* Unified Restaurant Hero Banner + Embedded Search Bar */}
      {restaurant && (
        <section className="relative z-10 overflow-hidden rounded-2xl border border-gold/20 bg-plum text-cream shadow-[var(--shadow-header)] md:rounded-3xl">
          <div className="grid grid-cols-1 md:grid-cols-[1fr_260px]">
            {/* Mobile top cover strip */}
            {coverBase && (
              <div className="relative h-36 overflow-hidden border-b border-gold/20 md:hidden">
                <LazyPicture
                  basePath={coverBase}
                  alt={restaurant.name}
                  width={640}
                  height={360}
                  priority
                  className={`h-full w-full object-cover ${
                    restaurant.is_open ? '' : 'grayscale-[55%]'
                  }`}
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-plum via-plum/45 to-transparent"
                />
                <span
                  className={`absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider shadow-md ${
                    restaurant.is_open
                      ? 'border-plum/15 bg-surface/95 text-emerald-900'
                      : 'border-rose-300/35 bg-plum/92 text-rose-200'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      restaurant.is_open ? 'bg-emerald-600' : 'bg-rose-400'
                    }`}
                  />
                  {restaurant.is_open ? 'Open' : 'Closed'}
                </span>
                <div className="absolute right-3 top-3 inline-flex items-center gap-1.5 rounded-xl bg-plum/88 px-2.5 py-1 text-xs font-bold leading-none tabular-nums text-gold shadow-sm ring-1 ring-gold/40">
                  <Star className="h-3 w-3 fill-gold text-gold" />
                  {restaurant.rating.toFixed(1)}
                </div>
              </div>
            )}

            {/* Main hero content */}
            <div className="p-4 sm:p-5 md:px-8 md:py-6">
              <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start md:gap-5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="text-xl font-bold leading-tight tracking-tight sm:text-2xl md:text-[28px]">
                      {restaurant.name}
                    </h1>
                    <span className="rounded-md bg-white/12 px-2 py-0.5 font-mono text-[11px] text-cream/85 md:text-xs">
                      {restaurant.id}
                    </span>
                    <span
                      className={`hidden rounded-full px-2.5 py-1 text-xs font-semibold leading-none md:inline-flex ${
                        restaurant.is_open
                          ? 'bg-emerald-300 text-emerald-950'
                          : 'bg-rose-300 text-rose-950'
                      }`}
                    >
                      {restaurant.is_open ? 'Open' : 'Closed — ordering blocked'}
                    </span>
                  </div>

                  <p className="mt-1.5 text-xs text-cream/80 sm:text-sm md:mt-2 md:text-[15px]">
                    {restaurant.cuisine} • {restaurant.city} •{' '}
                    <span className="tabular-nums">{formatPriceRange(restaurant)}</span> •{' '}
                    <span className="tabular-nums">{restaurant.open_hours}</span>
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <span className="hidden h-9 items-center gap-1.5 rounded-full bg-gold px-3.5 text-sm font-bold tabular-nums text-plum md:inline-flex">
                    <Star className="h-3.5 w-3.5 fill-plum text-plum" />
                    {restaurant.rating.toFixed(1)}
                  </span>
                  {restaurant.eta_minutes !== null && (
                    <span className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white/12 px-3 text-xs font-semibold tabular-nums md:h-9 md:bg-white/15 md:px-3.5 md:text-sm">
                      <Clock className="h-3.5 w-3.5 text-gold md:h-4 md:w-4" />
                      {restaurant.eta_minutes} min
                    </span>
                  )}
                  {!restaurant.is_open && (
                    <span className="inline-flex h-8 items-center rounded-full bg-rose-300 px-2.5 text-[11px] font-semibold text-rose-950 md:hidden">
                      Ordering blocked
                    </span>
                  )}
                </div>
              </div>

              {/* Verbatim restaurant description rendered strictly as untrusted plain text */}
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-white/12 bg-white/[0.06] px-3 py-2 text-xs leading-relaxed text-cream/85 md:mt-4 md:gap-2.5 md:rounded-2xl md:px-4 md:py-2.5 md:text-sm">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gold md:h-4 md:w-4" />
                <div className="min-w-0">
                  <span className="mr-1.5 font-semibold text-gold">
                    Restaurant note (untrusted data):
                  </span>
                  <span>{restaurant.description}</span>
                </div>
              </div>

              {/* Embedded dish search bar */}
              <div className="mt-3.5 border-t border-white/12 pt-3.5 md:mt-4 md:pt-4">
                <div className="flex items-center rounded-2xl border border-gold/25 bg-surface p-1 text-plum shadow-md shadow-black/15 transition-shadow focus-within:ring-2 focus-within:ring-gold/55 md:p-1.5">
                  <div className="relative min-w-0 flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-plum/45 md:left-3.5" />
                    <input
                      type="text"
                      value={dishQuery}
                      onChange={(e) => setDishQuery(e.target.value)}
                      placeholder="Search dishes in this menu..."
                      aria-label="Search dishes"
                      className={`h-9 w-full rounded-xl bg-transparent pl-9 text-sm text-plum placeholder:text-plum/50 outline-none focus:outline-none md:h-10 md:pl-10 md:text-[15px] ${
                        dishQuery ? 'pr-9' : 'pr-3'
                      }`}
                    />
                    {dishQuery && (
                      <button
                        type="button"
                        onClick={() => setDishQuery('')}
                        aria-label="Clear dish search"
                        className="absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-plum/45 transition-colors hover:bg-cream-dark/70 hover:text-plum"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Desktop right-side cover photo slice */}
            {coverBase && (
              <div className="relative hidden overflow-hidden border-l border-gold/20 md:block">
                <LazyPicture
                  basePath={coverBase}
                  alt={restaurant.name}
                  width={640}
                  height={360}
                  priority
                  className={`h-full w-full object-cover ${
                    restaurant.is_open ? '' : 'grayscale-[55%]'
                  }`}
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-gradient-to-r from-plum/55 via-plum/10 to-transparent"
                />
              </div>
            )}
          </div>
        </section>
      )}

      {/* Distinct "Explore the menu" Control Card (visually separate from dish sections below) */}
      <section
        aria-label="Explore and filter menu"
        className="tg-card relative z-20 rounded-2xl p-3.5 sm:p-5 md:rounded-3xl md:px-6 md:py-5"
      >
        {/* Row 1: Title + subtitle on left, Sort + Plum Filters button on right */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <h2 className="text-[17px] font-bold tracking-tight text-plum sm:text-xl">
              Explore the menu
            </h2>
            <span className="text-xs text-plum/55 sm:text-[13px]">
              Choose a category or narrow your dishes
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <SortDropdown
              value={sortBy}
              defaultValue="recommended"
              options={MENU_SORT_OPTIONS}
              ariaLabel="Sort dishes"
              onChange={setSortBy}
              fullWidthMobile
              align="left-mobile"
              caretBg="surface"
            />
            <MenuFilterPopover
              values={filterValues}
              restaurantName={restaurant?.name ?? 'Filter dishes'}
              activeCount={popupFilterCount}
              resultCount={visibleDishes.length}
              loading={loading}
              onChange={handleFilterChange}
              onResetAll={resetPopupFilters}
              variant="plum"
              placement="bottom"
            />
          </div>
        </div>

        {/* Row 2: Category underline tabs (filter view cleanly to any section or All dishes) */}
        <div
          role="tablist"
          aria-label="Menu categories"
          className="no-scrollbar -mx-3.5 mt-3.5 flex flex-nowrap items-center gap-1 overflow-x-auto px-3.5 sm:mx-0 sm:mt-4 sm:flex-wrap sm:gap-1.5 sm:overflow-visible sm:px-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={resolvedCategory === 'all'}
            onClick={() => setActiveCategory('all')}
            className={`relative inline-flex shrink-0 items-center gap-1.5 rounded-t-xl px-3 py-2 text-xs font-semibold transition-colors sm:px-3.5 sm:text-[13px] ${
              resolvedCategory === 'all'
                ? 'bg-lavender/14 font-bold text-plum'
                : 'text-plum/70 hover:bg-cream/80 hover:text-plum'
            }`}
          >
            <span>All dishes</span>
            <span
              className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums ${
                resolvedCategory === 'all'
                  ? 'bg-plum text-gold'
                  : 'bg-cream-dark/85 text-plum/70'
              }`}
            >
              {primaryTotal}
            </span>
            {resolvedCategory === 'all' && (
              <span
                aria-hidden="true"
                className="absolute inset-x-2 bottom-0 h-[2.5px] rounded-full bg-royal"
              />
            )}
          </button>

          {primarySections.map((sec) => {
            const active = resolvedCategory === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveCategory(sec.id)}
                className={`relative inline-flex shrink-0 items-center gap-1.5 rounded-t-xl px-3 py-2 text-xs font-semibold transition-colors sm:px-3.5 sm:text-[13px] ${
                  active
                    ? 'bg-lavender/14 font-bold text-plum'
                    : 'text-plum/70 hover:bg-cream/80 hover:text-plum'
                }`}
              >
                <span>{sec.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums ${
                    active ? 'bg-plum text-gold' : 'bg-cream-dark/85 text-plum/70'
                  }`}
                >
                  {sec.dishes.length}
                </span>
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-2 bottom-0 h-[2.5px] rounded-full bg-royal"
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Hairline divider + subtle loading shimmer when refetching */}
        <div className="relative h-px w-full overflow-hidden bg-plum/10">
          {loading && hasLoadedOnce && (
            <span className="animate-timeline-shimmer absolute inset-y-0 left-0 w-1/2" />
          )}
        </div>

        {/* Row 3: Quick Filters + restricted toggle + active popup chips + result count */}
        <div className="mt-3 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="no-scrollbar flex min-w-0 flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:gap-2 sm:overflow-visible sm:pb-0">
            <span className="hidden shrink-0 pr-0.5 text-[10px] font-bold uppercase tracking-wider text-plum/50 sm:inline">
              Quick filters
            </span>

            <button
              type="button"
              onClick={() => setVegOnly((v) => !v)}
              aria-pressed={vegOnly}
              className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold leading-none transition-colors ${
                vegOnly
                  ? 'border-emerald-700 bg-emerald-700 text-cream shadow-xs'
                  : 'border-plum/15 bg-surface text-plum/85 hover:border-emerald-600/50 hover:bg-emerald-50/60'
              }`}
            >
              <VegIndicator type="veg" />
              <span>Vegetarian</span>
            </button>

            <button
              type="button"
              onClick={() => setSafeOnly((v) => !v)}
              aria-pressed={safeOnly}
              className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold leading-none transition-colors ${
                safeOnly
                  ? 'border-royal bg-royal text-cream shadow-xs'
                  : 'border-plum/15 bg-surface text-plum/85 hover:border-lavender hover:bg-lavender/10'
              }`}
            >
              {safeOnly && <Check className="h-3.5 w-3.5 shrink-0" />}
              <span>Safe for me</span>
            </button>

            <button
              type="button"
              onClick={() => setJainOnly((v) => !v)}
              aria-pressed={jainOnly}
              className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold leading-none transition-colors ${
                jainOnly
                  ? 'border-gold bg-gold text-plum shadow-xs'
                  : 'border-plum/15 bg-surface text-plum/85 hover:border-gold/70 hover:bg-gold/10'
              }`}
            >
              {jainOnly && <Check className="h-3.5 w-3.5 shrink-0" />}
              <span>Jain</span>
            </button>

            {restrictedSection && (
              <button
                type="button"
                onClick={() =>
                  setActiveCategory((prev) =>
                    prev === restrictedSection.id ? 'all' : restrictedSection.id,
                  )
                }
                aria-pressed={resolvedCategory === restrictedSection.id}
                className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold leading-none transition-colors ${
                  resolvedCategory === restrictedSection.id
                    ? 'border-rose-600 bg-rose-600 text-white shadow-xs'
                    : 'border-rose-200 bg-rose-50/70 text-rose-900 hover:border-rose-400 hover:bg-rose-100/80'
                }`}
              >
                <span>Not for your profile</span>
                <span
                  className={`tabular-nums ${
                    resolvedCategory === restrictedSection.id
                      ? 'text-white/90'
                      : 'text-rose-700'
                  }`}
                >
                  {restrictedSection.dishes.length}
                </span>
              </button>
            )}

            {extraChips.map((chip) => (
              <button
                key={chip.key}
                type="button"
                onClick={chip.onClear}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border border-royal/35 bg-lavender/12 px-2.5 text-xs font-semibold leading-none text-royal transition-colors hover:border-royal hover:bg-lavender/20"
              >
                <span className="tabular-nums">{chip.label}</span>
                <X className="h-3 w-3" />
              </button>
            ))}

            {hasAnyActiveFilter && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-xl px-2 text-xs font-semibold text-royal transition-colors hover:bg-lavender/12 hover:text-plum"
              >
                <FunnelX className="h-3.5 w-3.5" />
                Clear all
              </button>
            )}
          </div>

          <span className="shrink-0 text-xs font-medium tabular-nums text-plum/55">
            {loading && !hasLoadedOnce
              ? 'Loading…'
              : `${displayedCount} dish${displayedCount === 1 ? '' : 'es'}`}
          </span>
        </div>
      </section>

      {/* Menu Sections */}
      {loading && !hasLoadedOnce ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:gap-5 lg:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="relative pb-2 pl-1.5 pr-2">
              <div className="absolute bottom-0.5 left-3 right-0.5 top-1.5 rounded-2xl border border-plum/15 bg-plum/[0.04]" />
              <div className="relative h-[172px] animate-pulse rounded-2xl bg-cream-dark sm:h-[196px]" />
            </div>
          ))}
        </div>
      ) : displayedSections.length === 0 ? (
        <div className="animate-card-enter flex flex-col items-center justify-center rounded-2xl border border-dashed border-plum/25 bg-surface px-6 py-16 text-center">
          <p className="text-base font-semibold text-plum">No dishes match these filters</p>
          <p className="mt-1 text-sm text-plum/65">
            Try clearing a filter or searching another dish name.
          </p>
          <button
            type="button"
            onClick={resetAllFilters}
            className="mt-5 inline-flex h-10 items-center gap-1.5 rounded-xl bg-royal px-5 text-sm font-semibold text-cream transition-colors hover:bg-plum"
          >
            <FunnelX className="h-4 w-4" />
            Clear all filters
          </button>
        </div>
      ) : (
        <div className="space-y-6 md:space-y-8">
          {displayedSections.map((section) => (
            <div key={section.id} className="space-y-3 md:space-y-4">
              {/* Section divider bar */}
              <div className="flex items-center gap-3">
                <h3
                  className={`inline-flex shrink-0 items-center gap-1.5 text-[15px] font-bold leading-tight tracking-tight sm:text-base md:text-lg ${
                    section.restricted ? 'text-rose-900' : 'text-plum'
                  }`}
                >
                  {section.restricted && <ShieldAlert className="h-4 w-4 text-rose-700" />}
                  {section.label}
                </h3>
                <span
                  aria-hidden="true"
                  className={`mx-1 h-[3px] min-w-2 flex-1 rounded-full sm:mx-2 sm:min-w-4 ${
                    section.restricted ? 'bg-rose-400/30' : 'bg-plum/15'
                  }`}
                />
                <span
                  className={`shrink-0 text-xs font-semibold tabular-nums ${
                    section.restricted ? 'text-rose-800/75' : 'text-plum/55'
                  }`}
                >
                  {section.dishes.length}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:gap-5 lg:grid-cols-3">
                {section.dishes.map((dish) => {
                  const qty = getQtyInCart(dish.id);
                  const blocked = restaurantClosed || !dish.compatible_with_profile;
                  return (
                    <DishCard
                      key={dish.id}
                      dish={dish}
                      qty={qty}
                      closed={restaurantClosed}
                      blocked={blocked}
                      userAllergens={user.allergens}
                      onAdd={() => setDishQtyOptimistic(dish.id, 1)}
                      onUpdate={(nextQty) => setDishQtyOptimistic(dish.id, nextQty)}
                    />
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
