import type { MouseEvent } from 'react';
import { Package, Store } from 'lucide-react';
import type { Tab } from '../router';
import { GenieChatIcon } from './GenieChatIcon';

interface MobileBottomNavProps {
  activeTab: Tab;
  orderCount: number;
  onNavigate: (tab: Tab) => void;
}

const NAV_ITEMS: { id: Tab; href: string; label: string }[] = [
  { id: 'browse', href: '/', label: 'Browse' },
  { id: 'genie', href: '/genie', label: 'Genie' },
  { id: 'orders', href: '/orders', label: 'Orders' },
];

export function MobileBottomNav({ activeTab, orderCount, onNavigate }: MobileBottomNavProps) {
  function handleClick(e: MouseEvent<HTMLAnchorElement>, tab: Tab) {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
      return;
    }
    e.preventDefault();
    onNavigate(tab);
  }

  return (
    <nav
      aria-label="Mobile navigation"
      className="relative z-20 shrink-0 border-t border-gold/30 bg-plum pb-[env(safe-area-inset-bottom)] text-cream md:hidden"
    >
      <div className="grid grid-cols-3">
        {NAV_ITEMS.map((item) => {
          const active = activeTab === item.id;
          return (
            <a
              key={item.id}
              href={item.href}
              onClick={(e) => handleClick(e, item.id)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex min-h-[56px] flex-col items-center justify-center gap-1 px-2 py-2 text-xs font-semibold transition-colors active:scale-[0.97] ${
                active ? 'bg-white/10 text-gold' : 'text-cream/75 hover:text-cream'
              }`}
            >
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute left-4 right-4 top-0 h-[3px] rounded-b-full bg-gold"
                />
              )}

              <span className="relative inline-flex items-center justify-center">
                {item.id === 'browse' && <Store className="h-5 w-5" />}
                {item.id === 'genie' && (
                  <GenieChatIcon className={`h-5 w-5 ${active ? 'text-gold' : 'text-gold/85'}`} />
                )}
                {item.id === 'orders' && <Package className="h-5 w-5" />}

                {item.id === 'genie' && (
                  <span
                    className={`absolute -right-[22px] -top-1 rounded-full px-1 py-0.5 text-[8px] font-bold leading-none ${
                      active ? 'bg-gold text-plum' : 'bg-gold/25 text-gold'
                    }`}
                  >
                    AI
                  </span>
                )}

                {item.id === 'orders' && orderCount > 0 && (
                  <span
                    className={`absolute -right-3.5 -top-1.5 inline-flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-bold leading-none tabular-nums ${
                      active ? 'bg-gold text-plum' : 'bg-white/25 text-cream'
                    }`}
                  >
                    {orderCount}
                  </span>
                )}
              </span>

              <span
                className={item.id === 'genie' && !active ? 'genie-gradient-text' : undefined}
              >
                {item.label}
              </span>
            </a>
          );
        })}
      </div>
    </nav>
  );
}
