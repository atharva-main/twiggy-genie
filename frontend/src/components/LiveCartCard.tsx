import { useEffect } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Trash2,
} from 'lucide-react';
import { ORDER_STEPS, type CartView, type Order, type OrderPreview } from '../types';
import { getDishImage, resolveImageUrl } from '../dishImages';
import { formatINR, formatStatus, StatusPill, VegIndicator } from './Badges';
import { LazyPicture } from './LazyPicture';
import { OrderPreviewPanel } from './OrderPreviewPanel';

const TERMINAL = new Set(['DELIVERED', 'CANCELLED']);

interface LiveCartCardProps {
  cart: CartView | null;
  preview: OrderPreview | null;
  busy: boolean;
  previewing: boolean;
  placing: boolean;
  highlightPulse: boolean;
  activeOrder: Order | null;
  liveConnected: boolean;
  onUpdateItem: (dishId: string, quantity: number) => Promise<void>;
  onRemoveItem: (dishId: string) => Promise<void>;
  onClearCart: () => Promise<void>;
  onPreviewOrder: () => Promise<void>;
  onBackFromPreview: () => void;
  onConfirmPlace: (confirmationId: string, highValueConfirmed: boolean) => Promise<void>;
  onOpenRestaurant: (restaurantId: string) => void;
  onOpenOrder: (orderId: string) => void;
  onRefreshOrders: () => Promise<void>;
}

