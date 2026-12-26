import { useEffect } from 'react';
import {
  AlertTriangle,
  Clock,
  Minus,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import type { CartView, OrderPreview } from '../types';
import { formatINR, VegIndicator } from './Badges';
import { OrderPreviewPanel } from './OrderPreviewPanel';

interface CartDrawerProps {
  open: boolean;
  cart: CartView | null;
  preview: OrderPreview | null;
  busy: boolean;
  previewing: boolean;
  placing: boolean;
  onClose: () => void;
  onUpdateItem: (dishId: string, quantity: number) => Promise<void>;
  onRemoveItem: (dishId: string) => Promise<void>;
  onClearCart: () => Promise<void>;
  onPreviewOrder: () => Promise<void>;
  onBackFromPreview: () => void;
  onConfirmPlace: (confirmationId: string, highValueConfirmed: boolean) => Promise<void>;
  onOpenRestaurant: (restaurantId: string) => void;
}

export function CartDrawer({
  open,
  cart,
  preview,
  busy,
  previewing,
  placing,
  onClose,
  onUpdateItem,
  onRemoveItem,
  onClearCart,
  onPreviewOrder,
  onBackFromPreview,
  onConfirmPlace,
  onOpenRestaurant,
}: CartDrawerProps) {
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const hasItems = Boolean(cart && cart.items.length > 0);
  const closed = Boolean(cart?.restaurant && !cart.restaurant.is_open);

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div
        className="absolute inset-0 bg-plum/50 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Your cart"
        className="relative z-10 flex h-full w-full max-w-md flex-col bg-surface shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between bg-plum px-6 py-5 text-cream">
          <div className="flex items-center gap-3">
            {preview ? (
              <ShieldCheck className="h-5 w-5 text-gold" />
            ) : (
              <ShoppingBag className="h-5 w-5 text-gold" />
            )}
            <div>
              <h2 className="text-lg font-bold">
                {preview ? 'Review & Confirm' : 'Your Cart'}
              </h2>
              {preview ? (
                <p className="text-sm text-gold">{preview.restaurant_name}</p>
              ) : (
                cart?.restaurant && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenRestaurant(cart.restaurant!.id);
                      onClose();
                    }}
                    className="text-sm text-gold hover:underline"
                  >
                    {cart.restaurant.name} ({cart.restaurant.city})
                  </button>
                )
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close cart"
            className="rounded-lg p-1.5 text-cream/80 hover:bg-white/10 hover:text-cream"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Inline Step 2 (Order Preview) or Step 1 (Cart) */}
        {preview ? (
          <OrderPreviewPanel
            preview={preview}
            placing={placing}
            refreshing={previewing}
            onBack={onBackFromPreview}
            onRefreshPreview={onPreviewOrder}
            onConfirmPlace={onConfirmPlace}
          />
        ) : (
          <>
        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {!hasItems || !cart ? (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <ShoppingBag className="h-12 w-12 text-lavender/60" />
              <p className="mt-4 text-base font-semibold text-plum">Your cart is empty</p>
              <p className="mt-1 text-sm text-plum/65">
                Pick dishes from a restaurant menu to get started.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {closed && (
                <div className="flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-900">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    This restaurant is currently closed. Clear your cart or try again later.
                  </span>
                </div>
              )}

              {cart.requires_high_value_reconfirm && (
                <div className="flex items-start gap-2.5 rounded-xl border border-gold bg-gold/25 px-4 py-3 text-sm font-medium text-plum">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-plum" />
                  <span>
                    Total exceeds {formatINR(2000)}. Explicit re-confirmation will be required at
                    checkout.
                  </span>
                </div>
              )}

              <ul className="divide-y divide-plum/10">
                {cart.items.map((item) => (
                  <li key={item.dish_id} className="py-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-start gap-2.5">
                        <div className="mt-1">
                          <VegIndicator type={item.veg_type} />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-base font-semibold text-plum">
                            {item.dish_name}
                          </p>
                          <p className="text-sm text-plum/65">
                            {formatINR(item.unit_price_inr)} each
                            {item.jain_friendly ? ' • Jain' : ''}
                          </p>
                        </div>
                      </div>
                      <span className="shrink-0 text-base font-bold text-plum">
                        {formatINR(item.line_total_inr)}
                      </span>
                    </div>

                    <div className="mt-3 flex items-center justify-between">
                      <div className="inline-flex items-center gap-1.5 rounded-xl border border-plum/20 bg-cream/60 p-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onUpdateItem(item.dish_id, item.quantity - 1)}
                          aria-label={`Decrease ${item.dish_name}`}
                          className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-cream-dark disabled:opacity-50"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="min-w-6 text-center text-sm font-bold text-plum">
                          {item.quantity}
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onUpdateItem(item.dish_id, item.quantity + 1)}
                          aria-label={`Increase ${item.dish_name}`}
                          className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-cream-dark disabled:opacity-50"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onRemoveItem(item.dish_id)}
                        className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium text-rose-800 hover:bg-rose-50 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove
                      </button>
                    </div>
                  </li>
                ))}
              </ul>

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={busy}
                  onClick={onClearCart}
                  className="text-sm font-semibold text-plum/65 hover:text-rose-800 hover:underline disabled:opacity-50"
                >
                  Clear cart
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer totals */}
        {hasItems && cart && (
          <div className="border-t border-plum/15 bg-cream/60 px-6 py-5">
            <div className="space-y-2 text-sm text-plum/80">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="font-medium text-plum">{formatINR(cart.subtotal_inr)}</span>
              </div>
              <div className="flex justify-between">
                <span>Delivery fee</span>
                <span className="font-medium text-plum">
                  {cart.delivery_fee_inr === 0 ? 'Free' : formatINR(cart.delivery_fee_inr)}
                </span>
              </div>
              {cart.tax_inr > 0 && (
                <div className="flex justify-between">
                  <span>Tax</span>
                  <span className="font-medium text-plum">{formatINR(cart.tax_inr)}</span>
                </div>
              )}
              <div className="flex items-center justify-between border-t border-plum/15 pt-2.5 text-base font-bold text-plum">
                <span>Total</span>
                <span>{formatINR(cart.total_inr)}</span>
              </div>
              {cart.eta_minutes !== null && (
                <div className="flex items-center gap-1.5 pt-1 text-xs text-plum/70">
                  <Clock className="h-3.5 w-3.5 text-royal" />
                  <span>Estimated delivery: {cart.eta_minutes} min</span>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={busy || previewing || closed}
              onClick={onPreviewOrder}
              className="mt-4 w-full rounded-xl bg-royal px-5 py-3 text-base font-semibold text-cream shadow-md shadow-royal/20 transition hover:bg-plum disabled:cursor-not-allowed disabled:opacity-55"
            >
              {previewing ? 'Preparing review...' : 'Review Order'}
            </button>
          </div>
        )}
          </>
        )}
      </aside>
    </div>
  );
}
