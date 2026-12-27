import { useEffect, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Clock,
  MapPin,
  Package,
  RefreshCw,
} from 'lucide-react';
import { api } from '../api';
import { formatErrorMessage } from '../errors';
import { ORDER_STEPS, type Order } from '../types';
import { formatINR, formatStatus, StatusPill, VegIndicator } from './Badges';

const CANCELLABLE = new Set(['PLACED', 'ACCEPTED', 'PREPARING']);
const TERMINAL = new Set(['DELIVERED', 'CANCELLED']);

interface OrdersViewProps {
  orders: Order[];
  selectedOrderId: string | null;
  loading: boolean;
  liveConnected: boolean;
  onSelectOrder: (orderId: string) => void;
  onRefresh: () => Promise<void>;
  onOrderUpdated: (order: Order) => void;
  onError: (msg: string) => void;
  onSuccess: (msg: string) => void;
}

export function OrdersView({
  orders,
  selectedOrderId,
  loading,
  liveConnected,
  onSelectOrder,
  onRefresh,
  onOrderUpdated,
  onError,
  onSuccess,
}: OrdersViewProps) {
  const [cancelReason, setCancelReason] = useState('');
  const [showCancelForm, setShowCancelForm] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const activeOrder =
    orders.find((o) => o.id === selectedOrderId) ?? orders[0] ?? null;

  const hasLiveOrders = orders.some((o) => !TERMINAL.has(o.status));

  useEffect(() => {
    setShowCancelForm(false);
    setCancelReason('');
  }, [activeOrder?.id]);

  useEffect(() => {
    if (!hasLiveOrders || liveConnected) return;
    const id = window.setInterval(() => {
      void onRefresh();
    }, 8000);
    return () => window.clearInterval(id);
  }, [hasLiveOrders, liveConnected, onRefresh]);

  async function handleCancel(orderId: string) {
    setCancelling(true);
    try {
      const updated = await api.cancelOrder(orderId, cancelReason);
      onOrderUpdated(updated);
      setShowCancelForm(false);
      setCancelReason('');
      onSuccess('Order cancelled.');
    } catch (err) {
      onError(formatErrorMessage(err, 'Failed to cancel order.'));
    } finally {
      setCancelling(false);
    }
  }

  if (loading && orders.length === 0) {
    return (
      <div className="h-48 animate-pulse rounded-2xl border border-plum/10 bg-surface p-4 md:h-72 md:p-6" />
    );
  }

  if (orders.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-plum/25 bg-surface px-4 py-12 text-center md:px-6 md:py-20">
        <Package className="h-9 w-9 text-lavender md:h-12 md:w-12" />
        <p className="mt-3 text-sm font-semibold text-plum md:mt-4 md:text-base">No orders yet</p>
        <p className="mt-1 text-xs text-plum/65 md:text-sm">
          Place an order from a restaurant menu or Genie chat to track it live here.
        </p>
      </div>
    );
  }

  const currentStepIndex = activeOrder
    ? ORDER_STEPS.indexOf(activeOrder.status)
    : -1;

  return (
    <div className="space-y-4 md:space-y-6">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 md:gap-3">
          <h1 className="text-lg font-bold text-plum md:text-2xl">Orders</h1>
          {hasLiveOrders && (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-gold/30 px-2.5 py-0.5 text-[11px] font-semibold text-plum md:gap-1.5 md:px-3 md:py-1 md:text-xs">
              <span
                className={`h-1.5 w-1.5 rounded-full md:h-2 md:w-2 ${
                  liveConnected ? 'animate-pulse bg-emerald-600' : 'bg-royal'
                }`}
              />
              {liveConnected ? 'Live stream' : 'Live updates'}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => void onRefresh()}
          className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg border border-plum/20 bg-surface px-2.5 py-1 text-xs font-semibold text-plum hover:border-lavender hover:bg-cream-dark/40 md:min-h-0 md:gap-2 md:rounded-xl md:px-4 md:py-2 md:text-sm"
        >
          <RefreshCw className={`h-3.5 w-3.5 md:h-4 md:w-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3.5 md:gap-6 lg:grid-cols-12">
        {/* Orders list */}
        <div className="space-y-2 md:space-y-3 lg:col-span-5">
          {orders.map((order) => {
            const selected = activeOrder?.id === order.id;
            const totalItems = order.items.reduce((sum, i) => sum + i.quantity, 0);
            return (
              <button
                key={order.id}
                type="button"
                onClick={() => onSelectOrder(order.id)}
                className={`w-full rounded-2xl border p-3.5 text-left transition md:p-5 ${
                  selected
                    ? 'border-royal bg-plum text-cream shadow-md shadow-plum/15'
                    : 'border-plum/12 bg-surface text-plum hover:border-lavender'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-bold md:text-base">
                      {order.restaurant_name}
                    </div>
                    <div
                      className={`mt-0.5 truncate font-mono text-[11px] md:mt-1 md:text-xs ${
                        selected ? 'text-cream/65' : 'text-plum/55'
                      }`}
                    >
                      {order.id.slice(0, 8)}... •{' '}
                      {new Date(order.placed_at).toLocaleString()}
                    </div>
                  </div>
                  <div className="shrink-0">
                    <StatusPill status={order.status} />
                  </div>
                </div>

                <div
                  className={`mt-2.5 flex items-center justify-between text-xs md:mt-4 md:text-sm ${
                    selected ? 'text-cream/85' : 'text-plum/75'
                  }`}
                >
                  <span>
                    {totalItems} item{totalItems === 1 ? '' : 's'}
                  </span>
                  <span className={`font-bold ${selected ? 'text-gold' : 'text-plum'}`}>
                    {formatINR(order.total_inr)}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {/* Selected order detail */}
        {activeOrder && (
          <div className="space-y-4 rounded-2xl border border-plum/12 bg-surface p-4 shadow-sm md:space-y-5 md:p-6 lg:col-span-7">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-plum/10 pb-3 md:gap-3 md:pb-4">
              <div className="min-w-0">
                <h2 className="text-base font-bold text-plum md:text-xl">
                  {activeOrder.restaurant_name}
                </h2>
                <p className="mt-0.5 break-all font-mono text-[11px] text-plum/60 md:mt-1 md:text-xs">
                  Order ID: {activeOrder.id}
                </p>
              </div>
              <div className="shrink-0">
                <StatusPill status={activeOrder.status} />
              </div>
            </div>

            {/* Stepper */}
            {activeOrder.status === 'CANCELLED' ? (
              <div className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2.5 text-xs text-rose-900 md:gap-2.5 md:px-4 md:py-3.5 md:text-sm">
                <Ban className="mt-0.5 h-4 w-4 shrink-0 md:h-5 md:w-5" />
                <div>
                  <div className="font-semibold">Order cancelled</div>
                  {activeOrder.cancel_reason && (
                    <div className="mt-0.5 text-rose-800">
                      Reason: {activeOrder.cancel_reason}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-5 gap-1 md:gap-2">
                {ORDER_STEPS.map((step, idx) => {
                  const done = idx <= currentStepIndex;
                  const current = idx === currentStepIndex;
                  return (
                    <div key={step} className="min-w-0 space-y-1.5 text-center md:space-y-2">
                      <div
                        className={`h-1.5 rounded-full transition md:h-2.5 ${
                          current
                            ? 'bg-gold'
                            : done
                              ? 'bg-royal'
                              : 'bg-cream-dark'
                        }`}
                      />
                      <div
                        className={`break-words text-[9px] font-semibold leading-tight md:text-xs ${
                          done ? 'text-plum' : 'text-plum/45'
                        }`}
                      >
                        {formatStatus(step)}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Meta */}
            <div className="grid grid-cols-1 gap-2 rounded-xl bg-cream/60 px-3 py-2.5 text-xs text-plum/85 sm:grid-cols-2 md:gap-3 md:px-4 md:py-3 md:text-sm">
              <div className="flex items-start gap-2">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-royal md:h-4 md:w-4" />
                <span>{activeOrder.delivery_address}</span>
              </div>
              <div className="flex items-center gap-2">
                <Clock className="h-3.5 w-3.5 shrink-0 text-royal md:h-4 md:w-4" />
                <span>ETA: {activeOrder.eta_minutes} min</span>
              </div>
            </div>

            {/* Items */}
            <div>
              <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wide text-plum/60 md:mb-2.5 md:text-xs">
                Items
              </h3>
              <ul className="divide-y divide-plum/10 rounded-xl border border-plum/10 px-3 md:px-4">
                {activeOrder.items.map((item) => (
                  <li
                    key={item.dish_id}
                    className="flex items-center justify-between gap-2 py-2 text-xs md:py-3 md:text-sm"
                  >
                    <div className="flex min-w-0 items-center gap-2 md:gap-2.5">
                      <VegIndicator type={item.veg_type} />
                      <span className="truncate font-medium text-plum">
                        {item.quantity} × {item.dish_name}
                      </span>
                    </div>
                    <span className="shrink-0 font-semibold text-plum">
                      {formatINR(item.line_total_inr)}
                    </span>
                  </li>
                ))}
              </ul>

              <div className="mt-2.5 space-y-1 text-xs text-plum/80 md:mt-3 md:space-y-1.5 md:text-sm">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span>{formatINR(activeOrder.subtotal_inr)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Delivery</span>
                  <span>
                    {activeOrder.delivery_fee_inr === 0
                      ? 'Free'
                      : formatINR(activeOrder.delivery_fee_inr)}
                  </span>
                </div>
                {activeOrder.tax_inr > 0 && (
                  <div className="flex justify-between">
                    <span>Tax</span>
                    <span>{formatINR(activeOrder.tax_inr)}</span>
                  </div>
                )}
                <div className="flex justify-between border-t border-plum/15 pt-1.5 text-sm font-bold text-plum md:pt-2 md:text-base">
                  <span>Total</span>
                  <span>{formatINR(activeOrder.total_inr)}</span>
                </div>
              </div>
            </div>

            {/* Cancel action */}
            {CANCELLABLE.has(activeOrder.status) && (
              <div className="border-t border-plum/10 pt-3 md:pt-4">
                {!showCancelForm ? (
                  <button
                    type="button"
                    onClick={() => setShowCancelForm(true)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-900 hover:bg-rose-100 md:min-h-0 md:gap-2 md:px-4 md:py-2 md:text-sm"
                  >
                    <Ban className="h-3.5 w-3.5 md:h-4 md:w-4" />
                    Cancel order
                  </button>
                ) : (
                  <div className="space-y-2.5 rounded-xl border border-rose-200 bg-rose-50/70 p-3 md:space-y-3 md:p-4">
                    <input
                      type="text"
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      placeholder="Optional cancellation reason..."
                      aria-label="Cancellation reason"
                      className="min-h-[38px] w-full rounded-xl border border-rose-200 bg-surface px-3 py-1.5 text-sm text-plum placeholder:text-plum/40 md:min-h-0 md:px-3.5 md:py-2"
                    />
                    <div className="flex gap-2 md:gap-2.5">
                      <button
                        type="button"
                        disabled={cancelling}
                        onClick={() => void handleCancel(activeOrder.id)}
                        className="min-h-[36px] rounded-xl bg-rose-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-60 md:min-h-0 md:px-4 md:py-2 md:text-sm"
                      >
                        {cancelling ? 'Cancelling...' : 'Confirm cancel'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowCancelForm(false)}
                        className="min-h-[36px] rounded-xl border border-plum/20 bg-surface px-3 py-1.5 text-xs font-semibold text-plum md:min-h-0 md:px-4 md:py-2 md:text-sm"
                      >
                        Keep order
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Status timeline */}
            <div className="border-t border-plum/10 pt-3 md:pt-4">
              <h3 className="mb-2 text-[11px] font-bold uppercase tracking-wide text-plum/60 md:mb-3 md:text-xs">
                Status History
              </h3>
              <ol className="space-y-2 md:space-y-2.5">
                {activeOrder.status_history.map((ev, idx) => (
                  <li key={idx} className="flex items-start gap-2 text-xs md:gap-2.5 md:text-sm">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-royal md:h-4 md:w-4" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="font-semibold text-plum">
                          {formatStatus(ev.to_status)}
                        </span>
                        <span className="text-[11px] text-plum/55 md:text-xs">
                          {new Date(ev.created_at).toLocaleTimeString()}
                        </span>
                      </div>
                      {ev.note && <p className="text-[11px] text-plum/65 md:text-xs">{ev.note}</p>}
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
