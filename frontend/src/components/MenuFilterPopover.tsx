import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Flame, Funnel, FunnelX, X } from 'lucide-react';

export interface MenuFilterValues {
  safeOnly: boolean;
  vegOnly: boolean;
  jainOnly: boolean;
  maxPrice: string;
  maxSpice: string;
}

interface MenuFilterPopoverProps {
  values: MenuFilterValues;
  restaurantName: string;
  activeCount: number;
  resultCount: number;
  loading: boolean;
  onChange: <K extends keyof MenuFilterValues>(key: K, value: MenuFilterValues[K]) => void;
  onResetAll: () => void;
  variant?: 'surface' | 'plum';
  placement?: 'left' | 'bottom';
}

const EXIT_MS = 140;

const PRICE_PRESETS = [
  { value: '', label: 'Any' },
  { value: '150', label: '≤ ₹150' },
  { value: '250', label: '≤ ₹250' },
  { value: '350', label: '≤ ₹350' },
  { value: '500', label: '≤ ₹500' },
];

const SPICE_OPTIONS = [
  { value: '', label: 'Any' },
  { value: '0', label: '0' },
  { value: '1', label: '≤ 1' },
  { value: '2', label: '≤ 2' },
  { value: '3', label: '≤ 3' },
  { value: '4', label: '≤ 4' },
];

