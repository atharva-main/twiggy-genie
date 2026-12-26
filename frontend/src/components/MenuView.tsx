import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Clock,
  Info,
  Minus,
  Plus,
  ShieldAlert,
  Star,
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
  const [safeOnly, setSafeOnly] = useState(false);
  const [vegOnly, setVegOnly] = useState(false);
  const [jainOnly, setJainOnly] = useState(false);
  const [maxPrice, setMaxPrice] = useState('');
  const [maxSpice, setMaxSpice] = useState('');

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

  return (
    <div className="space-y-6">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-plum hover:bg-cream-dark/70"
      >
        <ArrowLeft className="h-4 w-4" />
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
      <section className="flex flex-wrap items-center gap-3 rounded-2xl border border-plum/12 bg-surface p-4 shadow-sm sm:p-5">
        <button
          type="button"
          onClick={() => setSafeOnly((v) => !v)}
          aria-pressed={safeOnly}
          className={`rounded-full border px-4 py-1.5 text-sm font-semibold transition ${
            safeOnly
              ? 'border-royal bg-royal text-cream'
              : 'border-plum/20 bg-cream/50 text-plum/85 hover:border-lavender'
          }`}
        >
          Safe for my profile
        </button>
        <button
          type="button"
          onClick={() => setVegOnly((v) => !v)}
          aria-pressed={vegOnly}
          className={`rounded-full border px-4 py-1.5 text-sm font-semibold transition ${
            vegOnly
              ? 'border-emerald-700 bg-emerald-700 text-cream'
              : 'border-plum/20 bg-cream/50 text-plum/85 hover:border-lavender'
          }`}
        >
          Veg only
        </button>
        <button
          type="button"
          onClick={() => setJainOnly((v) => !v)}
          aria-pressed={jainOnly}
          className={`rounded-full border px-4 py-1.5 text-sm font-semibold transition ${
            jainOnly
              ? 'border-gold bg-gold text-plum'
              : 'border-plum/20 bg-cream/50 text-plum/85 hover:border-lavender'
          }`}
        >
          Jain friendly
        </button>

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

        <span className="ml-auto text-sm font-medium text-plum/65">
          {loading ? 'Loading...' : `${dishes.length} dish${dishes.length === 1 ? '' : 'es'}`}
        </span>
      </section>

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
      ) : dishes.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-plum/25 bg-surface px-6 py-16 text-center text-base text-plum/70">
          No dishes match these filters.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {dishes.map((dish) => {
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
                          {formatBlockReason(reason)}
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
                        className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-white/15 disabled:opacity-50"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <span className="min-w-7 text-center text-sm font-bold">{qty}</span>
                      <button
                        type="button"
                        disabled={isBusy || blocked}
                        onClick={() => runCartAction(dish.id, () => onUpdateItem(dish.id, qty + 1))}
                        aria-label={`Increase quantity of ${dish.name}`}
                        className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-white/15 disabled:opacity-50"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy || blocked}
                      onClick={() => runCartAction(dish.id, () => onAddItem(dish.id))}
                      className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold transition ${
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
