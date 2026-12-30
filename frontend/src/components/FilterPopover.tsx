import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Funnel, FunnelX, Star, X } from 'lucide-react';

export type SortOption = 'distance' | 'eta' | 'rating';

export interface RestaurantFilterValues {
  city: string;
  minRating: string;
  maxPriceBand: string;
  maxEta: string;
  openOnly: boolean;
  vegOnly: boolean;
}

interface FilterPopoverProps {
  values: RestaurantFilterValues;
  defaultCity: string;
  activeCount: number;
  resultCount: number;
  loading: boolean;
  onChange: <K extends keyof RestaurantFilterValues>(
    key: K,
    value: RestaurantFilterValues[K],
  ) => void;
  onResetAll: () => void;
  onOpenChange?: (open: boolean) => void;
}

const EXIT_MS = 140;

const RATING_OPTIONS = [
  { value: '', label: 'Any' },
  { value: '3.5', label: '3.5+' },
  { value: '4.0', label: '4.0+' },
  { value: '4.5', label: '4.5+' },
];

const PRICE_OPTIONS = [
  { value: '', label: 'Any' },
  { value: '1', label: '₹' },
  { value: '2', label: '≤ ₹₹' },
  { value: '3', label: '≤ ₹₹₹' },
];

const ETA_OPTIONS = [
  { value: '', label: 'Any' },
  { value: '30', label: '≤ 30m' },
  { value: '45', label: '≤ 45m' },
  { value: '60', label: '≤ 60m' },
];

function ChipButton({
  active,
  onClick,
  children,
  className = '',
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`inline-flex min-h-[34px] items-center justify-center gap-1 rounded-xl border px-2.5 py-1 text-xs font-semibold leading-none transition-colors duration-150 md:min-h-[28px] md:text-[11px] ${
        active
          ? 'border-royal bg-royal text-cream shadow-xs'
          : 'border-plum/15 bg-cream/45 text-plum/85 hover:border-lavender hover:bg-lavender/10 hover:text-royal'
      } ${className}`}
    >
      {children}
    </button>
  );
}

