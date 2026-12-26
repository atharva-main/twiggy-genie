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
      <div className="h-72 animate-pulse rounded-2xl border border-plum/10 bg-surface p-6" />
    );
  }

  if (orders.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-plum/25 bg-surface px-6 py-20 text-center">
        <Package className="h-12 w-12 text-lavender" />
        <p className="mt-4 text-base font-semibold text-plum">No orders yet</p>
        <p className="mt-1 text-sm text-plum/65">
          Place an order from a restaurant menu or Genie chat to track it live here.
        </p>
      </div>
    );
  }

  const currentStepIndex = activeOrder
    ? ORDER_STEPS.indexOf(activeOrder.status)
    : -1;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-bold text-plum">Orders</h1>
          {hasLiveOrders && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-gold/30 px-3 py-1 text-xs font-semibold text-plum">
              <span
                className={`h-2 w-2 rounded-full ${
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
          className="inline-flex items-center gap-2 rounded-xl border border-plum/20 bg-surface px-4 py-2 text-sm font-semibold text-plum hover:border-lavender hover:bg-cream-dark/40"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Orders list */}
        <div className="space-y-3 lg:col-span-5">
          {orders.map((order) => {
            const selected = activeOrder?.id === order.id;
            const totalItems = order.items.reduce((sum, i) => sum + i.quantity, 0);
            return (
              <button
                key={order.id}
                type="button"
                onClick={() => onSelectOrder(order.id)}
                className={`w-full rounded-2xl border p-5 text-left transition ${
                  selected
                    ? 'border-royal bg-plum text-cream shadow-md shadow-plum/15'
                    : 'border-plum/12 bg-surface text-plum hover:border-lavender'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-base font-bold">{order.restaurant_name}</div>
                    <div
                      className={`mt-1 font-mono text-xs ${
                        selected ? 'text-cream/65' : 'text-plum/55'
                      }`}
                    >
                      {order.id.slice(0, 8)}... •{' '}
                      {new Date(order.placed_at).toLocaleString()}
                    </div>
                  </div>
                  <StatusPill status={order.status} />
                </div>

                <div
                  className={`mt-4 flex items-center justify-between text-sm ${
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
          <div className="space-y-5 rounded-2xl border border-plum/12 bg-surface p-6 shadow-sm lg:col-span-7">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-plum/10 pb-4">
              <div>
                <h2 className="text-xl font-bold text-plum">
                  {activeOrder.restaurant_name}
                </h2>
                <p className="mt-1 font-mono text-xs text-plum/60">
                  Order ID: {activeOrder.id}
                </p>
              </div>
              <StatusPill status={activeOrder.status} />
            </div>

            {/* Stepper */}
            {activeOrder.status === 'CANCELLED' ? (
              <div className="flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3.5 text-sm text-rose-900">
                <Ban className="mt-0.5 h-5 w-5 shrink-0" />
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
              <div className="grid grid-cols-5 gap-2">
                {ORDER_STEPS.map((step, idx) => {
                  const done = idx <= currentStepIndex;
                  const current = idx === currentStepIndex;
                  return (
                    <div key={step} className="space-y-2 text-center">
                      <div
                        className={`h-2.5 rounded-full transition ${
                          current
                            ? 'bg-gold'
                            : done
                              ? 'bg-royal'
                              : 'bg-cream-dark'
                        }`}
                      />
                      <div
                        className={`text-xs font-semibold leading-tight ${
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
            <div className="grid grid-cols-1 gap-3 rounded-xl bg-cream/60 px-4 py-3 text-sm text-plum/85 sm:grid-cols-2">
              <div className="flex items-start gap-2">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-royal" />
                <span>{activeOrder.delivery_address}</span>
              </div>
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 shrink-0 text-royal" />
                <span>ETA: {activeOrder.eta_minutes} min</span>
              </div>
            </div>

            {/* Items */}
            <div>
              <h3 className="mb-2.5 text-xs font-bold uppercase tracking-wide text-plum/60">
                Items
              </h3>
              <ul className="divide-y divide-plum/10 rounded-xl border border-plum/10 px-4">
                {activeOrder.items.map((item) => (
                  <li
                    key={item.dish_id}
                    className="flex items-center justify-between gap-2 py-3 text-sm"
                  >
                    <div className="flex items-center gap-2.5">
                      <VegIndicator type={item.veg_type} />
                      <span className="font-medium text-plum">
                        {item.quantity} × {item.dish_name}
                      </span>
                    </div>
                    <span className="font-semibold text-plum">
                      {formatINR(item.line_total_inr)}
                    </span>
                  </li>
                ))}
              </ul>

              <div className="mt-3 space-y-1.5 text-sm text-plum/80">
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
                <div className="flex justify-between border-t border-plum/15 pt-2 text-base font-bold text-plum">
                  <span>Total</span>
                  <span>{formatINR(activeOrder.total_inr)}</span>
                </div>
              </div>
            </div>

            {/* Cancel action */}
            {CANCELLABLE.has(activeOrder.status) && (
              <div className="border-t border-plum/10 pt-4">
                {!showCancelForm ? (
                  <button
                    type="button"
                    onClick={() => setShowCancelForm(true)}
                    className="inline-flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-900 hover:bg-rose-100"
                  >
                    <Ban className="h-4 w-4" />
                    Cancel order
                  </button>
                ) : (
                  <div className="space-y-3 rounded-xl border border-rose-200 bg-rose-50/70 p-4">
                    <input
                      type="text"
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      placeholder="Optional cancellation reason..."
                      aria-label="Cancellation reason"
                      className="w-full rounded-xl border border-rose-200 bg-surface px-3.5 py-2 text-sm text-plum placeholder:text-plum/40"
                    />
                    <div className="flex gap-2.5">
                      <button
                        type="button"
                        disabled={cancelling}
                        onClick={() => void handleCancel(activeOrder.id)}
                        className="rounded-xl bg-rose-700 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-800 disabled:opacity-60"
                      >
                        {cancelling ? 'Cancelling...' : 'Confirm cancel'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowCancelForm(false)}
                        className="rounded-xl border border-plum/20 bg-surface px-4 py-2 text-sm font-semibold text-plum"
                      >
                        Keep order
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Status timeline */}
            <div className="border-t border-plum/10 pt-4">
              <h3 className="mb-3 text-xs font-bold uppercase tracking-wide text-plum/60">
                Status History
              </h3>
              <ol className="space-y-2.5">
                {activeOrder.status_history.map((ev, idx) => (
                  <li key={idx} className="flex items-start gap-2.5 text-sm">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-royal" />
                    <div className="flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="font-semibold text-plum">
                          {formatStatus(ev.to_status)}
                        </span>
                        <span className="text-xs text-plum/55">
                          {new Date(ev.created_at).toLocaleTimeString()}
                        </span>
                      </div>
                      {ev.note && <p className="text-xs text-plum/65">{ev.note}</p>}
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
