import { useEffect, useRef, useState } from 'react';
import { LogOut, Pencil, UserRound } from 'lucide-react';
import type { Diet, User } from '../types';
import { DietBadge, formatAllergen, formatINR } from './Badges';

interface MobileAvatarPopoverProps {
  user: User;
  onEditProfile: () => void;
  onConfirmLogout: () => void;
}

const EXIT_MS = 140;

function dietMeta(diet: Diet): { ring: string; dot: string; label: string } {
  switch (diet) {
    case 'veg':
      return { ring: 'ring-emerald-400', dot: 'bg-emerald-500', label: 'Vegetarian' };
    case 'jain':
      return { ring: 'ring-gold', dot: 'bg-gold', label: 'Jain' };
    case 'eggetarian':
      return { ring: 'ring-amber-400', dot: 'bg-amber-500', label: 'Eggetarian' };
    case 'nonveg':
      return { ring: 'ring-rose-400', dot: 'bg-rose-500', label: 'Non-Veg' };
  }
}

export function getInitials(name: string | undefined, email: string | null): string {
  const source = (name || email || 'U').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

/**
 * Mobile profile avatar + anchored popover (matching Logout/Location/ChatHistory carets)
 * containing profile summary, veg/diet text, edit profile trigger, and two-step logout.
 */
export function MobileAvatarPopover({
  user,
  onEditProfile,
  onConfirmLogout,
}: MobileAvatarPopoverProps) {
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [confirmingLogout, setConfirmingLogout] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number | null>(null);

  const visible = open || closing;
  const meta = dietMeta(user.diet);
  const initials = getInitials(user.name, user.email);

  function requestClose() {
    if (!open || closing) return;
    setClosing(true);
    setOpen(false);
    setConfirmingLogout(false);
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
      setConfirmingLogout(false);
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
        aria-label={`Profile menu (${meta.label})`}
        className={`relative flex h-11 w-11 items-center justify-center rounded-full bg-white/15 text-sm font-bold text-cream ring-2 transition active:scale-95 ${
          meta.ring
        } ${open ? 'bg-white/25' : 'hover:bg-white/20'}`}
      >
        {initials ? (
          <span>{initials}</span>
        ) : (
          <UserRound className="h-5 w-5 text-gold" />
        )}
        <span
          aria-hidden="true"
          className={`absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full border-2 border-plum ${meta.dot}`}
        />
      </button>

      {visible && (
        <div
          role="dialog"
          aria-label="Profile and account"
          className={`absolute right-0 top-[52px] z-50 w-[min(288px,calc(100vw-24px))] ${
            closing ? 'animate-popover-exit' : 'animate-popover-spring'
          }`}
        >
          {/* Seamless anti-aliased SVG caret aligned under the avatar */}
          <svg
            aria-hidden="true"
            viewBox="0 0 24 10"
            className="pointer-events-none absolute -top-[8px] right-2.5 z-10 h-[10px] w-6"
          >
            <rect x="0" y="7" width="24" height="3" fill="var(--color-plum)" />
            <path
              d="M0 7.5C4.5 7.5 7.2 5.2 9.8 2.6Q12 0.4 14.2 2.6C16.8 5.2 19.5 7.5 24 7.5L24 10L0 10Z"
              fill="var(--color-plum)"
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

          <div className="tg-popover-panel relative overflow-hidden rounded-2xl bg-surface text-plum">
            <div className="border-b border-gold/30 bg-plum px-4 py-3 text-cream">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-cream">
                    {user.name || 'Profile'}
                  </p>
                  <p className="truncate text-xs text-cream/70">
                    {user.is_eval_user ? 'Demo account' : user.email ?? ''}
                  </p>
                </div>
                <DietBadge diet={user.diet} />
              </div>
            </div>

            <div className="space-y-3 p-3.5 text-xs">
              <div className="space-y-1.5 rounded-xl border border-plum/10 bg-cream/55 px-3 py-2.5 text-plum/85">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-plum/60">Diet</span>
                  <span className="font-semibold text-plum">{meta.label}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-plum/60">City</span>
                  <span className="font-semibold text-plum">{user.city}</span>
                </div>
                <div className="flex items-start justify-between gap-2">
                  <span className="shrink-0 text-plum/60">Allergens</span>
                  <span className="text-right font-semibold text-plum">
                    {user.allergens.length > 0
                      ? user.allergens.map(formatAllergen).join(', ')
                      : 'None'}
                  </span>
                </div>
                {user.default_budget !== null && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-plum/60">Budget</span>
                    <span className="font-semibold tabular-nums text-plum">
                      {formatINR(user.default_budget)}
                    </span>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  requestClose();
                  onEditProfile();
                }}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-plum/20 bg-surface px-3.5 py-2.5 text-sm font-semibold text-plum transition hover:border-lavender hover:bg-lavender/10 active:scale-[0.98]"
              >
                <Pencil className="h-4 w-4 text-royal" />
                Edit profile
              </button>

              {confirmingLogout ? (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-2.5">
                  <p className="text-xs font-semibold text-rose-900">Log out of your account?</p>
                  <div className="mt-2 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmingLogout(false)}
                      className="min-h-[44px] flex-1 rounded-xl border border-plum/20 bg-surface px-3 text-sm font-semibold text-plum"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        requestClose();
                        onConfirmLogout();
                      }}
                      className="min-h-[44px] flex-1 rounded-xl bg-rose-700 px-3 text-sm font-semibold text-white"
                    >
                      Log out
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmingLogout(true)}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm font-semibold text-rose-800 transition hover:bg-rose-100 active:scale-[0.98]"
                >
                  <LogOut className="h-4 w-4" />
                  Log out
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
