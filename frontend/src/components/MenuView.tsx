import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Clock,
  Info,
  Minus,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Star,
  X,
} from 'lucide-react';
import { api } from '../api';
import { formatErrorMessage } from '../errors';
import type { CartView, MenuDish, RestaurantSummary, User } from '../types';
import {
  formatAllergen,
  formatBlockReason,
  formatINR,
  priceBandLabel,
  SpiceMeter,
  VegIndicator,
} from './Badges';

interface MenuViewProps {
  restaurantId: string;
  user: User;
  cart: CartView | null;
  onBack: () => void;
  onAddItem: (dishId: string) => Promise<void>;
  onUpdateItem: (dishId: string, quantity: number) => Promise<void>;
  onError: (msg: string) => void;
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
  const [busyDishId, setBusyDishId] = useState<string | null>(null);

  // Filters
  const [dishQuery, setDishQuery] = useState('');
  const [safeOnly, setSafeOnly] = useState(false);
  const [vegOnly, setVegOnly] = useState(false);
  const [jainOnly, setJainOnly] = useState(false);
  const [maxPrice, setMaxPrice] = useState('');
  const [maxSpice, setMaxSpice] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);

  useEffect(() => {
    if (!filtersOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFiltersOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [filtersOpen]);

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

  function getQtyInCart(dishId: string): number {
    if (!cart || cart.restaurant?.id !== restaurantId) return 0;
    return cart.items.find((i) => i.dish_id === dishId)?.quantity ?? 0;
  }

  async function runCartAction(dishId: string, fn: () => Promise<void>) {
    setBusyDishId(dishId);
    try {
      await fn();
    } finally {
      setBusyDishId(null);
    }
  }

  const trimmedQuery = dishQuery.trim().toLowerCase();
  const visibleDishes = trimmedQuery
    ? dishes.filter((d) => d.name.toLowerCase().includes(trimmedQuery))
    : dishes;
  const sheetFilterCount = (maxPrice ? 1 : 0) + (maxSpice !== '' ? 1 : 0);
  const hasAnyFilter = Boolean(
    trimmedQuery || safeOnly || vegOnly || jainOnly || maxPrice || maxSpice !== '',
  );

  function resetFilters() {
    setDishQuery('');
    setSafeOnly(false);
    setVegOnly(false);
    setJainOnly(false);
    setMaxPrice('');
    setMaxSpice('');
  }

  return (
    <div className="space-y-4 md:space-y-6">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl px-2 py-1 text-xs font-semibold text-plum hover:bg-cream-dark/70 md:min-h-0 md:gap-2 md:px-3 md:py-2 md:text-sm"
      >
        <ArrowLeft className="h-3.5 w-3.5 md:h-4 md:w-4" />
        Back to restaurants
      </button>

      {restaurant && (
        <section className="overflow-hidden rounded-3xl border border-plum/15 bg-plum text-cream shadow-lg shadow-plum/15">
          <div className="p-6 sm:p-8">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
                    {restaurant.name}
                  </h1>
                  <span className="rounded-md bg-white/10 px-2 py-0.5 font-mono text-xs text-cream/85">
                    {restaurant.id}
                  </span>
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-semibold ${
                      restaurant.is_open
                        ? 'bg-emerald-300 text-emerald-950'
                        : 'bg-rose-300 text-rose-950'
                    }`}
                  >
                    {restaurant.is_open ? 'Open' : 'Closed — ordering blocked'}
                  </span>
                </div>
                <p className="mt-2 text-base text-cream/80">
                  {restaurant.cuisine} • {restaurant.city} • {priceBandLabel(restaurant.price_band)}{' '}
                  • {restaurant.open_hours}
                </p>
              </div>

              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-gold px-3.5 py-1.5 text-base font-bold text-plum">
                  <Star className="h-4 w-4 fill-plum text-plum" />
                  {restaurant.rating.toFixed(1)}
                </span>
                {restaurant.eta_minutes !== null && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3.5 py-1.5 text-sm font-semibold">
                    <Clock className="h-4 w-4 text-gold" />
                    {restaurant.eta_minutes} min
                  </span>
                )}
              </div>
            </div>

            {/* Verbatim restaurant description rendered strictly as untrusted plain text */}
            <div className="mt-5 flex items-start gap-2.5 rounded-2xl border border-white/15 bg-white/5 px-4 py-3 text-sm text-cream/85">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-gold" />
              <div>
                <span className="mr-1.5 font-semibold text-gold">
                  Restaurant note (untrusted data):
                </span>
                <span>{restaurant.description}</span>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Menu Filters */}
      <section className="space-y-2 rounded-2xl border border-plum/12 bg-surface p-2.5 shadow-sm md:space-y-3 md:p-5">
        <div className="flex flex-col gap-2 md:flex-row md:items-center md:gap-3">
          <div className="relative min-w-0 md:flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-plum/45 md:left-3.5 md:h-4 md:w-4" />
            <input
              type="text"
              value={dishQuery}
              onChange={(e) => setDishQuery(e.target.value)}
              placeholder="Search dishes..."
              aria-label="Search dishes"
              className="min-h-[38px] w-full rounded-xl border border-plum/20 bg-cream/40 py-1.5 pl-9 pr-3 text-sm text-plum placeholder:text-plum/45 focus:border-royal focus:bg-surface md:min-h-0 md:py-2 md:pl-10 md:pr-4"
            />
          </div>

          <div className="hidden items-center gap-2.5 md:flex">
            <input
              type="number"
              min={1}
              value={maxPrice}
              onChange={(e) => setMaxPrice(e.target.value)}
              placeholder="Max price (₹)"
              aria-label="Maximum dish price"
              className="w-36 rounded-xl border border-plum/20 bg-cream/40 px-3.5 py-2 text-sm text-plum placeholder:text-plum/45 focus:border-royal focus:bg-surface"
            />

            <select
              value={maxSpice}
              onChange={(e) => setMaxSpice(e.target.value)}
              aria-label="Maximum spice level"
              className="rounded-xl border border-plum/20 bg-cream/40 px-3.5 py-2 text-sm font-medium text-plum focus:border-royal focus:bg-surface"
            >
              <option value="">Any spice (0–5)</option>
              <option value="0">0 — No spice</option>
              <option value="1">≤ 1</option>
              <option value="2">≤ 2</option>
              <option value="3">≤ 3</option>
              <option value="4">≤ 4</option>
              <option value="5">≤ 5</option>
            </select>
          </div>
        </div>

        <div className="flex flex-nowrap items-center justify-between gap-1.5 md:flex-wrap md:gap-2.5">
          <div className="no-scrollbar flex min-w-0 flex-nowrap items-center gap-1.5 overflow-x-auto md:flex-wrap md:gap-2.5 md:overflow-visible">
            <button
              type="button"
              onClick={() => setFiltersOpen(true)}
              aria-expanded={filtersOpen}
              aria-haspopup="dialog"
              className={`inline-flex min-h-[32px] shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-semibold leading-none transition md:hidden ${
                sheetFilterCount > 0
                  ? 'border-royal bg-royal text-cream shadow-sm'
                  : 'border-plum/20 bg-cream/50 text-plum hover:border-lavender'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
              <span>Filters</span>
              {sheetFilterCount > 0 && (
                <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-gold px-1 text-[10px] font-bold leading-none text-plum">
                  {sheetFilterCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setSafeOnly((v) => !v)}
              aria-pressed={safeOnly}
              className={`inline-flex min-h-[32px] shrink-0 items-center justify-center whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-semibold leading-none transition md:min-h-0 md:px-4 md:py-1.5 md:text-sm md:leading-normal ${
                safeOnly
                  ? 'border-royal bg-royal text-cream shadow-sm'
                  : 'border-plum/20 bg-cream/50 text-plum/85 hover:border-lavender'
              }`}
            >
              <span className="md:hidden">Safe for me</span>
              <span className="hidden md:inline">Safe for my profile</span>
            </button>
            <button
              type="button"
              onClick={() => setVegOnly((v) => !v)}
              aria-pressed={vegOnly}
              className={`inline-flex min-h-[32px] shrink-0 items-center justify-center whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-semibold leading-none transition md:min-h-0 md:px-4 md:py-1.5 md:text-sm md:leading-normal ${
                vegOnly
                  ? 'border-emerald-700 bg-emerald-700 text-cream shadow-sm'
                  : 'border-plum/20 bg-cream/50 text-plum/85 hover:border-lavender'
              }`}
            >
              Veg only
            </button>
            <button
              type="button"
              onClick={() => setJainOnly((v) => !v)}
              aria-pressed={jainOnly}
              className={`inline-flex min-h-[32px] shrink-0 items-center justify-center whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-semibold leading-none transition md:min-h-0 md:px-4 md:py-1.5 md:text-sm md:leading-normal ${
                jainOnly
                  ? 'border-gold bg-gold text-plum shadow-sm'
                  : 'border-plum/20 bg-cream/50 text-plum/85 hover:border-lavender'
              }`}
            >
              <span className="md:hidden">Jain</span>
              <span className="hidden md:inline">Jain friendly</span>
            </button>
          </div>

          <span className="hidden text-sm font-medium text-plum/65 md:inline">
            {loading
              ? 'Loading...'
              : `${visibleDishes.length} dish${visibleDishes.length === 1 ? '' : 'es'}`}
          </span>
        </div>
      </section>

      {/* Mobile Filters Bottom Sheet */}
      {filtersOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center md:hidden">
          <div
            className="absolute inset-0 bg-plum/55 backdrop-blur-[1px]"
            onClick={() => setFiltersOpen(false)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Filter menu dishes"
            className="animate-sheet-up relative z-10 flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-surface text-plum shadow-2xl"
          >
            <div aria-hidden="true" className="flex justify-center bg-plum pt-2.5">
              <span className="h-1 w-10 rounded-full bg-white/30" />
            </div>
            <div className="flex items-center justify-between border-b border-gold/35 bg-plum px-5 py-3.5 text-cream">
              <div>
                <h2 className="text-base font-bold">Menu Filters</h2>
                <p className="text-xs text-cream/75">{restaurant?.name ?? 'Filter dishes'}</p>
              </div>
              <button
                type="button"
                onClick={() => setFiltersOpen(false)}
                aria-label="Close filters"
                className="flex h-11 w-11 items-center justify-center rounded-xl text-cream/80 hover:bg-white/10 hover:text-cream"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-4 overflow-y-auto px-5 py-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-bold uppercase tracking-wide text-plum/65">
                  Max price (₹)
                </span>
                <input
                  type="number"
                  min={1}
                  value={maxPrice}
                  onChange={(e) => setMaxPrice(e.target.value)}
                  placeholder="No limit"
                  className="min-h-[44px] w-full rounded-xl border border-plum/20 bg-cream/40 px-3.5 py-2.5 text-base font-medium text-plum placeholder:text-plum/45 focus:border-royal focus:bg-surface"
                />
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-bold uppercase tracking-wide text-plum/65">
                  Maximum spice level
                </span>
                <select
                  value={maxSpice}
                  onChange={(e) => setMaxSpice(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-plum/20 bg-cream/40 px-3.5 py-2.5 text-base font-medium text-plum focus:border-royal focus:bg-surface"
                >
                  <option value="">Any spice (0–5)</option>
                  <option value="0">0 — No spice</option>
                  <option value="1">≤ 1</option>
                  <option value="2">≤ 2</option>
                  <option value="3">≤ 3</option>
                  <option value="4">≤ 4</option>
                  <option value="5">≤ 5</option>
                </select>
              </label>
            </div>

            <div className="flex items-center gap-3 border-t border-plum/10 bg-cream/60 px-5 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3.5">
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-plum/20 bg-surface px-4 text-sm font-semibold text-plum hover:bg-cream-dark/50"
              >
                <RotateCcw className="h-4 w-4" />
                Reset
              </button>
              <button
                type="button"
                onClick={() => setFiltersOpen(false)}
                className="min-h-[44px] flex-1 rounded-xl bg-royal px-4 text-sm font-semibold text-cream shadow-sm hover:bg-plum"
              >
                Show {loading ? '…' : visibleDishes.length} dish
                {visibleDishes.length === 1 ? '' : 'es'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile count row */}
      <div className="flex items-center justify-between px-0.5 text-xs font-medium text-plum/65 md:hidden">
        <span>
          {loading
            ? 'Loading...'
            : `${visibleDishes.length} dish${visibleDishes.length === 1 ? '' : 'es'}`}
        </span>
        {hasAnyFilter && (
          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex items-center gap-1 font-semibold text-royal"
          >
            <RotateCcw className="h-3 w-3" />
            Reset
          </button>
        )}
      </div>

      {/* Dishes List */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {Array.from({ length: 6 }, (_, i) => (
            <div
              key={i}
              className="h-36 animate-pulse rounded-2xl border border-plum/10 bg-surface p-5"
            />
          ))}
        </div>
      ) : visibleDishes.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-plum/25 bg-surface px-6 py-16 text-center text-base text-plum/70">
          No dishes match these filters.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {visibleDishes.map((dish) => {
            const qty = getQtyInCart(dish.id);
            const closed = restaurant ? !restaurant.is_open : false;
            const blocked = closed || !dish.compatible_with_profile;
            const isBusy = busyDishId === dish.id;

            return (
              <div
                key={dish.id}
                className={`flex flex-col justify-between gap-4 rounded-2xl border bg-surface p-5 shadow-sm transition ${
                  blocked ? 'border-plum/15 bg-cream/60' : 'border-plum/12 hover:border-lavender'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <VegIndicator type={dish.veg_type} />
                      <h3 className="text-base font-bold text-plum">{dish.name}</h3>
                      <span className="rounded bg-cream-dark/70 px-1.5 py-0.5 font-mono text-xs text-plum/65">
                        {dish.id}
                      </span>
                      {dish.jain_friendly && (
                        <span className="rounded-full border border-gold/80 bg-gold/25 px-2.5 py-0.5 text-xs font-semibold text-plum">
                          Jain
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-plum/75">
                      <SpiceMeter level={dish.spice_level} />
                      <span className="inline-flex items-center gap-1 whitespace-nowrap">
                        <Star className="h-3.5 w-3.5 fill-gold text-plum" />
                        {dish.rating.toFixed(1)}
                      </span>
                      <span className="whitespace-nowrap">{dish.prep_minutes} min prep</span>
                    </div>

                    {dish.allergens.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {dish.allergens.map((a) => {
                          const conflict = user.allergens.includes(a);
                          return (
                            <span
                              key={a}
                              className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${
                                conflict
                                  ? 'border-rose-400 bg-rose-100 text-rose-900'
                                  : 'border-plum/15 bg-cream/70 text-plum/70'
                              }`}
                            >
                              {formatAllergen(a)}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="shrink-0 text-right">
                    <div className="text-lg font-bold text-plum">{formatINR(dish.price)}</div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-plum/10 pt-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {closed && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-100 px-3 py-1 text-xs font-semibold text-rose-900">
                        <ShieldAlert className="h-3.5 w-3.5" />
                        Restaurant closed
                      </span>
                    )}
                    {!closed &&
                      dish.blocked_reasons.map((reason) => (
                        <span
                          key={reason}
                          className="inline-flex items-center gap-1.5 rounded-full bg-rose-100 px-3 py-1 text-xs font-semibold text-rose-900"
                        >
                          <ShieldAlert className="h-3.5 w-3.5" />
                          {formatBlockReason(reason, dish.veg_type)}
                        </span>
                      ))}
                  </div>

                  {qty > 0 ? (
                    <div className="inline-flex items-center gap-1.5 rounded-xl border border-royal bg-royal p-1 text-cream">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => runCartAction(dish.id, () => onUpdateItem(dish.id, qty - 1))}
                        aria-label={`Decrease quantity of ${dish.name}`}
                        className="flex h-11 w-11 items-center justify-center rounded-lg hover:bg-white/15 disabled:opacity-50 md:h-8 md:w-8"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <span className="min-w-7 text-center text-sm font-bold">{qty}</span>
                      <button
                        type="button"
                        disabled={isBusy || blocked}
                        onClick={() => runCartAction(dish.id, () => onUpdateItem(dish.id, qty + 1))}
                        aria-label={`Increase quantity of ${dish.name}`}
                        className="flex h-11 w-11 items-center justify-center rounded-lg hover:bg-white/15 disabled:opacity-50 md:h-8 md:w-8"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy || blocked}
                      onClick={() => runCartAction(dish.id, () => onAddItem(dish.id))}
                      className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold transition md:min-h-0 ${
                        blocked
                          ? 'cursor-not-allowed border border-plum/15 bg-cream-dark/70 text-plum/45'
                          : 'bg-royal text-cream shadow-sm hover:bg-plum disabled:opacity-50'
                      }`}
                    >
                      <Plus className="h-4 w-4" />
                      {isBusy ? 'Adding...' : 'Add'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
