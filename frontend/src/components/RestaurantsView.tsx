import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  CloudSun,
  FunnelX,
  MapPin,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  UtensilsCrossed,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import {
  getCuisineThumbnail,
  getRestaurantCover,
  resolveImageUrl,
} from '../dishImages';
import { formatErrorMessage } from '../errors';
import { CUISINES, DIETS, type MealContext, type RestaurantSummary, type User } from '../types';
import {
  CornerBracket,
  formatAllergen,
  formatINR,
  formatPriceRange,
  priceBandLabel,
} from './Badges';
import {
  FilterPopover,
  type RestaurantFilterValues,
  type SortOption,
} from './FilterPopover';
import { GenieChatIcon } from './GenieChatIcon';
import { LazyPicture } from './LazyPicture';
import { SortDropdown, type SortDropdownOption } from './SortDropdown';

interface RestaurantsViewProps {
  user: User;
  mealContext: MealContext | null;
  onSelectRestaurant: (restaurant: RestaurantSummary) => void;
  onOpenGenie: () => void;
  onError: (msg: string) => void;
}

const RESTAURANT_SORT_OPTIONS: SortDropdownOption<SortOption>[] = [
  { value: 'distance', label: 'Nearest first', short: 'Nearest' },
  { value: 'eta', label: 'Fastest ETA', short: 'Fastest' },
  { value: 'rating', label: 'Top rated', short: 'Top rated' },
];

const LEAD_RESTAURANTS_COUNT = 3;
const CARD_EXIT_MS = 200;
const CARD_ENTER_MS = 300;
const CARD_FLIP_MS = 320;

type CardPhase = 'steady' | 'entering' | 'exiting';

interface AnimatedCardEntry {
  restaurant: RestaurantSummary;
  phase: CardPhase;
}

/**
 * Keeps cards mounted in place during filter updates:
 * - removed cards fade/scale out first
 * - surviving cards FLIP-glide into their new grid slots
 * - newly added cards fade/scale in
 */
