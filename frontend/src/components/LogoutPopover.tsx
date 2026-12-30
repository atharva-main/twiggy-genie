import { useEffect, useRef, useState } from 'react';
import { LogOut } from 'lucide-react';

interface LogoutPopoverProps {
  onConfirmLogout: () => void;
}

const EXIT_MS = 140;

/**
 * Anchored confirmation popover rendered directly below the header logout button
 * with a smooth fade/slide transition anchored to the caret tip.
 */
export function LogoutPopover({ onConfirmLogout }: LogoutPopoverProps) {
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number | null>(null);

  const visible = open || closing;

  function requestClose() {
    if (!open || closing) return;
    setClosing(true);
    setOpen(false);
    if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => {
      setClosing(false);
    }, EXIT_MS);
  }

  function toggle() {
    if (open) {
      requestClose();
    } else {
      if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
      setClosing(false);
      setOpen(true);
    }
  }

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        requestClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') requestClose();
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  });

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="Log out"
        title="Log out"
        className={`flex h-10 w-10 items-center justify-center rounded-xl transition-colors duration-150 active:scale-90 ${
          open
            ? 'bg-white/15 text-cream'
            : 'text-cream/75 hover:bg-white/10 hover:text-cream'
        }`}
      >
        <LogOut className="h-5 w-5" />
      </button>

      {visible && (
        <div
          role="alertdialog"
          aria-modal="false"
          aria-labelledby="logout-popover-title"
          className={`tg-popover-panel absolute -right-3.5 top-12 z-40 w-64 rounded-2xl bg-surface p-4 text-plum ${
            closing ? 'animate-popover-exit' : 'animate-popover-spring'
          }`}
        >
          {/* Seamless anti-aliased SVG caret centered on the 40px logout button (14 + 20 = 34px from right) */}
          <svg
            aria-hidden="true"
            viewBox="0 0 24 10"
            className="pointer-events-none absolute -top-[8px] right-[22px] z-10 h-[10px] w-6"
          >
            <rect x="0" y="7" width="24" height="1" fill="var(--color-plum)" />
            <path
              d="M0 8C4.5 8 7.2 5.2 9.8 2.6Q12 0.4 14.2 2.6C16.8 5.2 19.5 8 24 8L24 10L0 10Z"
              fill="var(--color-surface)"
            />
            <path
              d="M0 7.5C4.5 7.5 7.2 5.2 9.8 2.6Q12 0.4 14.2 2.6C16.8 5.2 19.5 7.5 24 7.5"
              fill="none"
              stroke="rgba(210, 180, 91, 0.36)"
              strokeWidth="1"
              strokeLinecap="butt"
              strokeLinejoin="round"
            />
          </svg>

          <p
            id="logout-popover-title"
            className="animate-popover-item text-sm font-bold text-plum"
            style={{ animationDelay: '40ms' }}
          >
            Log out?
          </p>
          <p
            className="animate-popover-item mt-1 text-xs leading-relaxed text-plum/70"
            style={{ animationDelay: '75ms' }}
          >
            You&apos;ll need to sign in again to access your cart, chats, and orders.
          </p>

          <div
            className="animate-popover-item mt-3.5 flex items-center justify-end gap-2"
            style={{ animationDelay: '105ms' }}
          >
            <button
              type="button"
              onClick={requestClose}
              className="rounded-xl border border-plum/20 bg-cream/60 px-3 py-1.5 text-xs font-semibold text-plum transition hover:bg-cream-dark/70 active:scale-95"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                requestClose();
                onConfirmLogout();
              }}
              className="rounded-xl bg-rose-700 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-rose-800 active:scale-95"
            >
              Log out
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
