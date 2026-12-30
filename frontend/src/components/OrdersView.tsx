import { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  Bike,
  Check,
  ChefHat,
  Clock,
  Copy,
  Home,
  MapPin,
  Package,
  RefreshCw,
  UtensilsCrossed,
} from 'lucide-react';
import { api } from '../api';
import { getDishImage } from '../dishImages';
import { formatErrorMessage } from '../errors';
import { ORDER_STEPS, type Order, type OrderStatus } from '../types';
import { formatINR, formatStatus, StatusPill, VegIndicator } from './Badges';
import { LazyPicture } from './LazyPicture';

const CANCELLABLE = new Set<OrderStatus>(['PLACED', 'ACCEPTED', 'PREPARING']);
const TERMINAL = new Set<OrderStatus>(['DELIVERED', 'CANCELLED']);

type OrderFilter = 'all' | 'active' | 'delivered' | 'cancelled';

const STEP_META: Record<string, { label: string; icon: typeof Package }> = {
  PLACED: { label: 'Placed', icon: Package },
  ACCEPTED: { label: 'Accepted', icon: Check },
  PREPARING: { label: 'Preparing', icon: ChefHat },
  OUT_FOR_DELIVERY: { label: 'On the way', icon: Bike },
  DELIVERED: { label: 'Delivered', icon: Home },
};