function AnimatedRestaurantGrid({
  restaurants,
  onSelectRestaurant,
  onResetFilters,
  onSearchAllCities,
  gridClassName = 'grid min-h-[190px] grid-cols-1 gap-4 sm:grid-cols-2 md:gap-5 lg:grid-cols-3',
  showEmptyState = true,
}: {
  restaurants: RestaurantSummary[];
  onSelectRestaurant: (restaurant: RestaurantSummary) => void;
  onResetFilters: () => void;
  onSearchAllCities?: () => void;
  gridClassName?: string;
  showEmptyState?: boolean;
}) {
  const [entries, setEntries] = useState<AnimatedCardEntry[]>(() =>
    restaurants.map((restaurant) => ({ restaurant, phase: 'steady' })),
  );
  const entriesRef = useRef<AnimatedCardEntry[]>(entries);
  const itemRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const prevRectsRef = useRef<Map<string, DOMRect>>(new Map());
  const flipPendingRef = useRef(false);
  const exitTimerRef = useRef<number | null>(null);
  const enterTimerRef = useRef<number | null>(null);

  entriesRef.current = entries;

  function captureRects() {
    const rects = new Map<string, DOMRect>();
    itemRefs.current.forEach((el, id) => {
      rects.set(id, el.getBoundingClientRect());
    });
    prevRectsRef.current = rects;
  }

  function scheduleEnterSettle() {
    if (enterTimerRef.current) window.clearTimeout(enterTimerRef.current);
    enterTimerRef.current = window.setTimeout(() => {
      setEntries((prev) =>
        prev.some((e) => e.phase === 'entering')
          ? prev.map((e) => (e.phase === 'entering' ? { ...e, phase: 'steady' } : e))
          : prev,
      );
    }, CARD_ENTER_MS);
  }

  useEffect(() => {
    return () => {
      if (exitTimerRef.current) window.clearTimeout(exitTimerRef.current);
      if (enterTimerRef.current) window.clearTimeout(enterTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (exitTimerRef.current) {
      window.clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }

    const prev = entriesRef.current;
    const isIdentical =
      prev.length === restaurants.length &&
      prev.every((e, i) => e.phase === 'steady' && e.restaurant === restaurants[i]);
    if (isIdentical) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) {
      flipPendingRef.current = false;
      setEntries(restaurants.map((restaurant) => ({ restaurant, phase: 'steady' })));
      return;
    }

    const nextById = new Map(restaurants.map((r) => [r.id, r]));
    const prevById = new Map(prev.map((e) => [e.restaurant.id, e]));
    const exitingIds = prev
      .filter((e) => !nextById.has(e.restaurant.id))
      .map((e) => e.restaurant.id);

    const commitNext = (snapshot: AnimatedCardEntry[]) => {
      captureRects();
      const snapshotById = new Map(snapshot.map((e) => [e.restaurant.id, e]));
      flipPendingRef.current = snapshot.some((e) => nextById.has(e.restaurant.id));
      const nextEntries: AnimatedCardEntry[] = restaurants.map((restaurant) => {
        const existing = snapshotById.get(restaurant.id);
        const phase: CardPhase =
          !existing || existing.phase === 'exiting' ? 'entering' : 'steady';
        return { restaurant, phase };
      });
      setEntries(nextEntries);
      if (nextEntries.some((e) => e.phase === 'entering')) {
        scheduleEnterSettle();
      }
    };

    if (exitingIds.length > 0 && prev.length > 0) {
      const exitSet = new Set(exitingIds);
      const marked: AnimatedCardEntry[] = prev.map((e) => {
        if (exitSet.has(e.restaurant.id)) {
          return { restaurant: e.restaurant, phase: 'exiting' };
        }
        const updated = nextById.get(e.restaurant.id);
        return { restaurant: updated ?? e.restaurant, phase: e.phase };
      });
      setEntries(marked);
      exitTimerRef.current = window.setTimeout(() => {
        exitTimerRef.current = null;
        const surviving = marked.filter((e) => e.phase !== 'exiting');
        commitNext(surviving);
      }, CARD_EXIT_MS);
    } else {
      // Only additions, reorders, or data updates.
      const prevNeedsRestore = prev.some((e) => e.phase === 'exiting' && nextById.has(e.restaurant.id));
      if (prevNeedsRestore) {
        captureRects();
        flipPendingRef.current = true;
        const nextEntries: AnimatedCardEntry[] = restaurants.map((restaurant) => {
          const existing = prevById.get(restaurant.id);
          return {
            restaurant,
            phase: !existing || existing.phase === 'exiting' ? 'entering' : 'steady',
          };
        });
        setEntries(nextEntries);
        scheduleEnterSettle();
      } else {
        commitNext(prev);
      }
    }
  }, [restaurants]);

  useLayoutEffect(() => {
    if (!flipPendingRef.current) return;
    flipPendingRef.current = false;
    const prevRects = prevRectsRef.current;
    if (prevRects.size === 0) return;

    const moving: HTMLDivElement[] = [];
    entries.forEach((entry) => {
      if (entry.phase !== 'steady') return;
      const el = itemRefs.current.get(entry.restaurant.id);
      const prev = prevRects.get(entry.restaurant.id);
      if (!el || !prev) return;
      const next = el.getBoundingClientRect();
      const dx = prev.left - next.left;
      const dy = prev.top - next.top;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
      el.style.transition = 'none';
      el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
      moving.push(el);
    });

    if (moving.length === 0) return;
    // Commit inverted positions before animating back to layout coordinates.
    void moving[0].getBoundingClientRect();
    moving.forEach((el) => {
      el.style.transition = `transform ${CARD_FLIP_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`;
      el.style.transform = '';
      el.addEventListener(
        'transitionend',
        () => {
          el.style.transition = '';
        },
        { once: true },
      );
    });
  }, [entries]);

  if (entries.length === 0) {
    if (!showEmptyState) return null;
    return (
      <div className="animate-card-enter flex flex-col items-center justify-center rounded-2xl border border-dashed border-plum/25 bg-surface px-6 py-16 text-center md:py-20">
        <UtensilsCrossed className="h-10 w-10 text-lavender" />
        <p className="mt-4 text-base font-semibold text-plum">
          No restaurants match your filters
        </p>
        <p className="mt-1 text-sm text-plum/65">
          Try clearing a filter or picking another cuisine.
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={onResetFilters}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-royal px-5 text-sm font-semibold text-cream transition-colors hover:bg-plum"
          >
            <FunnelX className="h-4 w-4" />
            Clear all filters
          </button>
          {onSearchAllCities && (
            <button
              type="button"
              onClick={onSearchAllCities}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-plum/18 bg-surface px-4 text-sm font-semibold text-plum transition-colors hover:border-royal hover:text-royal"
            >
              <MapPin className="h-4 w-4 text-royal" />
              Search all cities
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={gridClassName}>
      {entries.map(({ restaurant, phase }) => (
        <div
          key={restaurant.id}
          ref={(el) => {
            if (el) {
              itemRefs.current.set(restaurant.id, el);
            } else {
              itemRefs.current.delete(restaurant.id);
            }
          }}
          className={
            phase === 'entering'
              ? 'animate-card-enter'
              : phase === 'exiting'
                ? 'animate-card-exit'
                : undefined
          }
        >
          <LayeredRestaurantCard
            restaurant={restaurant}
            onSelect={() => onSelectRestaurant(restaurant)}
          />
        </div>
      ))}
    </div>
  );
}

function LayeredRestaurantCard({
  restaurant,
  featured = false,
  onSelect,
}: {
  restaurant: RestaurantSummary;
  featured?: boolean;
  onSelect: () => void;
}) {
  const coverBase =
    resolveImageUrl(restaurant.image_key) ??
    getRestaurantCover(restaurant.id, restaurant.cuisine);
  const closed = !restaurant.is_open;

  return (
    <button
      type="button"
      onClick={onSelect}
      className="group relative block w-full pb-2 pl-1.5 pr-2 text-left focus-visible:outline-none"
    >
      {/* Japanese-inspired rounded L-bracket (「) hugging the top-left corner */}
      <CornerBracket tone={featured ? 'featured' : 'default'} />

      {/* Static symmetrical offset backplate: exactly 6px down & 6px right of photo canvas */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute bottom-0.5 left-3 right-0.5 top-1.5 rounded-2xl border ${
          featured
            ? 'border-gold/80 bg-gold/12'
            : closed
              ? 'border-plum/18 bg-plum/[0.03]'
              : 'border-plum/22 bg-plum/[0.05]'
        }`}
      />

      {/* Primary compact photo canvas (info sits directly over lighter plum fade) */}
      <div
        className={`relative w-full overflow-hidden rounded-2xl border bg-plum shadow-sm transition-shadow duration-300 group-hover:shadow-md group-hover:shadow-plum/20 ${
          featured ? 'h-[196px] border-gold/65' : 'h-[178px] border-plum/18'
        } ${closed ? 'opacity-90' : ''}`}
      >
        {coverBase ? (
          <LazyPicture
            basePath={coverBase}
            alt={restaurant.name}
            width={640}
            height={360}
            priority={featured}
            className={`h-full w-full object-cover group-hover:scale-[1.07] ${
              closed ? 'grayscale-[55%]' : ''
            }`}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-plum">
            <UtensilsCrossed className="h-8 w-8 text-gold/35" />
          </div>
        )}

        {/* Lighter gradient fade: top of photo stays vibrant, bottom-left keeps crisp text contrast */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[72%] bg-gradient-to-t from-plum/90 via-plum/42 to-transparent"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 w-[62%] bg-gradient-to-r from-plum/48 via-plum/14 to-transparent"
        />

        {/* Top-right floating rating + price module */}
        <div className="absolute right-2.5 top-2.5 inline-flex items-center gap-2 rounded-xl bg-plum/88 px-2.5 py-1 text-xs font-bold leading-none tabular-nums text-gold shadow-sm ring-1 ring-gold/40">
          <span className="inline-flex items-center gap-1">
            <Star className="h-3 w-3 fill-gold text-gold" />
            {restaurant.rating.toFixed(1)}
          </span>
          <span className="h-3 w-px bg-gold/30" aria-hidden="true" />
          <span className="text-[11px] font-semibold text-cream/85">
            {formatPriceRange(restaurant)}
          </span>
        </div>

        {/* Bottom-left typography block directly over gradient fade */}
        <div className="absolute inset-x-3.5 bottom-3 pr-20 drop-shadow-[0_1px_2px_rgba(42,18,54,0.8)]">
          <div className="flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-gold">
            <span className="font-mono text-[10px] opacity-85">{restaurant.id}</span>
            <span className="text-cream/50">•</span>
            <span className="truncate">{restaurant.cuisine}</span>
            <span className="text-cream/50">•</span>
            <span className="inline-flex shrink-0 items-center gap-0.5 text-cream/90">
              <MapPin className="h-2.5 w-2.5" />
              {restaurant.city}
            </span>
          </div>

          <h3 className="mt-0.5 line-clamp-1 text-[17px] font-bold leading-snug text-cream transition-colors group-hover:text-gold">
            {restaurant.name}
          </h3>

          {/* Verbatim plain text only: never interpret untrusted descriptions as HTML */}
          <p className="mt-0.5 line-clamp-1 text-[12px] leading-snug text-cream/80">
            {restaurant.description}
          </p>
        </div>
      </div>

      {/* Offset top-left status / featured tab breaking 6px past the card edge */}
      <div className="absolute left-0 top-3 z-10 flex items-center">
        {featured ? (
          <span className="inline-flex items-center gap-1 rounded-lg border border-plum/15 bg-gold py-1 pl-2.5 pr-3 text-[10px] font-bold uppercase tracking-wider text-plum shadow-md">
            <Sparkles className="h-3 w-3" />
            Featured
          </span>
        ) : (
          <span
            className={`inline-flex items-center gap-1.5 rounded-lg border py-1 pl-2.5 pr-3 text-[10px] font-bold uppercase tracking-wider shadow-md ${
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
        )}
      </div>

      {/* Offset bottom-right floating ETA plate breaking across the card edge */}
      <div
        className={`absolute bottom-0 right-3 z-10 inline-flex min-w-[66px] flex-col items-end justify-center rounded-xl border px-2.5 py-1.5 text-right shadow-md transition-[background-color,border-color,color,transform,box-shadow] duration-250 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:-translate-y-0.5 group-hover:shadow-lg group-hover:shadow-plum/15 group-active:scale-[0.97] ${
          featured
            ? 'border-gold bg-gold text-plum group-hover:bg-cream'
            : 'border-gold/55 bg-surface text-plum group-hover:border-gold group-hover:bg-gold'
        }`}
      >
        <span className="inline-flex items-center gap-1 text-[11px] font-bold leading-none tabular-nums">
          <Clock className="h-2.5 w-2.5 shrink-0 opacity-80" />
          {restaurant.eta_minutes !== null
            ? `${restaurant.eta_minutes}m`
            : restaurant.open_hours}
        </span>
        <span className="mt-0.5 inline-flex items-center gap-0.5 text-[10px] font-semibold leading-none tabular-nums text-plum/65">
          {restaurant.distance_km !== null ? `${restaurant.distance_km.toFixed(1)} km` : 'Menu'}
          <ArrowRight className="h-2.5 w-2.5 transition-transform duration-150 group-hover:translate-x-0.5" />
        </span>
      </div>
    </button>
  );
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
  const [sortBy, setSortBy] = useState<SortOption>('distance');

  const [restaurants, setRestaurants] = useState<RestaurantSummary[]>([]);
  const [baseline, setBaseline] = useState<{
    key: string;
    items: RestaurantSummary[];
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const cuisineRailRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [railScrollState, setRailScrollState] = useState({
    overflows: false,
    canLeft: false,
    canRight: false,
  });
  const trimmedQuery = query.trim();
  const isSearching = trimmedQuery.length > 0;
  const baselineKey = `${city}|${user.lat}|${user.lng}`;

  // Keyboard shortcut: press `/` outside form fields to jump straight to restaurant search.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      searchInputRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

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
          sort: sortBy,
          limit: 60,
        });
        if (!cancelled) {
          setRestaurants(data);
          setHasLoadedOnce(true);
          const isUnfiltered =
            !cuisine &&
            !query.trim() &&
            !minRating &&
            !maxPriceBand &&
            !maxEta &&
            !openOnly &&
            !vegOnly &&
            sortBy === 'distance' &&
            city === user.city;
          if (isUnfiltered) {
            setBaseline({ key: baselineKey, items: data });
          }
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
    user.city,
    user.lat,
    user.lng,
    baselineKey,
    onError,
  ]);

  const filterValues: RestaurantFilterValues = {
    city,
    minRating,
    maxPriceBand,
    maxEta,
    openOnly,
    vegOnly,
  };

  function handleFilterChange<K extends keyof RestaurantFilterValues>(
    key: K,
    value: RestaurantFilterValues[K],
  ) {
    switch (key) {
      case 'city':
        setCity(value as string);
        break;
      case 'minRating':
        setMinRating(value as string);
        break;
      case 'maxPriceBand':
        setMaxPriceBand(value as string);
        break;
      case 'maxEta':
        setMaxEta(value as string);
        break;
      case 'openOnly':
        setOpenOnly(value as boolean);
        break;
      case 'vegOnly':
        setVegOnly(value as boolean);
        break;
    }
  }

  function resetPopupFilters() {
    setCity(user.city);
    setMinRating('');
    setMaxPriceBand('');
    setMaxEta('');
    setOpenOnly(false);
    setVegOnly(false);
  }

  function resetAllFilters() {
    resetPopupFilters();
    setCuisine('');
    setQuery('');
    setSortBy('distance');
  }

  const popupFilterCount =
    (city !== user.city ? 1 : 0) +
    (minRating ? 1 : 0) +
    (maxPriceBand ? 1 : 0) +
    (maxEta ? 1 : 0) +
    (openOnly ? 1 : 0) +
    (vegOnly ? 1 : 0);

  const activeChips: { key: string; label: string; onClear: () => void }[] = [];
  if (cuisine) {
    activeChips.push({ key: 'cuisine', label: cuisine, onClear: () => setCuisine('') });
  }
  if (city !== user.city) {
    activeChips.push({
      key: 'city',
      label: city || 'All cities',
      onClear: () => setCity(user.city),
    });
  }
  if (openOnly) {
    activeChips.push({ key: 'open', label: 'Open now', onClear: () => setOpenOnly(false) });
  }
  if (vegOnly) {
    activeChips.push({ key: 'veg', label: 'Pure veg', onClear: () => setVegOnly(false) });
  }
  if (minRating) {
    activeChips.push({
      key: 'rating',
      label: `${minRating}+ ★`,
      onClear: () => setMinRating(''),
    });
  }
  if (maxPriceBand) {
    activeChips.push({
      key: 'price',
      label: `Up to ${priceBandLabel(Number(maxPriceBand))}`,
      onClear: () => setMaxPriceBand(''),
    });
  }
  if (maxEta) {
    activeChips.push({ key: 'eta', label: `≤ ${maxEta} min`, onClear: () => setMaxEta('') });
  }

  const highlights = useMemo(() => {
    // Keep hero stats & Top Highlights pinned to the unfiltered city baseline so filters don't shift the page.
    const source = baseline && baseline.key === baselineKey ? baseline.items : restaurants;
    const open = source.filter((r) => r.is_open);
    const pool = open.length > 0 ? open : source;
    const topRated = [...pool].sort((a, b) => b.rating - a.rating).slice(0, 3);
    const fastest =
      [...pool]
        .filter((r) => r.eta_minutes !== null)
        .sort((a, b) => (a.eta_minutes ?? 999) - (b.eta_minutes ?? 999))[0] ?? null;
    return { topRated, fastest, openCount: open.length };
  }, [baseline, baselineKey, restaurants]);

  const leadRestaurants = useMemo(
    () => (isSearching ? restaurants : restaurants.slice(0, LEAD_RESTAURANTS_COUNT)),
    [isSearching, restaurants],
  );
  const remainingRestaurants = useMemo(
    () => (isSearching ? [] : restaurants.slice(LEAD_RESTAURANTS_COUNT)),
    [isSearching, restaurants],
  );
  const exploreMoreRestaurants = useMemo(() => {
    if (!cuisine && !isSearching) return [];
    if (!baseline || baseline.key !== baselineKey) return [];
    const excludedIds = new Set<string>([
      ...highlights.topRated.map((r) => r.id),
      ...restaurants.map((r) => r.id),
    ]);
    const selectedCuisine = cuisine.toLowerCase();
    return baseline.items.filter(
      (r) =>
        !excludedIds.has(r.id) &&
        (!selectedCuisine || r.cuisine.toLowerCase() !== selectedCuisine),
    );
  }, [baseline, baselineKey, cuisine, highlights.topRated, isSearching, restaurants]);

  const suggestedSet = useMemo(
    () => new Set(mealContext?.suggested_cuisines ?? []),
    [mealContext],
  );

  // Only show cuisines that actually exist in the current city baseline (no dead zero-result tiles).
  const availableCuisineCounts = useMemo(() => {
    if (!baseline || baseline.key !== baselineKey) return null;
    const counts = new Map<string, number>();
    for (const r of baseline.items) {
      counts.set(r.cuisine, (counts.get(r.cuisine) ?? 0) + 1);
    }
    return counts;
  }, [baseline, baselineKey]);

  const visibleCuisines = useMemo(() => {
    if (!availableCuisineCounts) return CUISINES;
    return CUISINES.filter(
      (c) => (availableCuisineCounts.get(c) ?? 0) > 0 || cuisine === c,
    );
  }, [availableCuisineCounts, cuisine]);

  // Show/enable cuisine rail arrows only when the rail actually overflows horizontally.
  // Re-run when isSearching or tile count changes so observers re-attach cleanly.
  useEffect(() => {
    const el = cuisineRailRef.current;
    if (!el) return;

    const update = () => {
      const overflows = el.scrollWidth > el.clientWidth + 1;
      const canLeft = overflows && el.scrollLeft > 1;
      const canRight = overflows && el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setRailScrollState((prev) =>
        prev.overflows === overflows && prev.canLeft === canLeft && prev.canRight === canRight
          ? prev
          : { overflows, canLeft, canRight },
      );
    };

    update();
    el.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);

    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    observer?.observe(el);

    return () => {
      el.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      observer?.disconnect();
    };
  }, [isSearching, visibleCuisines.length]);

  const dietLabel = useMemo(
    () => DIETS.find((d) => d.value === user.diet)?.label ?? user.diet,
    [user.diet],
  );

  const quickSearchChips = useMemo(() => {
    const fromContext = mealContext?.suggested_cuisines ?? [];
    const base = fromContext.length > 0 ? fromContext : ['Biryani', 'Dosa', 'Chaat', 'Chinese'];
    return base.slice(0, 4);
  }, [mealContext]);

  const fastestCover = highlights.fastest
    ? (resolveImageUrl(highlights.fastest.image_key) ??
      getRestaurantCover(highlights.fastest.id, highlights.fastest.cuisine))
    : null;

  function scrollCuisineRail(dir: -1 | 1) {
    const el = cuisineRailRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * 280, behavior: 'smooth' });
  }

  function handleCuisineSelect(selected: string) {
    if (isSearching) {
      // Treat cuisine tiles as a separate browse flow so clicking one below search results
      // never narrows the search box above into an empty intersection.
      setQuery('');
      setCuisine(selected);
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          cuisineRailRef.current?.closest('section')?.scrollIntoView({
            behavior: 'smooth',
            block: 'start',
          });
        });
      });
      return;
    }
    setCuisine((prev) => (prev === selected ? '' : selected));
  }

  const resultsHeading = isSearching
    ? `Results for "${trimmedQuery}"`
    : cuisine
      ? `${cuisine} in ${city || 'All Cities'}`
      : `All Restaurants in ${city || 'All Cities'}`;

  const cuisineRailSection = (
    <section aria-label="Browse by cuisine" className="scroll-mt-24 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-[16px] font-bold tracking-tight text-plum sm:text-lg md:text-xl">
            What&apos;s on your mind?
          </h2>
        </div>

        <div className="flex items-center gap-2">
          {cuisine && (
            <button
              type="button"
              onClick={() => setCuisine('')}
              className="inline-flex h-8 items-center gap-1 rounded-full border border-plum/15 bg-surface px-3 text-xs font-semibold text-royal transition-colors hover:border-royal hover:bg-lavender/10"
            >
              <X className="h-3.5 w-3.5" />
              All cuisines
            </button>
          )}
          {railScrollState.overflows && (
            <div className="hidden items-center gap-1.5 sm:flex">
              <button
                type="button"
                onClick={() => scrollCuisineRail(-1)}
                disabled={!railScrollState.canLeft}
                aria-label="Scroll cuisines left"
                className="flex h-8 w-8 items-center justify-center rounded-full border border-plum/15 bg-surface text-plum shadow-[var(--shadow-card)] transition-colors hover:border-lavender hover:text-royal disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:border-plum/15 disabled:hover:text-plum"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => scrollCuisineRail(1)}
                disabled={!railScrollState.canRight}
                aria-label="Scroll cuisines right"
                className="flex h-8 w-8 items-center justify-center rounded-full border border-plum/15 bg-surface text-plum shadow-[var(--shadow-card)] transition-colors hover:border-lavender hover:text-royal disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:border-plum/15 disabled:hover:text-plum"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </div>

      <div
        ref={cuisineRailRef}
        className={`no-scrollbar flex snap-x snap-mandatory scroll-px-1 gap-3.5 overflow-x-auto px-1 pb-2 pt-1 sm:gap-6 ${
          visibleCuisines.length >= 7 ? 'md:justify-between md:gap-5' : 'md:justify-start md:gap-9'
        }`}
      >
        {visibleCuisines.map((c) => {
          const thumb = getCuisineThumbnail(c);
          const active = cuisine === c;
          const suggested = suggestedSet.has(c);
          const count = availableCuisineCounts?.get(c);

          return (
            <button
              key={c}
              type="button"
              onClick={() => handleCuisineSelect(c)}
              aria-pressed={active}
              className="group flex shrink-0 snap-start flex-col items-center gap-2 focus-visible:outline-none"
            >
              <div className="relative">
                <div
                  className={`h-[76px] w-[76px] overflow-hidden rounded-full bg-cream-dark shadow-[var(--shadow-card)] transition-all duration-200 sm:h-[92px] sm:w-[92px] ${
                    active
                      ? 'ring-[3px] ring-royal ring-offset-2 ring-offset-cream'
                      : 'ring-2 ring-surface group-hover:ring-lavender/80 group-hover:ring-offset-2 group-hover:ring-offset-cream'
                  }`}
                >
                  {thumb ? (
                    <LazyPicture
                      basePath={thumb}
                      alt={c}
                      width={220}
                      height={220}
                      eager
                      className="h-full w-full object-cover group-hover:scale-110"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center">
                      <UtensilsCrossed className="h-6 w-6 text-plum/40" />
                    </div>
                  )}
                </div>

                {active ? (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 right-0 flex h-6 w-6 items-center justify-center rounded-full bg-gold text-plum shadow-sm ring-2 ring-cream"
                  >
                    <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                  </span>
                ) : suggested ? (
                  <span
                    title="Great right now"
                    aria-label="Recommended right now"
                    className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full bg-gold ring-2 ring-cream"
                  />
                ) : null}
              </div>

              <div className="flex flex-col items-center">
                <span
                  className={`max-w-[82px] truncate text-center text-[11px] leading-tight transition-colors sm:max-w-[96px] sm:text-[13px] ${
                    active
                      ? 'font-bold text-royal'
                      : 'font-semibold text-plum/85 group-hover:text-royal'
                  }`}
                >
                  {c}
                </span>
                {count !== undefined && (
                  <span className="mt-0.5 text-[10px] font-medium leading-none tabular-nums text-plum/50">
                    {count} spot{count === 1 ? '' : 's'}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );

  return (
    <div className="flex flex-col gap-5 md:gap-8">
      {/* Main Top Section: Sleek compact layered hero with safety pills, stats & quick search */}
      <section className="relative z-10 overflow-hidden rounded-2xl border border-gold/25 bg-plum text-cream shadow-[var(--shadow-header)] md:rounded-3xl">
        {/* Ambient radial royal/lavender + subtle gold lighting */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage:
              'radial-gradient(600px circle at 92% -15%, rgba(154,107,211,0.30), transparent 62%), radial-gradient(460px circle at 8% 118%, rgba(210,180,91,0.16), transparent 60%)',
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-gold/45 to-transparent"
        />

        <div className="relative z-10 p-3.5 sm:p-5 md:px-7 md:py-5">
          {/* Top row: Greeting / Headline / Safety pills + Upgraded Stat Cards */}
          <div className="flex flex-col justify-between gap-3.5 min-[900px]:flex-row min-[900px]:items-center md:gap-5">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <div className="inline-flex items-center gap-1.5 rounded-full border border-gold/30 bg-gold/18 px-2.5 py-0.5 text-[11px] font-semibold text-gold sm:text-xs md:px-3 md:py-1">
                  <Sparkles className="h-3 w-3 shrink-0 md:h-3.5 md:w-3.5" />
                  <span className="truncate">
                    {mealContext
                      ? `${mealContext.greeting} • ${mealContext.meal_slot} in ${user.city}`
                      : `Curated for ${user.city}`}
                  </span>
                </div>
                {mealContext?.weather && (
                  <div className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.08] px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-cream/90 sm:text-xs md:gap-1.5 md:px-3 md:py-1">
                    <CloudSun className="h-3 w-3 shrink-0 text-gold md:h-3.5 md:w-3.5" />
                    <span>
                      {Math.round(mealContext.weather.temp_c)}°C {mealContext.weather.condition}
                    </span>
                  </div>
                )}
              </div>

              <h1 className="text-[19px] font-bold leading-tight tracking-tight sm:text-2xl md:text-[26px]">
                Discover safe, delicious meals near you
              </h1>

              {/* Scannable safety profile pills (visible on both desktop and mobile) */}
              <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 md:flex-wrap md:overflow-visible md:pb-0">
                <span className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-gold/35 bg-gold/15 px-2.5 text-[11px] font-semibold leading-none text-gold">
                  <ShieldCheck className="h-3 w-3 shrink-0" />
                  {dietLabel}
                </span>
                {user.allergens.map((a) => (
                  <span
                    key={a}
                    className="inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.08] px-2.5 text-[11px] font-medium leading-none capitalize text-cream/90"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-rose-400" aria-hidden="true" />
                    No {formatAllergen(a)}
                  </span>
                ))}
                {user.default_budget !== null && (
                  <span className="inline-flex h-6 shrink-0 items-center rounded-full border border-white/15 bg-white/[0.08] px-2.5 text-[11px] font-medium leading-none tabular-nums text-cream/90">
                    Budget ≤ {formatINR(user.default_budget)}
                  </span>
                )}
              </div>
            </div>

            {/* Upgraded desktop live stat cards */}
            <div className="hidden shrink-0 items-stretch gap-2.5 min-[900px]:flex">
              <div className="flex min-h-[72px] min-w-[94px] flex-col items-center justify-center rounded-2xl border border-white/14 bg-white/[0.07] px-4 py-2.5 text-center backdrop-blur-[2px]">
                <div className="flex items-center gap-1.5 text-xl font-bold leading-tight tabular-nums text-gold">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" aria-hidden="true" />
                  {highlights.openCount}
                </div>
                <div className="mt-0.5 whitespace-nowrap text-[11px] font-medium text-cream/75">
                  Open now
                </div>
              </div>

              {highlights.fastest?.eta_minutes !== null && highlights.fastest && (
                <button
                  type="button"
                  onClick={() => onSelectRestaurant(highlights.fastest!)}
                  className="group flex min-h-[72px] items-center gap-3 rounded-2xl border border-white/15 bg-white/[0.08] p-2 pr-3.5 text-left backdrop-blur-[2px] transition-[background-color,border-color,transform] duration-200 hover:border-gold/65 hover:bg-white/[0.13] active:scale-[0.98]"
                >
                  {fastestCover ? (
                    <div className="h-[52px] w-[52px] shrink-0 overflow-hidden rounded-xl border border-gold/30 bg-plum">
                      <LazyPicture
                        basePath={fastestCover}
                        alt={highlights.fastest.name}
                        width={220}
                        height={220}
                        eager
                        className="h-full w-full object-cover group-hover:scale-110"
                      />
                    </div>
                  ) : (
                    <div className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-xl border border-gold/25 bg-gold/15">
                      <Zap className="h-5 w-5 text-gold" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-1 whitespace-nowrap text-[10px] font-bold uppercase tracking-wider text-gold">
                      <Zap className="h-3 w-3 shrink-0" />
                      Fastest
                    </div>
                    <div className="mt-0.5 text-base font-bold leading-tight tabular-nums text-cream">
                      {highlights.fastest.eta_minutes} min
                    </div>
                    <div className="max-w-[132px] truncate text-[11px] text-cream/72">
                      {highlights.fastest.name}
                    </div>
                  </div>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-gold/75 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-gold" />
                </button>
              )}
            </div>
          </div>

          {/* Embedded Search bar + `/` shortcut hint + Ask Genie action */}
          <div className="mt-3 flex flex-col gap-2.5 border-t border-white/12 pt-3 sm:mt-3.5 sm:pt-3.5 md:mt-4 md:flex-row md:items-center">
            <div className="flex min-w-0 flex-1 items-center rounded-2xl border border-gold/25 bg-surface p-1 text-plum shadow-md shadow-black/15 transition-shadow focus-within:ring-2 focus-within:ring-gold/55">
              <div className="relative flex min-w-0 flex-1 items-center">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-plum/45 md:left-3.5" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search restaurants, dishes, or cuisines..."
                  aria-label="Search restaurants"
                  className={`h-10 w-full rounded-xl bg-transparent pl-9 text-sm text-plum placeholder:text-plum/50 outline-none focus:outline-none md:h-[44px] md:pl-10 md:text-[15px] ${
                    query ? 'pr-9' : 'pr-3 lg:pr-11'
                  }`}
                />
                {query ? (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    aria-label="Clear search"
                    className="absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg text-plum/45 transition-colors hover:bg-cream-dark/70 hover:text-plum"
                  >
                    <X className="h-4 w-4" />
                  </button>
                ) : (
                  <kbd
                    title="Press / to search"
                    className="pointer-events-none absolute right-2.5 top-1/2 hidden h-6 min-w-6 -translate-y-1/2 items-center justify-center rounded-md border border-plum/15 bg-cream/80 px-1.5 font-mono text-[11px] font-semibold text-plum/55 lg:inline-flex"
                  >
                    /
                  </kbd>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={onOpenGenie}
              className="group inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-2xl bg-gold px-5 text-sm font-bold text-plum shadow-sm transition-[background-color,box-shadow,transform] duration-150 hover:bg-cream hover:shadow-md active:scale-[0.98] md:h-[54px] md:px-6"
            >
              <GenieChatIcon className="h-4 w-4 shrink-0" />
              <span>Ask Genie</span>
              <ArrowRight className="h-4 w-4 shrink-0 transition-transform duration-150 group-hover:translate-x-0.5" />
            </button>
          </div>

          {/* 1-tap quick-search chips + compact mobile open/fastest pills */}
          <div className="no-scrollbar mt-2.5 flex flex-nowrap items-center gap-1.5 overflow-x-auto md:flex-wrap md:overflow-visible">
            <span className="shrink-0 pr-0.5 text-[10px] font-bold uppercase tracking-wider text-cream/50">
              Try
            </span>
            {quickSearchChips.map((term) => {
              const active = query.trim().toLowerCase() === term.toLowerCase();
              return (
                <button
                  key={term}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setQuery(active ? '' : term)}
                  className={`inline-flex h-7 shrink-0 items-center rounded-full border px-2.5 text-[11px] font-semibold leading-none transition-colors ${
                    active
                      ? 'border-gold bg-gold text-plum shadow-xs'
                      : 'border-white/15 bg-white/[0.07] text-cream/90 hover:border-gold/55 hover:bg-white/[0.14] hover:text-gold'
                  }`}
                >
                  {term}
                </button>
              );
            })}

            {/* Mobile-only open/fastest strip tucked cleanly onto the same row */}
            <span className="mx-1 h-4 w-px shrink-0 bg-white/15 min-[900px]:hidden" aria-hidden="true" />
            <span className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.08] px-2.5 text-[11px] font-medium tabular-nums text-cream/90 min-[900px]:hidden">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
              <strong className="font-bold text-gold">{highlights.openCount}</strong>
              <span>open</span>
            </span>
            {highlights.fastest?.eta_minutes !== null && highlights.fastest && (
              <button
                type="button"
                onClick={() => onSelectRestaurant(highlights.fastest!)}
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-white/15 bg-white/[0.08] px-2.5 text-[11px] font-medium tabular-nums text-cream/95 transition-colors hover:border-gold/60 hover:text-gold min-[900px]:hidden"
              >
                <Zap className="h-3 w-3 shrink-0 text-gold" />
                <span>{highlights.fastest.eta_minutes}m fastest</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* "What's on your mind?" sits above browse results, and shifts below search results while searching */}
      {!isSearching && cuisineRailSection}

      {/* Lead Restaurants / Search Results Section */}
      <section className="relative z-20 flex flex-col gap-3.5 md:gap-4">
        <div>
          <div className="flex items-center gap-2 sm:gap-3">
            <h2 className="min-w-0 truncate text-[16px] font-bold leading-tight tracking-tight text-plum sm:shrink-0 sm:text-lg md:text-xl">
              {resultsHeading}
            </h2>
            <span
              aria-hidden="true"
              className="relative mx-1 h-[3px] min-w-2 flex-1 overflow-hidden rounded-full bg-plum/15 sm:mx-2 sm:min-w-4"
            >
              {loading && hasLoadedOnce && (
                <span className="animate-timeline-shimmer absolute inset-y-0 left-0 w-1/2 rounded-full opacity-80" />
              )}
            </span>
            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <SortDropdown
                value={sortBy}
                defaultValue="distance"
                options={RESTAURANT_SORT_OPTIONS}
                ariaLabel="Sort restaurants"
                onChange={setSortBy}
                compactMobile
                align="right"
              />
              <FilterPopover
                values={filterValues}
                defaultCity={user.city}
                activeCount={popupFilterCount}
                resultCount={restaurants.length}
                loading={loading}
                onChange={handleFilterChange}
                onResetAll={resetPopupFilters}
              />
            </div>
          </div>

          {/* Active filter chips (smooth height collapse/expand so the grid glides instead of snapping) */}
          <div
            className={`grid transition-[grid-template-rows,opacity,margin] duration-200 ease-out ${
              activeChips.length > 0
                ? 'mt-3 grid-rows-[1fr] opacity-100'
                : 'mt-0 grid-rows-[0fr] opacity-0'
            }`}
            aria-hidden={activeChips.length === 0}
          >
            <div className="overflow-hidden">
              <div className="no-scrollbar flex flex-nowrap items-center gap-2 overflow-x-auto pb-0.5 md:flex-wrap md:overflow-visible">
                {activeChips.map((chip) => (
                  <button
                    key={chip.key}
                    type="button"
                    tabIndex={activeChips.length > 0 ? 0 : -1}
                    onClick={chip.onClear}
                    className="animate-card-enter inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-plum/18 bg-surface px-2.5 text-xs font-semibold text-plum shadow-[var(--shadow-card)] transition-colors hover:border-royal hover:bg-lavender/10 hover:text-royal"
                  >
                    <span>{chip.label}</span>
                    <X className="h-3 w-3 text-plum/55" />
                  </button>
                ))}
                <button
                  type="button"
                  tabIndex={activeChips.length > 0 ? 0 : -1}
                  onClick={resetAllFilters}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2 text-xs font-semibold text-royal transition-colors hover:bg-lavender/12 hover:text-plum"
                >
                  <FunnelX className="h-3.5 w-3.5" />
                  Clear all
                </button>
              </div>
            </div>
          </div>
        </div>

        {loading && !hasLoadedOnce ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:gap-5 lg:grid-cols-3">
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="relative pb-2 pl-1.5 pr-2">
                <div className="absolute bottom-0.5 left-3 right-0.5 top-1.5 rounded-2xl border border-plum/15 bg-plum/[0.04]" />
                <div className="relative h-[178px] animate-pulse overflow-hidden rounded-2xl bg-cream-dark" />
              </div>
            ))}
          </div>
        ) : (
          <AnimatedRestaurantGrid
            restaurants={leadRestaurants}
            onSelectRestaurant={onSelectRestaurant}
            onResetFilters={resetAllFilters}
            onSearchAllCities={city ? () => setCity('') : undefined}
            gridClassName={
              isSearching
                ? 'grid min-h-[190px] grid-cols-1 gap-4 sm:grid-cols-2 md:gap-5 lg:grid-cols-3'
                : 'grid min-h-[190px] grid-cols-1 gap-4 md:grid-cols-3 md:gap-5'
            }
          />
        )}
      </section>

      {isSearching && cuisineRailSection}

      {/* Top Highlights Showcase Row — stays mounted so applying/clearing filters never shifts the page */}
      {highlights.topRated.length > 0 && (
        <section className="space-y-2.5 md:space-y-4">
          <div className="flex items-center gap-3">
            <h2 className="flex shrink-0 items-center gap-2 text-[16px] font-bold leading-tight tracking-tight text-plum sm:text-lg md:text-xl">
              <Star className="h-[17px] w-[17px] fill-gold text-plum sm:h-[18px] sm:w-[18px] md:h-5 md:w-5" />
              Top Highlights
            </h2>
            <span
              aria-hidden="true"
              className="mx-1 h-[3px] min-w-2 flex-1 rounded-full bg-plum/15 sm:mx-2 sm:min-w-4"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3 md:gap-5">
            {highlights.topRated.map((r) => (
              <LayeredRestaurantCard
                key={`hl-${r.id}`}
                restaurant={r}
                featured
                onSelect={() => onSelectRestaurant(r)}
              />
            ))}
          </div>
        </section>
      )}

      {/* Remaining Restaurants Grid (browse / cuisine modes) */}
      {hasLoadedOnce && remainingRestaurants.length > 0 && (
        <section className="flex flex-col gap-3.5 md:gap-4">
          <div className="flex items-center gap-3">
            <h2 className="shrink-0 text-[16px] font-bold leading-tight tracking-tight text-plum sm:text-lg md:text-xl">
              {cuisine ? `More ${cuisine}` : 'More Restaurants'}
            </h2>
            <span
              aria-hidden="true"
              className="relative mx-1 h-[3px] min-w-2 flex-1 overflow-hidden rounded-full bg-plum/15 sm:mx-2 sm:min-w-4"
            >
              {loading && (
                <span className="animate-timeline-shimmer absolute inset-y-0 left-0 w-1/2 rounded-full opacity-80" />
              )}
            </span>
          </div>

          <AnimatedRestaurantGrid
            restaurants={remainingRestaurants}
            onSelectRestaurant={onSelectRestaurant}
            onResetFilters={resetAllFilters}
            gridClassName="grid grid-cols-1 gap-4 sm:grid-cols-2 md:gap-5 lg:grid-cols-3"
            showEmptyState={false}
          />
        </section>
      )}

      {/* Explore More — other city restaurants not in Top Highlights, selected cuisine, or active results */}
      {hasLoadedOnce && exploreMoreRestaurants.length > 0 && (
        <section className="flex flex-col gap-3.5 md:gap-4">
          <div className="flex items-center gap-3">
            <h2 className="shrink-0 text-[16px] font-bold leading-tight tracking-tight text-plum sm:text-lg md:text-xl">
              Explore More
            </h2>
            <span
              aria-hidden="true"
              className="mx-1 h-[3px] min-w-2 flex-1 rounded-full bg-plum/15 sm:mx-2 sm:min-w-4"
            />
          </div>

          <AnimatedRestaurantGrid
            restaurants={exploreMoreRestaurants}
            onSelectRestaurant={onSelectRestaurant}
            onResetFilters={resetAllFilters}
            gridClassName="grid grid-cols-1 gap-4 sm:grid-cols-2 md:gap-5 lg:grid-cols-3"
            showEmptyState={false}
          />
        </section>
      )}
    </div>
  );
}
