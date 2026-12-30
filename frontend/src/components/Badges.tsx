import { Flame } from 'lucide-react';
import { ALLERGENS, type Diet, type OrderStatus, type VegType } from '../types';

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

export function formatINR(amount: number): string {
  return inrFormatter.format(amount);
}

export function priceBandLabel(band: number): string {
  return '₹'.repeat(Math.max(1, Math.min(4, band)));
}

export function formatPriceRange(restaurant: {
  price_band: number;
  min_price_inr?: number | null;
  max_price_inr?: number | null;
  avg_price_inr?: number | null;
}): string {
  const { min_price_inr: min, max_price_inr: max, avg_price_inr: avg } = restaurant;
  if (min != null && max != null) {
    return min === max
      ? formatINR(min)
      : `${formatINR(min)}–${max.toLocaleString('en-IN')}`;
  }
  if (avg != null) {
    return `~${formatINR(avg)}`;
  }
  return priceBandLabel(restaurant.price_band);
}

export function formatAllergen(code: string): string {
  return code.replace(/_/g, ' ');
}

export function formatStatus(status: OrderStatus): string {
  return status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function formatBlockReason(reason: string, vegType?: VegType): string {
  if (reason === 'UNAVAILABLE') return 'Unavailable';
  if (reason === 'RESTAURANT_CLOSED') return 'Restaurant closed';
  if (reason.startsWith('DIET_VIOLATION:')) {
    const diet = reason.slice('DIET_VIOLATION:'.length);
    if (vegType === 'nonveg') return 'Non-veg dish';
    if (vegType === 'egg') return 'Contains egg';
    if (diet === 'jain') return 'Not Jain-friendly';
    return `Not for ${diet} diet`;
  }
  if (reason.startsWith('ALLERGEN_VIOLATION:')) {
    const list = reason
      .slice('ALLERGEN_VIOLATION:'.length)
      .split(',')
      .map(formatAllergen)
      .join(', ');
    return `Contains ${list}`;
  }
  return reason;
}

export function CornerBracket({
  tone = 'default',
}: {
  tone?: 'default' | 'featured' | 'blocked';
}) {
  const color =
    tone === 'featured'
      ? 'text-gold group-hover:text-gold'
      : tone === 'blocked'
        ? 'text-rose-400/75 group-hover:text-rose-400'
        : 'text-gold/85 group-hover:text-gold';

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 28 28"
      fill="none"
      className={`pointer-events-none absolute -top-[5px] left-[1px] z-0 h-7 w-7 transition-[transform,color] duration-300 ease-out group-hover:-translate-x-[1.5px] group-hover:-translate-y-[1.5px] motion-reduce:transition-none ${color}`}
    >
      <path
        d="M 2 26 L 2 21 A 19 19 0 0 1 21 2 L 26 2"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function VegIndicator({ type }: { type: VegType }) {
  const styles =
    type === 'veg'
      ? { border: 'border-emerald-700', dot: 'bg-emerald-700', label: 'Vegetarian' }
      : type === 'egg'
        ? { border: 'border-amber-600', dot: 'bg-amber-600', label: 'Contains egg' }
        : { border: 'border-rose-700', dot: 'bg-rose-700', label: 'Non-vegetarian' };

  return (
    <span
      title={styles.label}
      aria-label={styles.label}
      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border-[1.5px] ${styles.border} bg-surface`}
    >
      <span className={`h-2 w-2 rounded-full ${styles.dot}`} />
    </span>
  );
}

export function SpiceMeter({ level, onDark = false }: { level: number; onDark?: boolean }) {
  if (level <= 0) {
    return (
      <span
        className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium tabular-nums ${
          onDark
            ? 'border border-white/15 bg-white/12 text-cream/90'
            : 'bg-cream-dark/70 text-plum/75'
        }`}
      >
        No spice (0/5)
      </span>
    );
  }
  const clamped = Math.min(5, Math.max(0, level));
  return (
    <span
      className={`inline-flex items-center gap-0.5 whitespace-nowrap text-xs font-medium tabular-nums ${
        onDark ? 'text-cream/90' : 'text-plum/80'
      }`}
      title={`Spice level ${clamped} out of 5`}
    >
      {Array.from({ length: 5 }, (_, i) => (
        <Flame
          key={i}
          className={`h-3 w-3 ${
            i < clamped
              ? onDark
                ? 'fill-gold text-gold'
                : 'fill-amber-600 text-amber-700'
              : onDark
                ? 'text-cream/28'
                : 'text-plum/20'
          }`}
        />
      ))}
      <span className="ml-1">{clamped}/5</span>
    </span>
  );
}

export function StatusPill({
  status,
  onDark = false,
}: {
  status: OrderStatus;
  onDark?: boolean;
}) {
  const color = onDark
    ? status === 'DELIVERED'
      ? 'bg-emerald-400/20 text-emerald-100 border-emerald-300/40'
      : status === 'CANCELLED'
        ? 'bg-rose-400/20 text-rose-100 border-rose-300/40'
        : status === 'OUT_FOR_DELIVERY'
          ? 'bg-gold/25 text-gold border-gold/50'
          : 'bg-white/15 text-cream border-white/25'
    : status === 'DELIVERED'
      ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
      : status === 'CANCELLED'
        ? 'bg-rose-100 text-rose-900 border-rose-300'
        : status === 'OUT_FOR_DELIVERY'
          ? 'bg-gold/30 text-plum border-gold'
          : 'bg-lavender/20 text-royal border-lavender/50';

  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-semibold leading-none tracking-[0.01em] ${color}`}
    >
      {formatStatus(status)}
    </span>
  );
}

export function DietBadge({ diet }: { diet: Diet }) {
  const { label, style } =
    diet === 'jain'
      ? { label: 'Jain', style: 'border-gold bg-gold text-plum' }
      : diet === 'veg'
        ? { label: 'Veg', style: 'border-emerald-500 bg-emerald-100 text-emerald-900' }
        : diet === 'eggetarian'
          ? { label: 'Eggetarian', style: 'border-amber-500 bg-amber-100 text-amber-900' }
          : { label: 'Non-Veg', style: 'border-rose-500 bg-rose-100 text-rose-900' };
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-none ${style}`}
    >
      {label}
    </span>
  );
}

export function AllergenToggleGroup({
  selected,
  onChange,
}: {
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  function toggle(value: string) {
    if (selected.includes(value)) {
      onChange(selected.filter((a) => a !== value));
    } else {
      onChange([...selected, value]);
    }
  }

  return (
    <div role="group" className="flex flex-wrap gap-2">
      {ALLERGENS.map((item) => {
        const active = selected.includes(item.value);
        return (
          <button
            key={item.value}
            type="button"
            onClick={() => toggle(item.value)}
            aria-pressed={active}
            className={`min-h-[42px] rounded-full border px-3 py-1.5 text-[13px] font-medium leading-none transition-colors duration-150 md:min-h-[34px] ${
              active
                ? 'border-royal bg-royal text-cream shadow-sm'
                : 'border-plum/18 bg-surface text-plum/85 hover:border-lavender hover:bg-lavender/10'
            }`}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
