import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  MapPin,
  RefreshCw,
} from 'lucide-react';
import type { OrderPreview } from '../types';
import { getDishImage, resolveImageUrl } from '../dishImages';
import { formatINR, VegIndicator } from './Badges';
import { LazyPicture } from './LazyPicture';

interface OrderPreviewPanelProps {
  preview: OrderPreview;
  placing: boolean;
  refreshing: boolean;
  compact?: boolean;
  onBack: () => void;
  onRefreshPreview: () => Promise<void>;
  onConfirmPlace: (confirmationId: string, highValueConfirmed: boolean) => Promise<void>;
}

/**
 * Reusable inline checkout step rendered directly inside `CartDrawer` and `LiveCartCard`,
 * keeping the two-step `preview_order` -> `place_order` confirmation flow visible without a center modal.
 */
export function OrderPreviewPanel({
  preview,
  placing,
  refreshing,
  compact = false,
  onBack,
  onRefreshPreview,
  onConfirmPlace,
}: OrderPreviewPanelProps) {
  const [highValueChecked, setHighValueChecked] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);

  useEffect(() => {
    setHighValueChecked(false);
  }, [preview.confirmation_id]);

  useEffect(() => {
    function updateRemaining() {
      const diffMs = new Date(preview.expires_at).getTime() - Date.now();
      setSecondsLeft(Math.max(0, Math.floor(diffMs / 1000)));
    }
    updateRemaining();
    const id = window.setInterval(updateRemaining, 1000);
    return () => window.clearInterval(id);
  }, [preview]);

  const expired = secondsLeft <= 0;
  const mins = Math.floor(secondsLeft / 60);
  const secs = String(secondsLeft % 60).padStart(2, '0');
  const canPlace =
    !expired &&
    !placing &&
    (!preview.requires_high_value_reconfirm || highValueChecked);

  const padX = compact ? 'px-5' : 'px-4 md:px-6';
  const padY = compact ? 'py-4' : 'py-3 md:py-5';

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Scrollable summary */}
      <div
        className={`flex-1 overflow-y-auto ${compact ? 'space-y-3.5' : 'space-y-2.5 md:space-y-3.5'} ${padX} ${padY}`}
      >
        {/* Back + expiry bar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            disabled={placing}
            onClick={onBack}
            className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-1.5 py-0.5 text-xs font-semibold text-royal hover:bg-lavender/15 disabled:opacity-50 md:min-h-0 md:px-2 md:py-1"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to cart
          </button>

          <span
            className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold leading-none tabular-nums ${
              expired
                ? 'bg-rose-100 text-rose-900'
                : secondsLeft <= 30
                  ? 'bg-gold/35 text-plum'
                  : 'bg-emerald-100 text-emerald-900'
            }`}
          >
            {expired ? 'Preview expired' : `Expires ${mins}:${secs}`}
          </span>
        </div>

        {/* Single-use confirmation ID badge */}
        <div
          title={preview.confirmation_id}
          className="flex items-center justify-between gap-2 rounded-xl border border-lavender/40 bg-lavender/10 px-3 py-2 text-xs"
        >
          <span className="font-semibold text-royal">Confirmation ID</span>
          <span className="truncate font-mono text-plum/80">
            {compact ? `${preview.confirmation_id.slice(0, 13)}…` : preview.confirmation_id}
          </span>
        </div>

        {/* Warnings */}
        {preview.warnings.length > 0 && (
          <div className="space-y-1.5 rounded-xl border border-gold/70 bg-gold/18 px-3.5 py-2.5 text-xs font-medium text-plum">
            {preview.warnings.map((w, i) => (
              <div key={i} className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}

        {/* Delivery address & ETA */}
        <div className="space-y-2 rounded-xl border border-plum/10 bg-cream/55 px-3.5 py-2.5 text-xs text-plum/85">
          <div className="flex items-start gap-2">
            <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-royal" />
            <span className="leading-snug">{preview.delivery_address}</span>
          </div>
          <div className="flex items-center gap-2 tabular-nums">
            <Clock className="h-3.5 w-3.5 shrink-0 text-royal" />
            <span>ETA: {preview.eta_minutes} min</span>
          </div>
        </div>

        {/* Locked items with dish thumbnails */}
        <ul className="divide-y divide-plum/10 rounded-xl border border-plum/10 bg-surface px-3">
          {preview.items.map((item) => {
            const thumb =
              resolveImageUrl(item.image_key) ?? getDishImage(item.dish_id, item.dish_name);
            return (
              <li
                key={item.dish_id}
                className="flex items-center justify-between gap-2.5 py-2.5 text-xs sm:text-sm"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-lg border border-plum/12 bg-cream-dark">
                    {thumb ? (
                      <LazyPicture
                        basePath={thumb}
                        alt={item.dish_name}
                        width={160}
                        height={160}
                        eager
                        className="h-full w-full object-cover"
                      />
                    ) : null}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <VegIndicator type={item.veg_type} />
                      <span className="truncate font-semibold text-plum">{item.dish_name}</span>
                    </div>
                    <span className="mt-0.5 block text-[11px] tabular-nums text-plum/60">
                      Qty {item.quantity} × {formatINR(item.unit_price_inr)}
                    </span>
                  </div>
                </div>
                <span className="shrink-0 font-bold tabular-nums text-plum">
                  {formatINR(item.line_total_inr)}
                </span>
              </li>
            );
          })}
        </ul>

        {/* Mandatory high-value > ₹2,000 re-confirmation */}
        {preview.requires_high_value_reconfirm && (
          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-gold/80 bg-gold/18 px-3.5 py-3 text-xs font-semibold leading-snug text-plum ring-1 ring-gold/30">
            <input
              type="checkbox"
              checked={highValueChecked}
              onChange={(e) => setHighValueChecked(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-plum/40 accent-royal"
            />
            <span>
              Total is {formatINR(preview.total_inr)} (above ₹2,000). I confirm placing this
              high-value order.
            </span>
          </label>
        )}
      </div>

      {/* Sticky totals + primary action */}
      <div
        className={`border-t border-plum/12 bg-cream/60 ${padX} ${
          compact
            ? 'pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))] md:py-4'
            : 'pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:py-5'
        }`}
      >
        <div className={compact ? 'space-y-1.5 text-sm tabular-nums text-plum/80' : 'space-y-1 text-xs tabular-nums text-plum/80 md:space-y-1.5 md:text-sm'}>
          <div className="flex justify-between">
            <span>Subtotal</span>
            <span className="font-medium text-plum">{formatINR(preview.subtotal_inr)}</span>
          </div>
          <div className="flex justify-between">
            <span>Delivery fee</span>
            <span className="font-medium text-plum">
              {preview.delivery_fee_inr === 0 ? 'Free' : formatINR(preview.delivery_fee_inr)}
            </span>
          </div>
          {preview.tax_inr > 0 && (
            <div className="flex justify-between">
              <span>Tax</span>
              <span className="font-medium text-plum">{formatINR(preview.tax_inr)}</span>
            </div>
          )}
          <div
            className={`flex items-center justify-between border-t border-plum/15 font-bold text-plum ${
              compact ? 'pt-2 text-base' : 'pt-1.5 text-sm md:pt-2 md:text-base'
            }`}
          >
            <span>Total payable</span>
            <span>{formatINR(preview.total_inr)}</span>
          </div>
        </div>

        <div className={compact ? 'mt-3.5' : 'mt-2.5 md:mt-3.5'}>
          {expired ? (
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void onRefreshPreview()}
              className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-royal px-4 py-2 text-sm font-semibold text-cream shadow-sm transition hover:bg-plum disabled:opacity-60 md:min-h-0 md:py-2.5"
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? 'Refreshing preview...' : 'Refresh preview'}
            </button>
          ) : (
            <button
              type="button"
              disabled={!canPlace}
              onClick={() => void onConfirmPlace(preview.confirmation_id, highValueChecked)}
              className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-royal px-4 py-2 text-sm font-semibold text-cream shadow-md shadow-royal/20 transition hover:bg-plum disabled:cursor-not-allowed disabled:opacity-50 md:min-h-0 md:py-2.5"
            >
              <CheckCircle2 className="h-4 w-4" />
              {placing ? 'Placing order...' : `Place Order (${formatINR(preview.total_inr)})`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
