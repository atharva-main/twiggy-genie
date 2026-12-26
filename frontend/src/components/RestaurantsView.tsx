import { useEffect, useMemo, useState } from 'react';
import {
  Clock,
  CloudSun,
  MapPin,
  RotateCcw,
  Search,
  Sparkles,
  Star,
  UtensilsCrossed,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import { formatErrorMessage } from '../errors';
import { CITIES, CUISINES, type MealContext, type RestaurantSummary, type User } from '../types';
import { formatAllergen, formatINR, priceBandLabel } from './Badges';

interface RestaurantsViewProps {
  user: User;
  mealContext: MealContext | null;
  onSelectRestaurant: (restaurant: RestaurantSummary) => void;
  onError: (msg: string) => void;
}

export function RestaurantsView({
  user,
  mealContext,
  onSelectRestaurant,
  onError,
}: RestaurantsViewProps) {
  const [city, setCity] = useState<string>(user.city);
  const [cuisine, setCuisine] = useState<string>('');
  const [query, setQuery] = useState<string>('');
  const [minRating, setMinRating] = useState<string>('');
  const [maxPriceBand, setMaxPriceBand] = useState<string>('');
  const [maxEta, setMaxEta] = useState<string>('');
  const [openOnly, setOpenOnly] = useState(false);
  const [vegOnly, setVegOnly] = useState(false);

  const [restaurants, setRestaurants] = useState<RestaurantSummary[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setCity(user.city);
  }, [user.city]);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const data = await api.searchRestaurants({
          city: city || undefined,
          cuisine: cuisine || undefined,
          query: query.trim() || undefined,
          min_rating: minRating ? Number(minRating) : undefined,
          max_price_band: maxPriceBand ? Number(maxPriceBand) : undefined,
          max_eta_minutes: maxEta ? Number(maxEta) : undefined,
          open_only: openOnly,
          veg_only: vegOnly,
          limit: 60,
        });
        if (!cancelled) {
          setRestaurants(data);
        }
      } catch (err) {
        if (!cancelled) {
          onError(formatErrorMessage(err, 'Failed to load restaurants.'));
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [city, cuisine, query, minRating, maxPriceBand, maxEta, openOnly, vegOnly, onError]);

  const hasActiveFilter = Boolean(
    query.trim() || cuisine || minRating || maxPriceBand || maxEta || openOnly || vegOnly,
  );

  // Featured highlights computed directly from loaded open restaurants
  const highlights = useMemo(() => {
    const open = restaurants.filter((r) => r.is_open);
    const pool = open.length > 0 ? open : restaurants;
    const topRated = [...pool].sort((a, b) => b.rating - a.rating).slice(0, 3);
    const fastest = [...pool]
      .filter((r) => r.eta_minutes !== null)
      .sort((a, b) => (a.eta_minutes ?? 999) - (b.eta_minutes ?? 999))[0] ?? null;
    return { topRated, fastest, openCount: open.length };
  }, [restaurants]);

  function resetFilters() {
    setCity(user.city);
    setCuisine('');
    setQuery('');
    setMinRating('');
    setMaxPriceBand('');
    setMaxEta('');
    setOpenOnly(false);
    setVegOnly(false);
  }

  return (
    <div className="space-y-8">
      {/* Welcome / Safety Highlights Banner */}
      <section className="overflow-hidden rounded-3xl bg-plum px-6 py-7 text-cream shadow-lg shadow-plum/15 sm:px-8 sm:py-8">
        <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-2 rounded-full bg-gold/20 px-3 py-1 text-xs font-semibold text-gold">
                <Sparkles className="h-3.5 w-3.5" />
                {mealContext
                  ? `${mealContext.greeting} • ${mealContext.meal_slot} in ${user.city}`
                  : `Curated for ${user.city}`}
              </div>
              {mealContext?.weather && (
                <div className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-cream/90">
                  <CloudSun className="h-3.5 w-3.5 text-gold" />
                  {Math.round(mealContext.weather.temp_c)}°C {mealContext.weather.condition}
                </div>
              )}
            </div>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
              Discover safe, delicious meals near you
            </h1>
            <p className="max-w-2xl text-sm text-cream/80 sm:text-base">
              Filtered automatically for your <strong className="text-gold">{user.diet}</strong>{' '}
              diet
              {user.allergens.length > 0
                ? ` and blocking ${user.allergens.map(formatAllergen).join(', ')}`
                : ''}
              {user.default_budget !== null
                ? ` • target budget ${formatINR(user.default_budget)}`
                : ''}
              .
            </p>
            {mealContext && mealContext.suggested_cuisines.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-xs text-cream/70">Great right now:</span>
                {mealContext.suggested_cuisines.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCuisine((prev) => (prev === c ? '' : c))}
                    className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                      cuisine === c
                        ? 'bg-gold text-plum'
                        : 'bg-white/10 text-cream hover:bg-white/20'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 sm:flex sm:gap-4">
            <div className="rounded-2xl border border-white/15 bg-white/10 px-5 py-3.5 text-center">
              <div className="text-2xl font-bold text-gold">{highlights.openCount}</div>
              <div className="text-xs text-cream/75">Open now</div>
            </div>
            {highlights.fastest?.eta_minutes !== null && highlights.fastest && (
              <button
                type="button"
                onClick={() => onSelectRestaurant(highlights.fastest!)}
                className="rounded-2xl border border-white/15 bg-white/10 px-5 py-3.5 text-left transition hover:border-gold hover:bg-white/15"
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold text-gold">
                  <Zap className="h-3.5 w-3.5" />
                  Fastest delivery
                </div>
                <div className="mt-0.5 text-lg font-bold leading-snug">
                  {highlights.fastest.eta_minutes} min
                </div>
                <div className="max-w-[160px] truncate text-xs text-cream/75">
                  {highlights.fastest.name}
                </div>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Search & Filters */}
      <section className="space-y-4 rounded-2xl border border-plum/12 bg-surface p-5 shadow-sm sm:p-6">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-plum/45" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search restaurants or cuisines..."
              aria-label="Search restaurants"
              className="w-full rounded-xl border border-plum/20 bg-cream/40 py-2.5 pl-11 pr-4 text-sm text-plum placeholder:text-plum/45 focus:border-royal focus:bg-surface sm:text-base"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap">
            <select
              value={city}
              onChange={(e) => setCity(e.target.value)}
              aria-label="City"
              className="rounded-xl border border-plum/20 bg-cream/40 px-3.5 py-2.5 text-sm font-medium text-plum focus:border-royal focus:bg-surface"
            >
              <option value="">All cities</option>
              {CITIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <select
              value={cuisine}
              onChange={(e) => setCuisine(e.target.value)}
              aria-label="Cuisine"
              className="rounded-xl border border-plum/20 bg-cream/40 px-3.5 py-2.5 text-sm font-medium text-plum focus:border-royal focus:bg-surface"
            >
              <option value="">All cuisines</option>
              {CUISINES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <select
              value={minRating}
              onChange={(e) => setMinRating(e.target.value)}
              aria-label="Minimum rating"
              className="rounded-xl border border-plum/20 bg-cream/40 px-3.5 py-2.5 text-sm font-medium text-plum focus:border-royal focus:bg-surface"
            >
              <option value="">Any rating</option>
              <option value="3.5">3.5+ ★</option>
              <option value="4.0">4.0+ ★</option>
              <option value="4.5">4.5+ ★</option>
            </select>

            <select
              value={maxPriceBand}
              onChange={(e) => setMaxPriceBand(e.target.value)}
              aria-label="Maximum price band"
              className="rounded-xl border border-plum/20 bg-cream/40 px-3.5 py-2.5 text-sm font-medium text-plum focus:border-royal focus:bg-surface"
            >
              <option value="">Any price</option>
              <option value="1">₹</option>
              <option value="2">Up to ₹₹</option>
              <option value="3">Up to ₹₹₹</option>
            </select>

            <select
              value={maxEta}
              onChange={(e) => setMaxEta(e.target.value)}
              aria-label="Maximum ETA"
              className="rounded-xl border border-plum/20 bg-cream/40 px-3.5 py-2.5 text-sm font-medium text-plum focus:border-royal focus:bg-surface"
            >
              <option value="">Any ETA</option>
              <option value="30">≤ 30 min</option>
              <option value="45">≤ 45 min</option>
              <option value="60">≤ 60 min</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setOpenOnly((v) => !v)}
              aria-pressed={openOnly}
              className={`rounded-full border px-4 py-1.5 text-sm font-semibold transition ${
                openOnly
                  ? 'border-royal bg-royal text-cream shadow-sm'
                  : 'border-plum/20 bg-cream/50 text-plum/85 hover:border-lavender'
              }`}
            >
              Open now
            </button>
            <button
              type="button"
              onClick={() => setVegOnly((v) => !v)}
              aria-pressed={vegOnly}
              className={`rounded-full border px-4 py-1.5 text-sm font-semibold transition ${
                vegOnly
                  ? 'border-emerald-700 bg-emerald-700 text-cream shadow-sm'
                  : 'border-plum/20 bg-cream/50 text-plum/85 hover:border-lavender'
              }`}
            >
              Pure veg dishes
            </button>
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium text-plum/70 hover:bg-cream-dark/60 hover:text-plum"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
          </div>

          <span className="text-sm font-medium text-plum/65">
            {loading
              ? 'Loading...'
              : `${restaurants.length} restaurant${restaurants.length === 1 ? '' : 's'}`}
          </span>
        </div>
      </section>

      {/* Top-rated Highlights (shown when browsing unfiltered) */}
      {!loading && !hasActiveFilter && highlights.topRated.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-xl font-bold text-plum">
              <Star className="h-5 w-5 fill-gold text-plum" />
              Top Highlights
            </h2>
            <span className="text-sm text-plum/65">Highest-rated open spots</span>
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
            {highlights.topRated.map((r) => (
              <button
                key={`hl-${r.id}`}
                type="button"
                onClick={() => onSelectRestaurant(r)}
                className="group flex flex-col justify-between rounded-2xl border-2 border-gold/70 bg-surface p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-royal hover:shadow-lg hover:shadow-plum/10"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-gold/30 px-2.5 py-0.5 text-xs font-bold text-plum">
                      <Star className="h-3.5 w-3.5 fill-plum text-plum" />
                      {r.rating.toFixed(1)}
                    </span>
                    <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-900">
                      Featured
                    </span>
                  </div>

                  <h3 className="mt-3 text-lg font-bold text-plum group-hover:text-royal">
                    {r.name}
                  </h3>
                  <p className="mt-1 text-sm text-plum/65">
                    {r.cuisine} • {r.city} • {priceBandLabel(r.price_band)}
                  </p>
                  {/* Plain text only: never interpret untrusted descriptions as HTML */}
                  <p className="mt-3 line-clamp-2 text-sm leading-relaxed text-plum/75">
                    {r.description}
                  </p>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-plum/10 pt-3 text-sm font-medium text-plum/80">
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="h-4 w-4 text-royal" />
                    {r.eta_minutes !== null ? `${r.eta_minutes} min` : r.open_hours}
                  </span>
                  <span className="font-semibold text-royal group-hover:underline">
                    View menu →
                  </span>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Full Restaurant Grid */}
      <section className="space-y-4">
        <h2 className="text-xl font-bold text-plum">
          {hasActiveFilter ? 'Matching Restaurants' : `All Restaurants in ${city || 'All Cities'}`}
        </h2>

        {loading ? (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }, (_, i) => (
              <div
                key={i}
                className="h-52 animate-pulse rounded-2xl border border-plum/10 bg-surface p-5"
              >
                <div className="h-5 w-2/3 rounded bg-cream-dark" />
                <div className="mt-3 h-4 w-1/3 rounded bg-cream-dark" />
                <div className="mt-6 h-4 w-full rounded bg-cream-dark/70" />
                <div className="mt-2 h-4 w-4/5 rounded bg-cream-dark/70" />
              </div>
            ))}
          </div>
        ) : restaurants.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-plum/25 bg-surface px-6 py-20 text-center">
            <UtensilsCrossed className="h-10 w-10 text-lavender" />
            <p className="mt-4 text-base font-semibold text-plum">
              No restaurants match your filters
            </p>
            <p className="mt-1 text-sm text-plum/65">Try clearing a filter or switching city.</p>
            <button
              type="button"
              onClick={resetFilters}
              className="mt-5 rounded-xl bg-royal px-5 py-2.5 text-sm font-semibold text-cream hover:bg-plum"
            >
              Reset filters
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {restaurants.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => onSelectRestaurant(r)}
                className={`group flex flex-col justify-between rounded-2xl border bg-surface p-5 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-lavender hover:shadow-md hover:shadow-plum/10 ${
                  r.is_open ? 'border-plum/12' : 'border-plum/15 opacity-80'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-lg font-bold leading-snug text-plum group-hover:text-royal">
                        {r.name}
                      </h3>
                      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm text-plum/65">
                        <span className="rounded-md bg-cream-dark/70 px-1.5 py-0.5 font-mono text-xs text-plum/75">
                          {r.id}
                        </span>
                        <span>{r.cuisine}</span>
                        <span>•</span>
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5" />
                          {r.city}
                        </span>
                      </div>
                    </div>

                    <span
                      className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${
                        r.is_open
                          ? 'bg-emerald-100 text-emerald-900'
                          : 'bg-rose-100 text-rose-900'
                      }`}
                    >
                      {r.is_open ? 'Open' : 'Closed'}
                    </span>
                  </div>

                  {/* React escapes plain text; never parse untrusted descriptions as HTML */}
                  <p className="mt-3.5 line-clamp-2 text-sm leading-relaxed text-plum/75">
                    {r.description}
                  </p>
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-plum/10 pt-3.5 text-sm font-medium text-plum/80">
                  <div className="flex items-center gap-3">
                    <span className="inline-flex items-center gap-1 rounded-full bg-gold/30 px-2.5 py-0.5 font-semibold text-plum">
                      <Star className="h-3.5 w-3.5 fill-plum text-plum" />
                      {r.rating.toFixed(1)}
                    </span>
                    <span className="text-plum/70">{priceBandLabel(r.price_band)}</span>
                  </div>

                  <div className="flex items-center gap-2.5 text-plum/70">
                    {r.eta_minutes !== null && (
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3.5 w-3.5 text-royal" />
                        {r.eta_minutes} min
                      </span>
                    )}
                    {r.distance_km !== null && <span>{r.distance_km.toFixed(1)} km</span>}
                  </div>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