function formatCompactTime(iso: string): string {
  const date = new Date(iso);
  return date.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function DishThumbStack({ order, onDark }: { order: Order; onDark: boolean }) {
  const thumbs = order.items.slice(0, 3);
  const overflow = Math.max(0, order.items.length - thumbs.length);

  return (
    <div className="flex items-center -space-x-2">
      {thumbs.map((item) => {
        const img = getDishImage(item.dish_id, item.dish_name);
        return (
          <div
            key={item.dish_id}
            className={`h-8 w-8 shrink-0 overflow-hidden rounded-lg border shadow-xs ${
              onDark ? 'border-plum bg-plum/60 ring-1 ring-gold/35' : 'border-surface bg-cream-dark ring-1 ring-plum/12'
            }`}
          >
            {img ? (
              <LazyPicture
                basePath={img}
                alt=""
                width={96}
                height={96}
                eager
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center">
                <UtensilsCrossed className={`h-3.5 w-3.5 ${onDark ? 'text-gold/60' : 'text-plum/30'}`} />
              </div>
            )}
          </div>
        );
      })}
      {overflow > 0 && (
        <span
          className={`flex h-8 min-w-8 items-center justify-center rounded-lg border px-1 text-[10px] font-bold leading-none tabular-nums shadow-xs ${
            onDark
              ? 'border-plum bg-gold text-plum'
              : 'border-surface bg-plum text-gold'
          }`}
        >
          +{overflow}
        </span>
      )}
    </div>
  );
}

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
  const [filter, setFilter] = useState<OrderFilter>('all');
  const [cancelReason, setCancelReason] = useState('');
  const [showCancelForm, setShowCancelForm] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [copiedId, setCopiedId] = useState(false);

  const counts = useMemo(() => {
    let active = 0;
    let delivered = 0;
    let cancelled = 0;
    for (const o of orders) {
      if (o.status === 'DELIVERED') delivered += 1;
      else if (o.status === 'CANCELLED') cancelled += 1;
      else active += 1;
    }
    return { all: orders.length, active, delivered, cancelled };
  }, [orders]);

  const filteredOrders = useMemo(() => {
    if (filter === 'all') return orders;
    if (filter === 'active') return orders.filter((o) => !TERMINAL.has(o.status));
    if (filter === 'delivered') return orders.filter((o) => o.status === 'DELIVERED');
    return orders.filter((o) => o.status === 'CANCELLED');
  }, [orders, filter]);

  const activeOrder =
    filteredOrders.find((o) => o.id === selectedOrderId) ?? filteredOrders[0] ?? null;

  const hasLiveOrders = counts.active > 0;

  useEffect(() => {
    setShowCancelForm(false);
    setCancelReason('');
    setCopiedId(false);
  }, [activeOrder?.id]);

  useEffect(() => {
    if (!hasLiveOrders || liveConnected) return;
    const id = window.setInterval(() => {
      void onRefresh();
    }, 8000);
    return () => window.clearInterval(id);
  }, [hasLiveOrders, liveConnected, onRefresh]);

  async function handleCopyOrderId(orderId: string) {
    try {
      await navigator.clipboard.writeText(orderId);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1600);
    } catch {
      onError('Could not copy order ID.');
    }
  }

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
      <div className="grid grid-cols-1 gap-4 md:gap-5 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-5">
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="h-28 animate-pulse rounded-2xl bg-cream-dark/80" />
          ))}
        </div>
        <div className="h-96 animate-pulse rounded-2xl bg-cream-dark/80 lg:col-span-7" />
      </div>
    );
  }

  if (orders.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-plum/25 bg-surface px-4 py-16 text-center md:px-6 md:py-24">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-lavender/12 ring-1 ring-lavender/25">
          <Package className="h-8 w-8 text-royal/75" />
        </div>
        <p className="mt-4 text-base font-bold text-plum md:text-lg">No orders yet</p>
        <p className="mt-1.5 max-w-sm text-xs text-plum/65 md:text-sm">
          Place an order from a restaurant menu or Genie chat to track it live here.
        </p>
      </div>
    );
  }

  const currentStepIndex = activeOrder
    ? ORDER_STEPS.indexOf(activeOrder.status)
    : -1;

  const filterOptions: { key: OrderFilter; label: string; count: number }[] = [
    { key: 'all', label: 'All', count: counts.all },
    { key: 'active', label: 'Active', count: counts.active },
    { key: 'delivered', label: 'Delivered', count: counts.delivered },
    { key: 'cancelled', label: 'Cancelled', count: counts.cancelled },
  ];

  return (
    <div className="space-y-4 md:space-y-5">
      {/* Header row with signature divider bar + Refresh */}
      <div className="space-y-3">
        <div className="flex items-center gap-2.5 sm:gap-3">
          <h1 className="shrink-0 text-lg font-bold leading-tight tracking-tight text-plum sm:text-xl md:text-2xl">
            Orders
          </h1>
          {hasLiveOrders && (
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-gold/55 bg-gold/20 px-2.5 py-1 text-[11px] font-semibold leading-none text-plum md:px-3 md:text-xs">
              <span
                className={`h-1.5 w-1.5 rounded-full md:h-2 md:w-2 ${
                  liveConnected ? 'animate-pulse bg-emerald-600' : 'bg-royal'
                }`}
              />
              {liveConnected ? 'Live stream' : 'Live'}
            </span>
          )}
          <span
            aria-hidden="true"
            className="mx-1 h-[3px] min-w-2 flex-1 rounded-full bg-plum/15 sm:mx-2 sm:min-w-4"
          />
          <button
            type="button"
            onClick={() => void onRefresh()}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-plum/18 bg-surface px-3 text-xs font-semibold text-plum shadow-[var(--shadow-card)] transition-colors hover:border-lavender hover:bg-lavender/10 hover:text-royal md:h-10 md:gap-2 md:px-4 md:text-sm"
          >
            <RefreshCw className={`h-3.5 w-3.5 md:h-4 md:w-4 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>

        {/* Filter pills (only useful when multiple orders exist) */}
        {orders.length > 1 && (
          <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:gap-2 sm:overflow-visible sm:pb-0">
            {filterOptions.map((opt) => {
              const active = filter === opt.key;
              if (opt.key !== 'all' && opt.count === 0) return null;
              return (
                <button
                  key={opt.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(opt.key)}
                  className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold leading-none transition-colors ${
                    active
                      ? 'border-plum bg-plum text-cream shadow-xs'
                      : 'border-plum/15 bg-surface text-plum/80 shadow-[var(--shadow-card)] hover:border-lavender hover:text-royal'
                  }`}
                >
                  <span>{opt.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums ${
                      active ? 'bg-gold text-plum' : 'bg-cream-dark/85 text-plum/65'
                    }`}
                  >
                    {opt.count}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {filteredOrders.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-plum/22 bg-surface px-6 py-12 text-center">
          <p className="text-sm font-semibold text-plum">No {filter} orders</p>
          <button
            type="button"
            onClick={() => setFilter('all')}
            className="mt-3 inline-flex h-8 items-center rounded-full bg-royal px-4 text-xs font-semibold text-cream hover:bg-plum"
          >
            Show all orders
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 md:gap-5 lg:grid-cols-12">
          {/* Orders list */}
          <div className="space-y-2.5 md:space-y-3 lg:col-span-5">
            {filteredOrders.map((order) => {
              const selected = activeOrder?.id === order.id;
              const totalItems = order.items.reduce((sum, i) => sum + i.quantity, 0);
              return (
                <button
                  key={order.id}
                  type="button"
                  onClick={() => onSelectOrder(order.id)}
                  style={
                    selected
                      ? {
                          backgroundImage:
                            'radial-gradient(360px circle at 95% -20%, rgba(154,107,211,0.28), transparent 65%), radial-gradient(280px circle at 5% 120%, rgba(210,180,91,0.14), transparent 60%)',
                        }
                      : undefined
                  }
                  className={`relative w-full overflow-hidden rounded-2xl border p-3.5 text-left transition-[background-color,border-color,box-shadow,transform] duration-150 md:p-4 ${
                    selected
                      ? 'border-gold/50 bg-plum text-cream shadow-[var(--shadow-header)] ring-1 ring-gold/25'
                      : 'border-plum/12 bg-surface text-plum shadow-[var(--shadow-card)] hover:-translate-y-px hover:border-lavender/75 hover:shadow-[var(--shadow-card-hover)]'
                  }`}
                >
                  {selected && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-5 top-0 h-px bg-gradient-to-r from-transparent via-gold/50 to-transparent"
                    />
                  )}

                  <div className="flex items-start justify-between gap-2.5">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-bold leading-snug md:text-[15px]">
                        {order.restaurant_name}
                      </div>
                      <div
                        className={`mt-0.5 truncate text-[11px] tabular-nums md:text-xs ${
                          selected ? 'text-cream/70' : 'text-plum/55'
                        }`}
                      >
                        <span className="font-mono">#{order.id.slice(0, 8)}</span>
                        <span className="mx-1.5 opacity-50">•</span>
                        <span>{formatCompactTime(order.placed_at)}</span>
                      </div>
                    </div>
                    <div className="shrink-0">
                      <StatusPill status={order.status} onDark={selected} />
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <DishThumbStack order={order} onDark={selected} />
                      <span
                        className={`text-xs font-medium tabular-nums ${
                          selected ? 'text-cream/80' : 'text-plum/65'
                        }`}
                      >
                        {totalItems} item{totalItems === 1 ? '' : 's'}
                      </span>
                    </div>

                    <span
                      className={`shrink-0 text-sm font-bold tabular-nums md:text-base ${
                        selected ? 'text-gold' : 'text-plum'
                      }`}
                    >
                      {formatINR(order.total_inr)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Selected order detail */}
          {activeOrder && (
            <div className="tg-card overflow-hidden rounded-2xl lg:sticky lg:top-24 lg:col-span-7">
              {/* Plum detail header matching CartDrawer / LiveCartCard / ChatPage */}
              <div
                className="relative border-b border-gold/30 bg-plum px-4 py-4 text-cream md:px-6 md:py-5"
                style={{
                  backgroundImage:
                    'radial-gradient(460px circle at 95% -20%, rgba(154,107,211,0.28), transparent 65%), radial-gradient(320px circle at 5% 120%, rgba(210,180,91,0.14), transparent 60%)',
                }}
              >
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-gold/45 to-transparent"
                />
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-lg font-bold leading-snug tracking-tight text-cream md:text-xl">
                      {activeOrder.restaurant_name}
                    </h2>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-cream/70 md:text-xs">
                      <button
                        type="button"
                        onClick={() => void handleCopyOrderId(activeOrder.id)}
                        title="Copy full order ID"
                        className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-0.5 font-mono transition-colors hover:bg-white/18 hover:text-cream"
                      >
                        <span>#{activeOrder.id.slice(0, 8)}</span>
                        {copiedId ? (
                          <Check className="h-3 w-3 text-emerald-300" />
                        ) : (
                          <Copy className="h-3 w-3 opacity-75" />
                        )}
                      </button>
                      <span className="tabular-nums">
                        {formatCompactTime(activeOrder.placed_at)}
                      </span>
                    </div>
                  </div>
                  <div className="shrink-0">
                    <StatusPill status={activeOrder.status} onDark />
                  </div>
                </div>
              </div>

              <div className="space-y-5 p-4 md:space-y-6 md:p-6">
                {/* Connected Icon Stepper */}
                {activeOrder.status === 'CANCELLED' ? (
                  <div className="flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-3 text-xs text-rose-900 md:px-4 md:py-3.5 md:text-sm">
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
                  <div className="relative pt-1">
                    {/* Background & active progress rail */}
                    <div
                      aria-hidden="true"
                      className="absolute left-[10%] right-[10%] top-[19px] h-[3px] rounded-full bg-cream-dark md:top-[21px]"
                    >
                      <div
                        className="h-full rounded-full bg-royal transition-[width] duration-500 ease-out"
                        style={{
                          width: `${Math.max(0, (currentStepIndex / (ORDER_STEPS.length - 1)) * 100)}%`,
                        }}
                      />
                    </div>

                    <div className="relative grid grid-cols-5 gap-1">
                      {ORDER_STEPS.map((step, idx) => {
                        const done = idx < currentStepIndex;
                        const current = idx === currentStepIndex;
                        const meta = STEP_META[step] ?? { label: formatStatus(step), icon: Package };
                        const Icon = meta.icon;
                        return (
                          <div key={step} className="flex flex-col items-center gap-1.5 text-center">
                            <span
                              className={`relative z-10 flex h-8 w-8 items-center justify-center rounded-full border-2 transition-colors duration-300 md:h-9 md:w-9 ${
                                current
                                  ? 'border-gold bg-plum text-gold shadow-sm ring-4 ring-gold/25'
                                  : done
                                    ? 'border-royal bg-royal text-cream'
                                    : 'border-plum/15 bg-surface text-plum/35'
                              }`}
                            >
                              <Icon className="h-3.5 w-3.5 md:h-4 md:w-4" />
                            </span>
                            <span
                              className={`text-[10px] font-semibold leading-tight sm:text-[11px] md:text-xs ${
                                current
                                  ? 'text-plum'
                                  : done
                                    ? 'text-royal'
                                    : 'text-plum/45'
                              }`}
                            >
                              {meta.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Meta */}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:gap-3">
                  <div className="flex items-start gap-2.5 rounded-xl border border-plum/10 bg-cream/55 px-3.5 py-2.5 text-xs text-plum/85 md:text-sm">
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-royal" />
                    <div className="min-w-0">
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-plum/50">
                        Delivery address
                      </span>
                      <span className="mt-0.5 block leading-snug">{activeOrder.delivery_address}</span>
                    </div>
                  </div>
                  <div className="flex items-start gap-2.5 rounded-xl border border-plum/10 bg-cream/55 px-3.5 py-2.5 text-xs tabular-nums text-plum/85 md:text-sm">
                    <Clock className="mt-0.5 h-4 w-4 shrink-0 text-royal" />
                    <div>
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-plum/50">
                        Estimated arrival
                      </span>
                      <span className="mt-0.5 block font-semibold text-plum">
                        {activeOrder.status === 'DELIVERED'
                          ? 'Delivered'
                          : activeOrder.status === 'CANCELLED'
                            ? 'Cancelled'
                            : `${activeOrder.eta_minutes} min`}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Items with dish thumbnails */}
                <div>
                  <h3 className="mb-2.5 text-[11px] font-bold uppercase tracking-wider text-plum/55">
                    Items ({activeOrder.items.reduce((sum, i) => sum + i.quantity, 0)})
                  </h3>
                  <ul className="divide-y divide-plum/10 rounded-xl border border-plum/10 bg-surface px-3 md:px-4">
                    {activeOrder.items.map((item) => {
                      const thumb = getDishImage(item.dish_id, item.dish_name);
                      return (
                        <li
                          key={item.dish_id}
                          className="flex items-center justify-between gap-3 py-2.5 md:py-3"
                        >
                          <div className="flex min-w-0 items-center gap-3">
                            <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-plum/12 bg-cream-dark shadow-xs">
                              {thumb ? (
                                <LazyPicture
                                  basePath={thumb}
                                  alt={item.dish_name}
                                  width={160}
                                  height={160}
                                  eager
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <div className="flex h-full w-full items-center justify-center">
                                  <UtensilsCrossed className="h-4 w-4 text-plum/30" />
                                </div>
                              )}
                              <span className="absolute bottom-0.5 left-0.5 flex items-center justify-center rounded-[4px] leading-none shadow-sm ring-1 ring-plum/15">
                                <VegIndicator type={item.veg_type} />
                              </span>
                            </div>
                            <div className="min-w-0">
                              <p className="truncate text-xs font-semibold text-plum sm:text-sm">
                                {item.dish_name}
                              </p>
                              <p className="mt-0.5 text-[11px] tabular-nums text-plum/60 sm:text-xs">
                                Qty {item.quantity} × {formatINR(item.unit_price_inr)}
                                {item.jain_friendly ? ' • Jain' : ''}
                              </p>
                            </div>
                          </div>
                          <span className="shrink-0 text-xs font-bold tabular-nums text-plum sm:text-sm">
                            {formatINR(item.line_total_inr)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>

                  <div className="mt-3 space-y-1.5 rounded-xl border border-plum/10 bg-cream/45 px-3.5 py-3 text-xs tabular-nums text-plum/80 md:px-4 md:text-sm">
                    <div className="flex justify-between">
                      <span>Subtotal</span>
                      <span className="font-medium text-plum">{formatINR(activeOrder.subtotal_inr)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Delivery fee</span>
                      <span className="font-medium text-plum">
                        {activeOrder.delivery_fee_inr === 0
                          ? 'Free'
                          : formatINR(activeOrder.delivery_fee_inr)}
                      </span>
                    </div>
                    {activeOrder.tax_inr > 0 && (
                      <div className="flex justify-between">
                        <span>Tax</span>
                        <span className="font-medium text-plum">{formatINR(activeOrder.tax_inr)}</span>
                      </div>
                    )}
                    <div className="flex justify-between border-t border-plum/12 pt-2 text-sm font-bold text-plum md:text-base">
                      <span>Total paid</span>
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
                        className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 text-xs font-semibold text-rose-900 transition-colors hover:bg-rose-100 md:h-10 md:gap-2 md:px-4 md:text-sm"
                      >
                        <Ban className="h-3.5 w-3.5 md:h-4 md:w-4" />
                        Cancel order
                      </button>
                    ) : (
                      <div className="space-y-2.5 rounded-xl border border-rose-200 bg-rose-50/70 p-3.5 md:space-y-3 md:p-4">
                        <input
                          type="text"
                          value={cancelReason}
                          onChange={(e) => setCancelReason(e.target.value)}
                          placeholder="Optional cancellation reason..."
                          aria-label="Cancellation reason"
                          className="tg-input min-h-[40px] w-full bg-surface px-3.5 py-2 text-sm"
                        />
                        <div className="flex gap-2 md:gap-2.5">
                          <button
                            type="button"
                            disabled={cancelling}
                            onClick={() => void handleCancel(activeOrder.id)}
                            className="h-9 rounded-xl bg-rose-700 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-rose-800 disabled:opacity-60 md:h-10 md:px-4 md:text-sm"
                          >
                            {cancelling ? 'Cancelling...' : 'Confirm cancel'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowCancelForm(false)}
                            className="h-9 rounded-xl border border-plum/18 bg-surface px-3.5 text-xs font-semibold text-plum transition-colors hover:bg-cream-dark/50 md:h-10 md:px-4 md:text-sm"
                          >
                            Keep order
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Connected Status History timeline */}
                <div className="border-t border-plum/10 pt-4">
                  <h3 className="mb-3 text-[11px] font-bold uppercase tracking-wider text-plum/55">
                    Status History
                  </h3>
                  <ol className="isolate flex flex-col">
                    {activeOrder.status_history.map((ev, idx) => {
                      const isLast = idx === activeOrder.status_history.length - 1;
                      const isCancelled = ev.to_status === 'CANCELLED';
                      return (
                        <li
                          key={idx}
                          className={`relative flex items-start gap-2.5 text-xs md:text-sm ${
                            isLast ? '' : 'pb-3'
                          }`}
                        >
                          {!isLast && (
                            <span
                              aria-hidden="true"
                              className="absolute bottom-0 left-[7.5px] top-[20px] w-0 border-l border-dotted border-plum/25"
                            />
                          )}
                          <span
                            className={`relative z-10 mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full ${
                              isCancelled
                                ? 'bg-rose-100 text-rose-700'
                                : 'bg-lavender/20 text-royal'
                            }`}
                          >
                            {isCancelled ? (
                              <Ban className="h-2.5 w-2.5" />
                            ) : (
                              <Check className="h-2.5 w-2.5 stroke-[3]" />
                            )}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <span className="font-semibold text-plum">
                                {formatStatus(ev.to_status)}
                              </span>
                              <span className="text-[11px] tabular-nums text-plum/55 md:text-xs">
                                {new Date(ev.created_at).toLocaleTimeString([], {
                                  hour: 'numeric',
                                  minute: '2-digit',
                                })}
                              </span>
                            </div>
                            {ev.note && (
                              <p className="mt-0.5 text-[11px] text-plum/65 md:text-xs">
                                {ev.note}
                              </p>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
