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
      className={`inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[4px] border-[1.5px] ${styles.border} bg-surface`}
    >
      <span className={`h-2.5 w-2.5 rounded-full ${styles.dot}`} />
    </span>
  );
}

export function SpiceMeter({ level }: { level: number }) {
  if (level <= 0) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-cream-dark/70 px-2.5 py-0.5 text-xs font-medium text-plum/75">
        No spice (0/5)
      </span>
    );
  }
  const clamped = Math.min(5, Math.max(0, level));
  return (
    <span
      className="inline-flex items-center gap-0.5 text-xs font-medium text-plum/80"
      title={`Spice level ${clamped} out of 5`}
    >
      {Array.from({ length: 5 }, (_, i) => (
        <Flame
          key={i}
          className={`h-3.5 w-3.5 ${
            i < clamped ? 'fill-amber-600 text-amber-700' : 'text-plum/20'
          }`}
        />
      ))}
      <span className="ml-1">{clamped}/5</span>
    </span>
  );
}

export function StatusPill({ status }: { status: OrderStatus }) {
  const color =
    status === 'DELIVERED'
      ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
      : status === 'CANCELLED'
        ? 'bg-rose-100 text-rose-900 border-rose-300'
        : status === 'OUT_FOR_DELIVERY'
          ? 'bg-gold/30 text-plum border-gold'
          : 'bg-lavender/20 text-royal border-lavender/50';

  return (
    <span
      className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold ${color}`}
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
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${style}`}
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
    <div className="flex flex-wrap gap-2.5">
      {ALLERGENS.map((item) => {
        const active = selected.includes(item.value);
        return (
          <button
            key={item.value}
            type="button"
            onClick={() => toggle(item.value)}
            aria-pressed={active}
            className={`min-h-[44px] rounded-full border px-3.5 py-1.5 text-sm font-medium transition md:min-h-0 ${
              active
                ? 'border-royal bg-royal text-cream shadow-sm'
                : 'border-plum/20 bg-surface text-plum/85 hover:border-lavender hover:bg-lavender/10'
            }`}
          >
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