function MenuFilterBody({
  values,
  onChange,
}: {
  values: MenuFilterValues;
  onChange: MenuFilterPopoverProps['onChange'];
}) {
  return (
    <div className="space-y-3">
      {/* Diet & safety toggles */}
      <div className="space-y-1.5">
        <span className="block text-[10px] font-bold uppercase tracking-wide text-plum/55">
          Diet &amp; safety
        </span>
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() => onChange('safeOnly', !values.safeOnly)}
            aria-pressed={values.safeOnly}
            className={`inline-flex min-h-[36px] items-center justify-center gap-1 rounded-xl border px-2 text-xs font-semibold leading-none transition-colors duration-150 md:min-h-[30px] md:text-[11px] ${
              values.safeOnly
                ? 'border-royal bg-royal text-cream shadow-xs'
                : 'border-plum/15 bg-cream/45 text-plum/85 hover:border-lavender hover:bg-lavender/10'
            }`}
          >
            {values.safeOnly && <Check className="h-3 w-3 shrink-0" />}
            <span>Safe</span>
          </button>

          <button
            type="button"
            onClick={() => onChange('vegOnly', !values.vegOnly)}
            aria-pressed={values.vegOnly}
            className={`inline-flex min-h-[36px] items-center justify-center gap-1 rounded-xl border px-2 text-xs font-semibold leading-none transition-colors duration-150 md:min-h-[30px] md:text-[11px] ${
              values.vegOnly
                ? 'border-emerald-700 bg-emerald-700 text-cream shadow-xs'
                : 'border-plum/15 bg-cream/45 text-plum/85 hover:border-emerald-600/50'
            }`}
          >
            {values.vegOnly && <Check className="h-3 w-3 shrink-0" />}
            <span>Veg</span>
          </button>

          <button
            type="button"
            onClick={() => onChange('jainOnly', !values.jainOnly)}
            aria-pressed={values.jainOnly}
            className={`inline-flex min-h-[36px] items-center justify-center gap-1 rounded-xl border px-2 text-xs font-semibold leading-none transition-colors duration-150 md:min-h-[30px] md:text-[11px] ${
              values.jainOnly
                ? 'border-gold bg-gold text-plum shadow-xs'
                : 'border-plum/15 bg-cream/45 text-plum/85 hover:border-gold/70'
            }`}
          >
            {values.jainOnly && <Check className="h-3 w-3 shrink-0" />}
            <span>Jain</span>
          </button>
        </div>
      </div>

      {/* Max price chips + optional custom input */}
      <div className="space-y-1.5">
        <span className="block text-[10px] font-bold uppercase tracking-wide text-plum/55">
          Max price
        </span>
        <div className="grid grid-cols-5 gap-1">
          {PRICE_PRESETS.map((opt) => {
            const active = values.maxPrice === opt.value;
            return (
              <button
                key={opt.value || 'any'}
                type="button"
                onClick={() => onChange('maxPrice', opt.value)}
                aria-pressed={active}
                className={`inline-flex min-h-[34px] items-center justify-center whitespace-nowrap rounded-xl border px-1 text-[11px] font-semibold leading-none tabular-nums transition-colors duration-150 md:min-h-[28px] md:text-[10.5px] ${
                  active
                    ? 'border-royal bg-royal text-cream shadow-xs'
                    : 'border-plum/15 bg-cream/45 text-plum/85 hover:border-lavender hover:bg-lavender/10 hover:text-royal'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
        <input
          type="number"
          min={1}
          inputMode="numeric"
          value={values.maxPrice}
          onChange={(e) => onChange('maxPrice', e.target.value)}
          placeholder="Custom max price (₹)"
          aria-label="Custom maximum dish price"
          className="tg-input min-h-[38px] w-full px-3 text-xs tabular-nums md:min-h-[32px]"
        />
      </div>

      {/* Max spice level */}
      <div className="space-y-1.5">
        <span className="block text-[10px] font-bold uppercase tracking-wide text-plum/55">
          Max spice (0–5)
        </span>
        <div className="grid grid-cols-6 gap-1">
          {SPICE_OPTIONS.map((opt) => {
            const active = values.maxSpice === opt.value;
            return (
              <button
                key={opt.value || 'any'}
                type="button"
                onClick={() => onChange('maxSpice', opt.value)}
                aria-pressed={active}
                className={`inline-flex min-h-[34px] items-center justify-center gap-0.5 whitespace-nowrap rounded-xl border px-1 text-[11px] font-semibold leading-none tabular-nums transition-colors duration-150 md:min-h-[28px] ${
                  active
                    ? 'border-royal bg-royal text-cream shadow-xs'
                    : 'border-plum/15 bg-cream/45 text-plum/85 hover:border-lavender hover:bg-lavender/10 hover:text-royal'
                }`}
              >
                {opt.value && opt.value !== '0' && (
                  <Flame
                    className={`h-2.5 w-2.5 shrink-0 ${
                      active ? 'fill-gold text-gold' : 'fill-amber-600/80 text-amber-700'
                    }`}
                  />
                )}
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/**
 * Menu filter popover matching `FilterPopover`:
 * - Desktop: opens to the left of the trigger button with seamless right-pointing SVG caret, no Done footer.
 * - Mobile: portaled bottom sheet with drag handle, Clear, and Show N dishes.
 */
export function MenuFilterPopover({
  values,
  restaurantName,
  activeCount,
  resultCount,
  loading,
  onChange,
  onResetAll,
  variant = 'surface',
  placement = 'left',
}: MenuFilterPopoverProps) {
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
            ? 'Close menu filters'
            : activeCount > 0
              ? `Open menu filters (${activeCount} active)`
              : 'Open menu filters'
        }
        className={`inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-xl border px-3 text-sm font-semibold transition-colors duration-150 active:scale-[0.98] sm:px-3.5 md:h-10 md:px-4 ${
          open
            ? 'border-gold bg-gold text-plum shadow-sm'
            : activeCount > 0
              ? 'border-royal bg-royal text-cream shadow-sm hover:bg-plum'
              : variant === 'plum'
                ? 'border-plum bg-plum text-cream shadow-sm hover:border-royal hover:bg-royal'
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

      {/* Desktop popover: opens downward under trigger (`bottom`) or to the left (`left`) */}
      {visible && (
        <div
          role="dialog"
          aria-label="Filter menu dishes"
          style={
            placement === 'left'
              ? { transformOrigin: 'calc(100% + 8px) 20px' }
              : undefined
          }
          className={`absolute z-40 hidden w-[336px] md:block ${
            placement === 'bottom'
              ? 'right-0 top-[50px]'
              : 'right-[calc(100%+12px)] top-0'
          } ${closing ? 'animate-popover-exit' : 'animate-popover-spring'}`}
        >
          {placement === 'bottom' ? (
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
          ) : (
            <svg
              aria-hidden="true"
              viewBox="0 0 10 24"
              className="pointer-events-none absolute -right-[8px] top-[8px] z-10 h-6 w-[10px]"
            >
              <rect x="2" y="0" width="1" height="24" fill="var(--color-cream)" />
              <path
                d="M2 0C2 4.5 4.8 7.2 7.4 9.8Q9.6 12 7.4 14.2C4.8 16.8 2 19.5 2 24L0 24L0 0Z"
                fill="var(--color-plum)"
              />
              <path
                d="M2.5 0C2.5 4.5 4.8 7.2 7.4 9.8Q9.6 12 7.4 14.2C4.8 16.8 2.5 19.5 2.5 24"
                fill="none"
                stroke="rgba(210, 180, 91, 0.36)"
                strokeWidth="1"
                strokeLinecap="butt"
                strokeLinejoin="round"
              />
            </svg>
          )}

          <div className="tg-popover-panel relative overflow-hidden rounded-2xl bg-surface text-plum">
            <div className="flex h-10 items-center justify-between gap-2 border-b border-gold/30 bg-plum px-3.5 text-cream">
              <div className="flex items-center gap-2">
                <Funnel className="h-3.5 w-3.5 text-gold" />
                <span className="text-sm font-bold leading-none">Menu Filters</span>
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
              <MenuFilterBody values={values} onChange={onChange} />
            </div>
          </div>
        </div>
      )}

      {/* Mobile bottom sheet */}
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
              aria-label="Filter menu dishes"
              className="animate-sheet-up relative z-10 flex max-h-[86dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-surface text-plum shadow-2xl"
            >
              <div aria-hidden="true" className="flex justify-center bg-plum pt-2.5">
                <span className="h-1 w-10 rounded-full bg-white/30" />
              </div>
              <div className="flex items-center justify-between border-b border-gold/30 bg-plum px-5 py-3.5 text-cream">
                <div className="flex items-center gap-2.5">
                  <Funnel className="h-4 w-4 text-gold" />
                  <div>
                    <h2 className="text-base font-bold leading-snug">Menu Filters</h2>
                    <p className="text-xs text-cream/75">{restaurantName}</p>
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

              <div className="overflow-y-auto px-4 py-3.5">
                <MenuFilterBody values={values} onChange={onChange} />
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
                  Show {loading ? '…' : resultCount} dish{resultCount === 1 ? '' : 'es'}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
