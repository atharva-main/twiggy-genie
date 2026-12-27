import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Clock,
  CloudSun,
  MapPin,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Star,
  UtensilsCrossed,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import { formatErrorMessage } from '../errors';
import { CITIES, CUISINES, type MealContext, type RestaurantSummary, type User } from '../types';
import { formatAllergen, formatINR, priceBandLabel } from './Badges';
import { GenieChatIcon } from './GenieChatIcon';

interface RestaurantsViewProps {
  user: User;
  mealContext: MealContext | null;
  onSelectRestaurant: (restaurant: RestaurantSummary) => void;
  onOpenGenie: () => void;
  onError: (msg: string) => void;
}

export function RestaurantsView({
  user,
  mealContext,
  onSelectRestaurant,
  onOpenGenie,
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
  const [sortBy, setSortBy] = useState<'distance' | 'eta' | 'rating'>('distance');

  const [restaurants, setRestaurants] = useState<RestaurantSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [filtersOpen, setFiltersOpen] = useState(false);

  useEffect(() => {
    setCity(user.city);
  }, [user.city]);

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
        const data = await api.searchRestaurants({
          city: city || undefined,
          cuisine: cuisine || undefined,
          query: query.trim() || undefined,
          min_rating: minRating ? Number(minRating) : undefined,
          max_price_band: maxPriceBand ? Number(maxPriceBand) : undefined,
          max_eta_minutes: maxEta ? Number(maxEta) : undefined,
          open_only: openOnly,
          veg_only: vegOnly,
          sort: sortBy,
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
  }, [
    city,
    cuisine,
    query,
    minRating,
    maxPriceBand,
    maxEta,
    openOnly,
    vegOnly,
    sortBy,
    user.lat,
    user.lng,
    onError,
  ]);

  const hasActiveFilter = Boolean(
    query.trim() || cuisine || minRating || maxPriceBand || maxEta || openOnly || vegOnly,
  );
  const sheetFilterCount =
    (cuisine ? 1 : 0) +
    (minRating ? 1 : 0) +
    (maxPriceBand ? 1 : 0) +
    (maxEta ? 1 : 0) +
    (sortBy !== 'distance' ? 1 : 0);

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
    setSortBy('distance');
  }

  return (
    <div className="flex flex-col gap-3 md:gap-8">
      <h1 className="sr-only md:hidden">Discover safe meals near you</h1>
      {/* Welcome / Safety Highlights Banner (desktop full, mobile compact below search) */}
      <section className="order-2 overflow-hidden rounded-2xl bg-plum text-cream shadow-lg shadow-plum/15 md:order-1 md:rounded-3xl">
        {/* Compact mobile hero */}
        <div className="space-y-3 p-4 md:hidden">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-gold/20 px-2.5 py-1 text-xs font-semibold text-gold">
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {mealContext ? mealContext.greeting : `Hi, ${user.city}`}
              </span>
            </div>
            {mealContext?.weather && (
              <div className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium text-cream/90">
                <CloudSun className="h-3.5 w-3.5 shrink-0 text-gold" />
                <span>
                  {Math.round(mealContext.weather.temp_c)}°C {mealContext.weather.condition}
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-cream/85">
            <span className="inline-flex items-center gap-1.5">
              <strong className="text-sm font-bold text-gold">{highlights.openCount}</strong>
              open now
            </span>
            {highlights.fastest?.eta_minutes !== null && highlights.fastest && (
              <button
                type="button"
                onClick={() => onSelectRestaurant(highlights.fastest!)}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2 py-1 font-medium text-cream/90 hover:bg-white/10 hover:text-gold"
              >
                <Zap className="h-3.5 w-3.5 shrink-0 text-gold" />
                <span>Fastest {highlights.fastest.eta_minutes} min</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onOpenGenie}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-gold px-4 py-2.5 text-sm font-bold text-plum shadow-md shadow-black/20 transition hover:bg-cream active:scale-[0.98]"
          >
            <GenieChatIcon className="h-4 w-4 shrink-0" />
            Ask Genie to order
            <ArrowRight className="h-4 w-4 shrink-0" />
          </button>
        </div>

        {/* Full desktop hero (>= 768px): wraps text beside cards, drops cards below at < 900px */}
        <div className="hidden px-6 py-7 sm:px-8 sm:py-8 md:block">
          <div className="flex flex-col justify-between gap-6 min-[900px]:flex-row min-[900px]:items-center">
            <div className="min-w-0 flex-1 space-y-2">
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

              <div className="pt-2">
                <button
                  type="button"
                  onClick={onOpenGenie}
                  className="inline-flex items-center gap-2 rounded-xl bg-gold px-5 py-2.5 text-sm font-bold text-plum shadow-md shadow-black/20 transition hover:bg-cream active:scale-[0.98]"
                >
                  <GenieChatIcon className="h-4 w-4" />
                  Ask Genie to order
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap gap-3 sm:gap-4">
              <div className="rounded-2xl border border-white/15 bg-white/10 px-5 py-3.5 text-center">
                <div className="text-2xl font-bold text-gold">{highlights.openCount}</div>
                <div className="whitespace-nowrap text-xs text-cream/75">Open now</div>
              </div>
              {highlights.fastest?.eta_minutes !== null && highlights.fastest && (
                <button
                  type="button"
                  onClick={() => onSelectRestaurant(highlights.fastest!)}
                  className="rounded-2xl border border-white/15 bg-white/10 px-5 py-3.5 text-left transition hover:border-gold hover:bg-white/15"
                >
                  <div className="flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold text-gold">
                    <Zap className="h-3.5 w-3.5 shrink-0" />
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
        </div>
      </section>

      {/* Search & Filters (mobile first, desktop below hero) */}
      <section className="order-1 space-y-2 rounded-2xl border border-plum/12 bg-surface p-2.5 shadow-sm md:order-2 md:space-y-4 md:p-6">
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:gap-3">
          <div className="relative min-w-0 lg:flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-plum/45 md:left-4 md:h-4 md:w-4" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search restaurants or cuisines..."
              aria-label="Search restaurants"
              className="min-h-[38px] w-full rounded-xl border border-plum/20 bg-cream/40 py-1.5 pl-9 pr-3 text-sm text-plum placeholder:text-plum/55 focus:border-royal focus:bg-surface md:min-h-0 md:py-2.5 md:pl-11 md:pr-4 md:text-base"
            />
          </div>

          <div className="hidden gap-2.5 md:flex md:flex-wrap">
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

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'distance' | 'eta' | 'rating')}
              aria-label="Sort restaurants"
              className="rounded-xl border border-plum/20 bg-cream/40 px-3.5 py-2.5 text-sm font-medium text-plum focus:border-royal focus:bg-surface"
            >
              <option value="distance">Nearest first</option>
              <option value="eta">Fastest ETA</option>
              <option value="rating">Top rated</option>
            </select>
          </div>
        </div>

        <div className="flex flex-nowrap items-center justify-between gap-1.5 md:flex-wrap md:gap-2.5 md:pt-1">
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
              onClick={() => setOpenOnly((v) => !v)}
              aria-pressed={openOnly}
              className={`inline-flex min-h-[32px] shrink-0 items-center justify-center whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-semibold leading-none transition md:min-h-0 md:px-4 md:py-1.5 md:text-sm md:leading-normal ${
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
              className={`inline-flex min-h-[32px] shrink-0 items-center justify-center whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-semibold leading-none transition md:min-h-0 md:px-4 md:py-1.5 md:text-sm md:leading-normal ${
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
              className="hidden items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium text-plum/70 hover:bg-cream-dark/60 hover:text-plum md:inline-flex"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
          </div>

          <span className="hidden text-sm font-medium text-plum/65 md:inline">
            {loading
              ? 'Loading...'
              : `${restaurants.length} restaurant${restaurants.length === 1 ? '' : 's'}`}
          </span>
        </div>
      </section>

      {/* Mobile Filters Bottom Sheet (no city dropdown; filters by header's city) */}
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
            aria-label="Filter restaurants"
            className="animate-sheet-up relative z-10 flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-surface text-plum shadow-2xl"
          >
            <div aria-hidden="true" className="flex justify-center bg-plum pt-2.5">
              <span className="h-1 w-10 rounded-full bg-white/30" />
            </div>
            <div className="flex items-center justify-between border-b border-gold/35 bg-plum px-5 py-3.5 text-cream">
              <div>
                <h2 className="text-base font-bold">Filters</h2>
                <p className="text-xs text-cream/75">Showing spots in {user.city}</p>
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
                  Cuisine
                </span>
                <select
                  value={cuisine}
                  onChange={(e) => setCuisine(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-plum/20 bg-cream/40 px-3.5 py-2.5 text-base font-medium text-plum focus:border-royal focus:bg-surface"
                >
                  <option value="">All cuisines</option>
                  {CUISINES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-bold uppercase tracking-wide text-plum/65">
                  Minimum rating
                </span>
                <select
                  value={minRating}
                  onChange={(e) => setMinRating(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-plum/20 bg-cream/40 px-3.5 py-2.5 text-base font-medium text-plum focus:border-royal focus:bg-surface"
                >
                  <option value="">Any rating</option>
                  <option value="3.5">3.5+ ★</option>
                  <option value="4.0">4.0+ ★</option>
                  <option value="4.5">4.5+ ★</option>
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-bold uppercase tracking-wide text-plum/65">
                  Price range
                </span>
                <select
                  value={maxPriceBand}
                  onChange={(e) => setMaxPriceBand(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-plum/20 bg-cream/40 px-3.5 py-2.5 text-base font-medium text-plum focus:border-royal focus:bg-surface"
                >
                  <option value="">Any price</option>
                  <option value="1">₹</option>
                  <option value="2">Up to ₹₹</option>
                  <option value="3">Up to ₹₹₹</option>
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-bold uppercase tracking-wide text-plum/65">
                  Delivery ETA
                </span>
                <select
                  value={maxEta}
                  onChange={(e) => setMaxEta(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-plum/20 bg-cream/40 px-3.5 py-2.5 text-base font-medium text-plum focus:border-royal focus:bg-surface"
                >
                  <option value="">Any ETA</option>
                  <option value="30">≤ 30 min</option>
                  <option value="45">≤ 45 min</option>
                  <option value="60">≤ 60 min</option>
                </select>
              </label>

              <label className="block space-y-1.5">
                <span className="text-xs font-bold uppercase tracking-wide text-plum/65">
                  Sort by
                </span>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as 'distance' | 'eta' | 'rating')}
                  className="min-h-[44px] w-full rounded-xl border border-plum/20 bg-cream/40 px-3.5 py-2.5 text-base font-medium text-plum focus:border-royal focus:bg-surface"
                >
                  <option value="distance">Nearest first</option>
                  <option value="eta">Fastest ETA</option>
                  <option value="rating">Top rated</option>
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
                Show {loading ? '…' : restaurants.length} restaurant
                {restaurants.length === 1 ? '' : 's'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Top-rated Highlights (shown when browsing unfiltered) */}
      {!loading && !hasActiveFilter && highlights.topRated.length > 0 && (
        <section className="order-3 space-y-4">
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
      <section className="order-4 space-y-4">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-lg font-bold text-plum md:text-xl">
            {hasActiveFilter ? 'Matching Restaurants' : `All Restaurants in ${city || 'All Cities'}`}
          </h2>
          <span className="shrink-0 text-xs font-medium text-plum/65 md:hidden">
            {loading
              ? 'Loading...'
              : `${restaurants.length} ${restaurants.length === 1 ? 'spot' : 'spots'}`}
          </span>
        </div>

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
