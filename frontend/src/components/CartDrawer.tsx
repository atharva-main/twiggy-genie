import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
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
import { getDishImage, resolveImageUrl } from '../dishImages';
import { formatINR, VegIndicator } from './Badges';
import { LazyPicture } from './LazyPicture';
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
  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);
  const [cachedPreview, setCachedPreview] = useState<OrderPreview | null>(preview);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [dragInteracted, setDragInteracted] = useState(false);
  const [dragDismissed, setDragDismissed] = useState(false);
  const dragStartYRef = useRef<number | null>(null);
  const dragStartTimeRef = useRef(0);
  const lastDragYRef = useRef(0);

  useEffect(() => {
    if (open) {
      setCachedPreview(preview);
    }
  }, [open, preview]);

  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      setDragY(0);
      setDragging(false);
      setDragInteracted(false);
      setDragDismissed(false);
      return;
    }
    if (!rendered) return;
    setClosing(true);
    const id = window.setTimeout(() => {
      setRendered(false);
      setClosing(false);
      setDragY(0);
      setDragInteracted(false);
      setDragDismissed(false);
    }, 220);
    return () => window.clearTimeout(id);
  }, [open, rendered]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  function handleHeaderPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (typeof window === 'undefined' || window.innerWidth >= 768) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button, a')) return;
    dragStartYRef.current = e.clientY;
    dragStartTimeRef.current = performance.now();
    lastDragYRef.current = 0;
    setDragging(true);
    setDragInteracted(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function handleHeaderPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (dragStartYRef.current === null) return;
    const dy = Math.max(0, e.clientY - dragStartYRef.current);
    lastDragYRef.current = dy;
    setDragY(dy);
  }

  function handleHeaderPointerEnd(e: ReactPointerEvent<HTMLDivElement>) {
    if (dragStartYRef.current === null) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const elapsed = Math.max(1, performance.now() - dragStartTimeRef.current);
    const dy = lastDragYRef.current;
    const velocity = dy / elapsed;
    dragStartYRef.current = null;
    setDragging(false);

    if (dy > 90 || (dy > 36 && velocity > 0.55)) {
      setDragDismissed(true);
      onClose();
    } else {
      setDragY(0);
    }
  }

  if (!rendered) return null;

  const activePreview = open ? preview : cachedPreview;
  const hasItems = Boolean(cart && cart.items.length > 0);
  const closed = Boolean(cart?.restaurant && !cart.restaurant.is_open);
  const headerCover = resolveImageUrl(cart?.restaurant?.image_key);

  const sheetAnimClass = closing
    ? dragDismissed
      ? ''
      : 'animate-cart-sheet-out'
    : dragInteracted
      ? ''
      : 'animate-cart-sheet-in';

  const sheetStyle = dragDismissed
    ? {
        transform: 'translateY(100%)',
        transition: 'transform 220ms cubic-bezier(0.4, 0, 1, 1)',
      }
    : dragInteracted && !closing
      ? {
          transform: `translateY(${dragY}px)`,
          transition: dragging ? 'none' : 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)',
        }
      : undefined;

  const backdropStyle =
    dragging && dragY > 0 ? { opacity: Math.max(0, 1 - dragY / 320) } : undefined;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center md:z-40 md:items-stretch md:justify-end">
      <div
        style={backdropStyle}
        className={`absolute inset-0 bg-plum/50 backdrop-blur-[1px] ${
          closing ? 'animate-backdrop-out' : dragging ? '' : 'animate-backdrop-in'
        }`}
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Your cart"
        style={sheetStyle}
        className={`relative z-10 flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-surface shadow-2xl md:h-full md:max-h-none md:max-w-md md:rounded-none ${sheetAnimClass}`}
      >
        {/* Unified plum header + subtle restaurant cover slice + drag handle */}
        <div
          onPointerDown={handleHeaderPointerDown}
          onPointerMove={handleHeaderPointerMove}
          onPointerUp={handleHeaderPointerEnd}
          onPointerCancel={handleHeaderPointerEnd}
          className="relative cursor-grab touch-none select-none overflow-hidden rounded-t-3xl border-b border-gold/30 bg-plum px-4 pb-3 pt-2.5 text-cream active:cursor-grabbing md:cursor-auto md:touch-auto md:select-auto md:rounded-none md:px-6 md:py-5"
        >
          {headerCover && (
            <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-40">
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

          <div aria-hidden="true" className="relative z-10 mb-2.5 flex justify-center md:hidden">
            <span className="h-1 w-10 rounded-full bg-white/30" />
          </div>

          <div className="relative z-10 flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5 md:gap-3">
              {activePreview ? (
                <ShieldCheck className="h-4 w-4 shrink-0 text-gold md:h-5 md:w-5" />
              ) : (
                <ShoppingBag className="h-4 w-4 shrink-0 text-gold md:h-5 md:w-5" />
              )}
              <div className="min-w-0">
                <h2 className="text-base font-bold leading-tight md:text-lg md:leading-normal">
                  {activePreview ? 'Review & Confirm' : 'Your Cart'}
                </h2>
                {activePreview ? (
                  <p className="truncate text-xs text-gold md:text-sm">
                    {activePreview.restaurant_name}
                  </p>
                ) : (
                  cart?.restaurant && (
                    <button
                      type="button"
                      onClick={() => {
                        onOpenRestaurant(cart.restaurant!.id);
                        onClose();
                      }}
                      className="block max-w-full truncate text-left text-xs text-gold hover:underline md:text-sm"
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
              className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl text-cream/80 transition-colors hover:bg-white/10 hover:text-cream md:flex"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Inline Step 2 (Order Preview) or Step 1 (Cart) */}
        {activePreview ? (
          <OrderPreviewPanel
            preview={activePreview}
            placing={placing}
            refreshing={previewing}
            onBack={onBackFromPreview}
            onRefreshPreview={onPreviewOrder}
            onConfirmPlace={onConfirmPlace}
          />
        ) : (
          <>
        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-3 md:px-6 md:py-5">
          {!hasItems || !cart ? (
            <div className="flex h-full flex-col items-center justify-center py-8 text-center md:py-0">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-lavender/12 ring-1 ring-lavender/25 md:h-16 md:w-16">
                <ShoppingBag className="h-7 w-7 text-royal/70 md:h-8 md:w-8" />
              </div>
              <p className="mt-3.5 text-sm font-bold text-plum md:mt-4 md:text-base">
                Your cart is empty
              </p>
              <p className="mt-1 max-w-[220px] text-xs text-plum/65 md:text-sm">
                Pick dishes from a restaurant menu to get started.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5 md:space-y-4">
              {closed && (
                <div className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-900 md:gap-2.5 md:px-4 md:py-3 md:text-sm">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 md:h-4 md:w-4" />
                  <span>
                    This restaurant is currently closed. Clear your cart or try again later.
                  </span>
                </div>
              )}

              {cart.requires_high_value_reconfirm && (
                <div className="flex items-start gap-2 rounded-xl border border-gold/75 bg-gold/18 px-3 py-2 text-xs font-medium text-plum md:gap-2.5 md:px-4 md:py-3 md:text-sm">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-plum md:h-4 md:w-4" />
                  <span>
                    Total exceeds {formatINR(2000)}. Explicit re-confirmation will be required at
                    checkout.
                  </span>
                </div>
              )}

              <ul className="divide-y divide-plum/10">
                {cart.items.map((item) => {
                  const thumb =
                    resolveImageUrl(item.image_key) ?? getDishImage(item.dish_id, item.dish_name);
                  return (
                    <li key={item.dish_id} className="flex gap-3 py-3 md:gap-3.5 md:py-4">
                      {/* Dish thumbnail with corner veg indicator */}
                      <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-plum/14 bg-cream-dark shadow-xs md:h-16 md:w-16">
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
                            <p className="truncate text-sm font-semibold leading-snug text-plum md:text-[15px]">
                              {item.dish_name}
                            </p>
                            <p className="mt-0.5 text-xs tabular-nums text-plum/65">
                              {formatINR(item.unit_price_inr)} each
                              {item.jain_friendly ? ' • Jain' : ''}
                            </p>
                          </div>
                          <span className="shrink-0 text-sm font-bold tabular-nums text-plum md:text-[15px]">
                            {formatINR(item.line_total_inr)}
                          </span>
                        </div>

                        <div className="mt-2 flex items-center justify-between">
                          <div className="inline-flex items-center gap-0.5 rounded-lg border border-plum/18 bg-cream/65 p-0.5 md:gap-1 md:rounded-xl">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => onUpdateItem(item.dish_id, item.quantity - 1)}
                              aria-label={`Decrease ${item.dish_name}`}
                              className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-cream-dark disabled:opacity-50 md:rounded-lg"
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <span className="min-w-6 text-center text-xs font-bold tabular-nums text-plum md:text-sm">
                              {item.quantity}
                            </span>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => onUpdateItem(item.dish_id, item.quantity + 1)}
                              aria-label={`Increase ${item.dish_name}`}
                              className="flex h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-cream-dark disabled:opacity-50 md:rounded-lg"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>

                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => onRemoveItem(item.dish_id)}
                            className="inline-flex min-h-[30px] items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-rose-800 transition-colors hover:bg-rose-50 disabled:opacity-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Remove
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
                  onClick={onClearCart}
                  className="inline-flex min-h-[32px] items-center rounded-lg px-2 text-xs font-semibold text-plum/65 hover:text-rose-800 hover:underline disabled:opacity-50 md:min-h-0 md:px-0 md:text-sm"
                >
                  Clear cart
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer totals */}
        {hasItems && cart && (
          <div className="border-t border-plum/15 bg-cream/60 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 md:px-6 md:py-5">
            <div className="space-y-1.5 text-xs tabular-nums text-plum/80 md:space-y-2 md:text-sm">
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
              <div className="flex items-center justify-between border-t border-plum/15 pt-2 text-sm font-bold text-plum md:pt-2.5 md:text-base">
                <span>Total</span>
                <span>{formatINR(cart.total_inr)}</span>
              </div>
              {cart.eta_minutes !== null && (
                <div className="flex items-center gap-1.5 pt-0.5 text-[11px] text-plum/70 md:pt-1 md:text-xs">
                  <Clock className="h-3 w-3 text-royal md:h-3.5 md:w-3.5" />
                  <span>Estimated delivery: {cart.eta_minutes} min</span>
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={busy || previewing || closed}
              onClick={onPreviewOrder}
              className="mt-3 min-h-[42px] w-full rounded-xl bg-royal px-4 py-2.5 text-sm font-semibold text-cream shadow-md shadow-royal/20 transition-colors hover:bg-plum active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-55 md:mt-4 md:min-h-0 md:px-5 md:py-3 md:text-base"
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
