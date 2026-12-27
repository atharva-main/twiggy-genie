import { useEffect, useRef, useState } from 'react';
import { ChevronUp, ShoppingBag } from 'lucide-react';
import type { CartView } from '../types';
import { formatINR } from './Badges';

interface MobileCartBarProps {
  cart: CartView | null;
  onOpen: () => void;
}

interface RollingTextProps {
  value: number;
  format?: (n: number) => string;
}

function RollingText({ value, format = String }: RollingTextProps) {
  const [state, setState] = useState<{
    current: number;
    prev: number | null;
    dir: 'up' | 'down';
    tick: number;
  }>({ current: value, prev: null, dir: 'up', tick: 0 });
  const clearTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setState((s) => {
      if (value === s.current) return s;
      return {
        current: value,
        prev: s.current,
        dir: value > s.current ? 'up' : 'down',
        tick: s.tick + 1,
      };
    });
  }, [value]);

  useEffect(() => {
    if (state.prev === null) return;
    if (clearTimerRef.current) window.clearTimeout(clearTimerRef.current);
    clearTimerRef.current = window.setTimeout(() => {
      setState((s) => ({ ...s, prev: null }));
    }, 260);
    return () => {
      if (clearTimerRef.current) window.clearTimeout(clearTimerRef.current);
    };
  }, [state.prev, state.tick]);

  const outClass = state.dir === 'up' ? 'animate-roll-out-up' : 'animate-roll-out-down';
  const inClass = state.dir === 'up' ? 'animate-roll-in-up' : 'animate-roll-in-down';

  return (
    <span className="inline-grid overflow-hidden align-bottom tabular-nums leading-tight">
      {state.prev !== null && (
        <span
          key={`out-${state.tick}`}
          aria-hidden="true"
          className={`col-start-1 row-start-1 ${outClass}`}
        >
          {format(state.prev)}
        </span>
      )}
      <span
        key={state.prev !== null ? `in-${state.tick}` : 'rest'}
        className={`col-start-1 row-start-1 ${state.prev !== null ? inClass : ''}`}
      >
        {format(state.current)}
      </span>
    </span>
  );
}

export function MobileCartBar({ cart, onOpen }: MobileCartBarProps) {
  const hasItems = Boolean(cart && cart.items.length > 0);
  const [displayCart, setDisplayCart] = useState<CartView | null>(() =>
    hasItems ? cart : null,
  );

  // Keep the last non-empty cart visible while the bar slides back down.
  useEffect(() => {
    if (hasItems && cart) {
      setDisplayCart(cart);
    }
  }, [hasItems, cart]);

  const activeCart = hasItems ? cart : displayCart;
  const count = activeCart
    ? activeCart.items.reduce((sum, item) => sum + item.quantity, 0)
    : 0;

  return (
    <div
      aria-hidden={!hasItems}
      className={`relative z-10 grid shrink-0 transition-[grid-template-rows,opacity] duration-[260ms] motion-reduce:transition-none md:hidden ${
        hasItems
          ? 'grid-rows-[1fr] opacity-100 ease-[cubic-bezier(0.22,1,0.36,1)]'
          : 'pointer-events-none grid-rows-[0fr] opacity-0 ease-[cubic-bezier(0.4,0,1,1)]'
      }`}
    >
      <div className="overflow-hidden">
        {activeCart && (
          <div
            className={`border-t border-gold/40 bg-royal px-3 py-1.5 text-cream shadow-[0_-6px_18px_-8px_rgba(42,18,54,0.4)] transition-transform duration-[260ms] motion-reduce:transition-none ${
              hasItems
                ? 'translate-y-0 ease-[cubic-bezier(0.22,1,0.36,1)]'
                : 'translate-y-full ease-[cubic-bezier(0.4,0,1,1)]'
            }`}
          >
            <button
              type="button"
              tabIndex={hasItems ? undefined : -1}
              onClick={onOpen}
              aria-label={`Open cart: ${count} item${count === 1 ? '' : 's'}, ${formatINR(activeCart.total_inr)}`}
              className="flex min-h-[38px] w-full items-center justify-between gap-2.5 rounded-lg px-0.5 text-left transition active:scale-[0.99]"
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/15 text-gold">
                  <ShoppingBag className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1 text-xs font-bold leading-tight">
                    <span>
                      <RollingText value={count} /> item{count === 1 ? '' : 's'}
                    </span>
                    <span className="text-cream/50">•</span>
                    <span className="text-gold">
                      <RollingText value={activeCart.total_inr} format={formatINR} />
                    </span>
                  </div>
                  {activeCart.restaurant && (
                    <p className="truncate text-[11px] leading-tight text-cream/80">
                      {activeCart.restaurant.name}
                    </p>
                  )}
                </div>
              </div>

              <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-gold px-2.5 py-1 text-[11px] font-bold leading-none text-plum">
                View
                <ChevronUp className="h-3 w-3" />
              </span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