export function LiveCartCard({
  cart,
  preview,
  busy,
  previewing,
  placing,
  highlightPulse,
  activeOrder,
  liveConnected,
  onUpdateItem,
  onRemoveItem,
  onClearCart,
  onPreviewOrder,
  onBackFromPreview,
  onConfirmPlace,
  onOpenRestaurant,
  onOpenOrder,
  onRefreshOrders,
}: LiveCartCardProps) {
  const hasItems = Boolean(cart && cart.items.length > 0);
  const closed = Boolean(cart?.restaurant && !cart.restaurant.is_open);
  const count = cart ? cart.items.reduce((sum, i) => sum + i.quantity, 0) : 0;
  const headerCover = resolveImageUrl(cart?.restaurant?.image_key);

  useEffect(() => {
    if (!activeOrder || TERMINAL.has(activeOrder.status) || liveConnected) return;
    const id = window.setInterval(() => {
      void onRefreshOrders();
    }, 8000);
    return () => window.clearInterval(id);
  }, [activeOrder, liveConnected, onRefreshOrders]);

  const stepIdx = activeOrder ? ORDER_STEPS.indexOf(activeOrder.status) : -1;

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <section
        aria-label="Live cart"
        className={`flex min-h-[380px] flex-1 flex-col overflow-hidden rounded-2xl border bg-surface shadow-[var(--shadow-card)] transition ${
          highlightPulse ? 'border-gold ring-2 ring-gold/60' : 'border-plum/12'
        }`}
      >
        <div className="relative flex min-h-[68px] items-center justify-between overflow-hidden border-b border-gold/30 bg-plum px-5 py-3.5 text-cream">
          {headerCover && (
            <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-36">
              <LazyPicture
                basePath={headerCover}
                alt=""
                width={320}
                height={180}
                eager
                className="h-full w-full object-cover opacity-55"
              />
              <div className="absolute inset-0 bg-gradient-to-r from-plum via-plum/80 to-plum/25" />
            </div>
          )}

          <div className="relative z-10 flex min-w-0 items-center gap-2.5">
            {preview ? (
              <ShieldCheck className="h-5 w-5 shrink-0 text-gold" />
            ) : (
              <ShoppingBag className="h-5 w-5 shrink-0 text-gold" />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold leading-none">
                  {preview ? 'Review & Confirm' : 'Live Cart'}
                </h2>
                {!preview && (
                  <span
                    className={`h-2 w-2 rounded-full ${
                      highlightPulse ? 'animate-ping bg-gold' : 'bg-emerald-400'
                    }`}
                  />
                )}
              </div>
              {preview ? (
                <p className="mt-1 truncate text-xs text-gold">{preview.restaurant_name}</p>
              ) : (
                cart?.restaurant && (
                  <button
                    type="button"
                    onClick={() => onOpenRestaurant(cart.restaurant!.id)}
                    className="mt-1 block max-w-full truncate text-xs text-gold hover:underline"
                  >
                    {cart.restaurant.name}
                  </button>
                )
              )}
            </div>
          </div>

          {!preview && count > 0 && (
            <span className="relative z-10 inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-gold px-1.5 text-xs font-bold leading-none tabular-nums text-plum shadow-sm">
              {count}
            </span>
          )}
        </div>

        {preview ? (
          <OrderPreviewPanel
            preview={preview}
            placing={placing}
            refreshing={previewing}
            compact
            onBack={onBackFromPreview}
            onRefreshPreview={onPreviewOrder}
            onConfirmPlace={onConfirmPlace}
          />
        ) : (
          <>
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {!hasItems || !cart ? (
            <div className="flex h-full flex-col items-center justify-center py-10 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-lavender/12 ring-1 ring-lavender/25">
                <ShoppingBag className="h-7 w-7 text-royal/70" />
              </div>
              <p className="mt-3.5 text-base font-bold text-plum">Your cart is empty</p>
              <p className="mt-1 max-w-[220px] text-sm text-plum/60">
                Items added by Genie appear here in real time.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {closed && (
                <div className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-sm font-medium text-rose-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>Restaurant is currently closed.</span>
                </div>
              )}

              {cart.requires_high_value_reconfirm && (
                <div className="flex items-start gap-2 rounded-xl border border-gold/75 bg-gold/18 px-3.5 py-2.5 text-xs font-medium leading-snug text-plum sm:text-sm">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>Above ₹2,000 — re-confirmation required.</span>
                </div>
              )}

              <ul className="divide-y divide-plum/10">
                {cart.items.map((item) => {
                  const thumb =
                    resolveImageUrl(item.image_key) ?? getDishImage(item.dish_id, item.dish_name);
                  return (
                    <li key={item.dish_id} className="flex gap-3 py-3 first:pt-0">
                      <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-plum/14 bg-cream-dark shadow-xs">
                        {thumb ? (
                          <LazyPicture
                            basePath={thumb}
                            alt={item.dish_name}
                            width={180}
                            height={180}
                            eager
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center">
                            <ShoppingBag className="h-4 w-4 text-plum/30" />
                          </div>
                        )}
                        <span className="absolute bottom-1 left-1 flex items-center justify-center rounded-[4px] leading-none shadow-sm ring-1 ring-plum/15">
                          <VegIndicator type={item.veg_type} />
                        </span>
                      </div>

                      <div className="flex min-w-0 flex-1 flex-col justify-between">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-plum">
                              {item.dish_name}
                            </p>
                            <p className="text-xs tabular-nums text-plum/65">
                              {formatINR(item.unit_price_inr)} each
                              {item.jain_friendly ? ' • Jain' : ''}
                            </p>
                          </div>
                          <span className="shrink-0 text-sm font-bold tabular-nums text-plum">
                            {formatINR(item.line_total_inr)}
                          </span>
                        </div>

                        <div className="mt-2 flex items-center justify-between">
                          <div className="inline-flex items-center gap-0.5 rounded-xl border border-plum/18 bg-cream/65 p-0.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void onUpdateItem(item.dish_id, item.quantity - 1)}
                              aria-label={`Decrease ${item.dish_name}`}
                              className="flex h-6 w-6 items-center justify-center rounded-lg transition-colors hover:bg-cream-dark disabled:opacity-50"
                            >
                              <Minus className="h-3 w-3" />
                            </button>
                            <span className="min-w-5 text-center text-xs font-bold tabular-nums text-plum">
                              {item.quantity}
                            </span>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void onUpdateItem(item.dish_id, item.quantity + 1)}
                              aria-label={`Increase ${item.dish_name}`}
                              className="flex h-6 w-6 items-center justify-center rounded-lg transition-colors hover:bg-cream-dark disabled:opacity-50"
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                          </div>

                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void onRemoveItem(item.dish_id)}
                            aria-label={`Remove ${item.dish_name}`}
                            className="rounded-lg p-1.5 text-rose-800 transition-colors hover:bg-rose-50 disabled:opacity-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onClearCart()}
                  className="text-sm font-semibold text-plum/65 hover:text-rose-800 hover:underline disabled:opacity-50"
                >
                  Clear cart
                </button>
              </div>
            </div>
          )}
        </div>

        {hasItems && cart && (
          <div className="border-t border-plum/12 bg-cream/60 px-5 py-4">
            <div className="space-y-1.5 text-sm tabular-nums text-plum/80">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span>{formatINR(cart.subtotal_inr)}</span>
              </div>
              <div className="flex justify-between">
                <span>Delivery</span>
                <span>
                  {cart.delivery_fee_inr === 0 ? 'Free' : formatINR(cart.delivery_fee_inr)}
                </span>
              </div>
              {cart.tax_inr > 0 && (
                <div className="flex justify-between">
                  <span>Tax</span>
                  <span>{formatINR(cart.tax_inr)}</span>
                </div>
              )}
              <div className="flex items-center justify-between border-t border-plum/15 pt-2 text-base font-bold text-plum">
                <span>Total</span>
                <span>{formatINR(cart.total_inr)}</span>
              </div>
              {cart.eta_minutes !== null && (
                <div className="flex items-center gap-1.5 pt-0.5 text-xs text-plum/70">
                  <Clock className="h-3.5 w-3.5 text-royal" />
                  <span>ETA {cart.eta_minutes} min</span>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={busy || previewing || closed}
              onClick={() => void onPreviewOrder()}
              className="mt-3.5 w-full rounded-xl bg-royal px-4 py-2.5 text-sm font-semibold text-cream shadow-sm transition hover:bg-plum disabled:cursor-not-allowed disabled:opacity-55"
            >
              {previewing ? 'Preparing...' : 'Review Order'}
            </button>
          </div>
        )}
          </>
        )}
      </section>

      {activeOrder && !TERMINAL.has(activeOrder.status) && (
        <button
          type="button"
          onClick={() => onOpenOrder(activeOrder.id)}
          className="tg-card-interactive shrink-0 rounded-2xl border-gold/70 p-4 text-left hover:border-royal"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-royal">
              <span className="h-2 w-2 animate-pulse rounded-full bg-gold" />
              Active order
            </span>
            <StatusPill status={activeOrder.status} />
          </div>

          <p className="mt-2 truncate text-sm font-bold text-plum">
            {activeOrder.restaurant_name}
          </p>

          <div className="mt-2.5 grid grid-cols-5 gap-1.5">
            {ORDER_STEPS.map((step, idx) => (
              <div
                key={step}
                className={`h-1.5 rounded-full ${
                  idx === stepIdx ? 'bg-gold' : idx < stepIdx ? 'bg-royal' : 'bg-cream-dark'
                }`}
              />
            ))}
          </div>

          <div className="mt-2.5 flex items-center justify-between text-xs text-plum/75">
            <span>{formatStatus(activeOrder.status)}</span>
            <span className="inline-flex items-center gap-1 font-semibold text-royal">
              Track <ArrowRight className="h-3.5 w-3.5" />
            </span>
          </div>
        </button>
      )}
    </div>
  );
}
