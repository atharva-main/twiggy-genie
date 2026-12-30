import { useCallback, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { Package, Store } from 'lucide-react';
import type { Tab } from '../router';
import { GenieChatIcon } from './GenieChatIcon';

interface HeaderNavProps {
  activeTab: Tab;
  orderCount: number;
  onNavigate: (tab: Tab) => void;
}

const NAV_ITEMS: { id: Tab; href: string; label: string }[] = [
  { id: 'browse', href: '/', label: 'Browse' },
  { id: 'genie', href: '/genie', label: 'Genie' },
  { id: 'orders', href: '/orders', label: 'Orders' },
];

export function HeaderNav({ activeTab, orderCount, onNavigate }: HeaderNavProps) {
  const navRef = useRef<HTMLElement>(null);
  const itemRefs = useRef<Record<Tab, HTMLAnchorElement | null>>({
    browse: null,
    genie: null,
    orders: null,
  });
  const [pill, setPill] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });

  const measure = useCallback(() => {
    const el = itemRefs.current[activeTab];
    if (!el) return;
    setPill({
      left: el.offsetLeft,
      width: el.offsetWidth,
      ready: true,
    });
  }, [activeTab]);

  useLayoutEffect(() => {
    measure();
    const navEl = navRef.current;
    if (!navEl || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(navEl);
    return () => ro.disconnect();
  }, [measure, orderCount]);

  function handleClick(e: MouseEvent<HTMLAnchorElement>, tab: Tab) {
    // Allow native browser behavior for new-tab / modifier clicks
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
      return;
    }
    e.preventDefault();
    onNavigate(tab);
  }

  return (
    <nav
      ref={navRef}
      aria-label="Primary navigation"
      className="relative inline-flex h-10 shrink-0 items-center gap-0.5 rounded-xl bg-white/10 p-1 text-sm font-semibold lg:ml-2 lg:gap-1"
    >
      {/* Animated sliding active pill */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute bottom-1 top-1 rounded-lg bg-gold shadow-sm transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          pill.ready ? 'opacity-100' : 'opacity-0'
        }`}
        style={{
          transform: `translateX(${pill.left}px)`,
          width: `${pill.width}px`,
          left: 0,
        }}
      />

      {NAV_ITEMS.map((item) => {
        const active = activeTab === item.id;
        return (
          <a
            key={item.id}
            href={item.href}
            ref={(node) => {
              itemRefs.current[item.id] = node;
            }}
            onClick={(e) => handleClick(e, item.id)}
            aria-current={active ? 'page' : undefined}
            className={`relative z-10 inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 transition-colors duration-200 active:scale-[0.97] lg:gap-2 lg:px-3.5 ${
              active ? 'text-plum' : 'text-cream/85 hover:text-cream'
            }`}
          >
            {item.id === 'browse' && <Store className="h-4 w-4 shrink-0" />}
            {item.id === 'genie' && (
              <GenieChatIcon className={`h-4 w-4 shrink-0 ${active ? 'text-plum' : 'text-gold'}`} />
            )}
            {item.id === 'orders' && <Package className="h-4 w-4 shrink-0" />}
            {item.id === 'genie' ? (
              <span className="inline-flex items-center gap-1.5">
                <span className={!active ? 'genie-gradient-text' : undefined}>
                  {item.label}
                </span>
                <span
                  className={`inline-flex h-[18px] items-center justify-center rounded-full px-1.5 text-[10px] font-bold leading-none tracking-wide transition-colors duration-200 ${
                    active ? 'bg-plum text-gold' : 'bg-gold/25 text-gold'
                  }`}
                >
                  AI
                </span>
              </span>
            ) : (
              <span>{item.label}</span>
            )}
            {item.id === 'orders' && orderCount > 0 && (
              <span
                className={`inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5 text-[10px] font-bold leading-none tabular-nums transition-colors duration-200 ${
                  active ? 'bg-plum text-cream' : 'bg-white/20 text-cream'
                }`}
              >
                {orderCount}
              </span>
            )}
          </a>
        );
      })}
    </nav>
  );
}