function FilterBody({
  values,
  onChange,
}: {
  values: RestaurantFilterValues;
  onChange: FilterPopoverProps['onChange'];
}) {
  return (
    <div className="space-y-3">
      {/* Quick toggles */}
      <div className="space-y-1.5">
        <span className="block text-[10px] font-bold uppercase tracking-wide text-plum/55">
          Availability &amp; diet
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => onChange('openOnly', !values.openOnly)}
            aria-pressed={values.openOnly}
            className={`inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition-colors duration-150 md:min-h-[30px] md:text-[11px] ${
              values.openOnly
                ? 'border-royal bg-royal text-cream shadow-xs'
                : 'border-plum/15 bg-cream/45 text-plum/85 hover:border-lavender'
            }`}
          >
            {values.openOnly && <Check className="h-3.5 w-3.5 shrink-0" />}
            <span>Open now</span>
          </button>

          <button
            type="button"
            onClick={() => onChange('vegOnly', !values.vegOnly)}
            aria-pressed={values.vegOnly}
            className={`inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition-colors duration-150 md:min-h-[30px] md:text-[11px] ${
              values.vegOnly
                ? 'border-emerald-700 bg-emerald-700 text-cream shadow-xs'
                : 'border-plum/15 bg-cream/45 text-plum/85 hover:border-emerald-600/50'
            }`}
          >
            {values.vegOnly && <Check className="h-3.5 w-3.5 shrink-0" />}
            <span>Pure veg dishes</span>
          </button>
        </div>
      </div>

      {/* Rating */}
      <div className="space-y-1.5">
        <span className="block text-[10px] font-bold uppercase tracking-wide text-plum/55">
          Minimum rating
        </span>
        <div className="grid grid-cols-4 gap-1.5">
          {RATING_OPTIONS.map((opt) => (
            <ChipButton
              key={opt.value || 'any'}
              active={values.minRating === opt.value}
              onClick={() => onChange('minRating', opt.value)}
            >
              {opt.value ? (
                <>
                  <span className="tabular-nums">{opt.label}</span>
                  <Star
                    className={`h-3 w-3 ${
                      values.minRating === opt.value
                        ? 'fill-gold text-gold'
                        : 'fill-gold/80 text-plum/70'
                    }`}
                  />
                </>
              ) : (
                opt.label
              )}
            </ChipButton>
          ))}
        </div>
      </div>

      {/* Price & ETA */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <span className="block text-[10px] font-bold uppercase tracking-wide text-plum/55">
            Price range
          </span>
          <div className="grid grid-cols-2 gap-1.5">
            {PRICE_OPTIONS.map((opt) => (
              <ChipButton
                key={opt.value || 'any'}
                active={values.maxPriceBand === opt.value}
                onClick={() => onChange('maxPriceBand', opt.value)}
              >
                {opt.label}
              </ChipButton>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="block text-[10px] font-bold uppercase tracking-wide text-plum/55">
            Delivery time
          </span>
          <div className="grid grid-cols-2 gap-1.5">
            {ETA_OPTIONS.map((opt) => (
              <ChipButton
                key={opt.value || 'any'}
                active={values.maxEta === opt.value}
                onClick={() => onChange('maxEta', opt.value)}
                className="tabular-nums"
              >
                {opt.label}
              </ChipButton>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Anchored filter popover (desktop, with seamless anti-aliased SVG caret matching
 * LogoutPopover / LocationPopover / ChatHistoryPopover) + bottom sheet (mobile).
 * Uses lucide `Funnel` when closed and `FunnelX` when open / clearing.
 */
export function FilterPopover({
  values,
  defaultCity,
  activeCount,
  resultCount,
  loading,
  onChange,
  onResetAll,
  onOpenChange,
}: FilterPopoverProps) {
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number | null>(null);

  const visible = open || closing;

  function requestClose() {
    if (!open || closing) return;
    setClosing(true);
    setOpen(false);
    onOpenChange?.(false);
    if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => {
      setClosing(false);
    }, EXIT_MS);
  }

  function toggle() {
    if (open) {
      requestClose();
    } else {
      if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
      setClosing(false);
      setOpen(true);
      onOpenChange?.(true);
    }
  }

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (ref.current?.contains(target)) return;
      if (sheetRef.current?.contains(target)) return;
      requestClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') requestClose();
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  });

  const TriggerIcon = open ? FunnelX : Funnel;

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={
          open
            ? 'Close filters'
            : activeCount > 0
              ? `Open filters (${activeCount} active)`
              : 'Open filters'
        }
        className={`inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-xl border px-3 text-sm font-semibold transition-colors duration-150 active:scale-[0.98] sm:px-3.5 md:h-10 md:px-4 ${
          open
            ? 'border-gold bg-gold text-plum shadow-sm'
            : activeCount > 0
              ? 'border-royal bg-royal text-cream shadow-sm hover:bg-plum'
              : 'border-plum/15 bg-surface text-plum shadow-[var(--shadow-card)] hover:border-lavender hover:bg-lavender/10 hover:text-royal'
        }`}
      >
        <TriggerIcon className="h-4 w-4 shrink-0" />
        <span className="hidden sm:inline">Filters</span>
        {activeCount > 0 && (
          <span
            className={`inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] font-bold leading-none tabular-nums ${
              open ? 'bg-plum text-gold' : 'bg-gold text-plum'
            }`}
          >
            {activeCount}
          </span>
        )}
      </button>

      {/* Desktop popover opening downward beneath trigger so adjacent Sort stays visible */}
      {visible && (
        <div
          role="dialog"
          aria-label="Filter restaurants"
          className={`absolute right-0 top-[50px] z-40 hidden w-[336px] md:block ${
            closing ? 'animate-popover-exit' : 'animate-popover-spring'
          }`}
        >
          {/* Seamless anti-aliased SVG caret centered over the Filter button */}
          <svg
            aria-hidden="true"
            viewBox="0 0 24 10"
            className="pointer-events-none absolute -top-[8px] right-8 z-10 h-[10px] w-6"
          >
            <rect x="0" y="7" width="24" height="1" fill="var(--color-cream)" />
            <path
              d="M0 8C4.5 8 7.2 5.2 9.8 2.6Q12 0.4 14.2 2.6C16.8 5.2 19.5 8 24 8L24 10L0 10Z"
              fill="var(--color-plum)"
            />
            <path
              d="M0 7.5C4.5 7.5 7.2 5.2 9.8 2.6Q12 0.4 14.2 2.6C16.8 5.2 19.5 7.5 24 7.5"
              fill="none"
              stroke="rgba(210, 180, 91, 0.36)"
              strokeWidth="1"
              strokeLinecap="butt"
              strokeLinejoin="round"
            />
          </svg>

          <div className="tg-popover-panel relative overflow-hidden rounded-2xl bg-surface text-plum">
            <div className="flex h-10 items-center justify-between gap-2 border-b border-gold/30 bg-plum px-3.5 text-cream">
              <div className="flex items-center gap-2">
                <Funnel className="h-3.5 w-3.5 text-gold" />
                <span className="text-sm font-bold leading-none">Filters</span>
                {activeCount > 0 && (
                  <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-gold/25 px-1.5 text-[10px] font-bold leading-none tabular-nums text-gold">
                    {activeCount}
                  </span>
                )}
              </div>

              {activeCount > 0 && (
                <button
                  type="button"
                  onClick={onResetAll}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-gold transition-colors hover:bg-white/10 hover:text-cream"
                >
                  <FunnelX className="h-3 w-3" />
                  Clear all
                </button>
              )}
            </div>

            <div className="max-h-[62vh] overflow-y-auto p-3">
              <FilterBody values={values} onChange={onChange} />
            </div>
          </div>
        </div>
      )}

      {/* Mobile bottom sheet (portaled to body so hero stacking context never traps it below header) */}
      {open &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-end justify-center md:hidden">
            <div
              className="animate-backdrop-in absolute inset-0 bg-plum/55 backdrop-blur-[1px]"
              onClick={requestClose}
              aria-hidden="true"
            />
            <div
              ref={sheetRef}
              role="dialog"
              aria-modal="true"
              aria-label="Filter restaurants"
              className="animate-sheet-up relative z-10 flex max-h-[86dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-surface text-plum shadow-2xl"
            >
              <div aria-hidden="true" className="flex justify-center bg-plum pt-2.5">
                <span className="h-1 w-10 rounded-full bg-white/30" />
              </div>
              <div className="flex items-center justify-between border-b border-gold/30 bg-plum px-5 py-3.5 text-cream">
                <div className="flex items-center gap-2.5">
                  <Funnel className="h-4 w-4 text-gold" />
                  <div>
                    <h2 className="text-base font-bold leading-snug">Filters</h2>
                    <p className="text-xs text-cream/75">
                      Showing spots in {values.city || defaultCity}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={requestClose}
                  aria-label="Close filters"
                  className="flex h-10 w-10 items-center justify-center rounded-xl text-cream/80 transition-colors hover:bg-white/10 hover:text-cream"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="overflow-y-auto px-4 py-3">
                <FilterBody values={values} onChange={onChange} />
              </div>

              <div className="flex items-center gap-3 border-t border-plum/10 bg-cream/60 px-5 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3.5">
                <button
                  type="button"
                  disabled={activeCount === 0}
                  onClick={onResetAll}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-plum/18 bg-surface px-4 text-sm font-semibold text-plum transition-colors hover:bg-cream-dark/50 disabled:opacity-45"
                >
                  <FunnelX className="h-4 w-4" />
                  Clear
                </button>
                <button
                  type="button"
                  onClick={requestClose}
                  className="min-h-[44px] flex-1 rounded-xl bg-royal px-4 text-sm font-semibold text-cream shadow-sm transition-colors hover:bg-plum"
                >
                  Show {loading ? '…' : resultCount} spot{resultCount === 1 ? '' : 's'}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
