import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { ShieldCheck, X } from 'lucide-react';
import { api } from '../api';
import { formatErrorMessage } from '../errors';
import { CITIES, DIETS, type Diet, type User } from '../types';
import { AllergenToggleGroup } from './Badges';
import { getInitials } from './MobileAvatarPopover';

interface ProfileModalProps {
  open: boolean;
  user: User;
  onClose: () => void;
  onSaved: (updated: User) => void;
}

/**
 * Cart-like profile manager: right-side sliding drawer on desktop (`>= 768px`)
 * and swipe-down-to-close bottom sheet on mobile (`< 768px`).
 */
export function ProfileModal({ open, user, onClose, onSaved }: ProfileModalProps) {
  const [name, setName] = useState(user.name);
  const [address, setAddress] = useState(user.address);
  const [city, setCity] = useState(user.city);
  const [diet, setDiet] = useState<Diet>(user.diet);
  const [allergens, setAllergens] = useState<string[]>(user.allergens);
  const [budget, setBudget] = useState(
    user.default_budget !== null ? String(user.default_budget) : '',
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [dragInteracted, setDragInteracted] = useState(false);
  const [dragDismissed, setDragDismissed] = useState(false);
  const dragStartYRef = useRef<number | null>(null);
  const dragStartTimeRef = useRef(0);
  const lastDragYRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    setName(user.name);
    setAddress(user.address);
    setCity(user.city);
    setDiet(user.diet);
    setAllergens(user.allergens);
    setBudget(user.default_budget !== null ? String(user.default_budget) : '');
    setError(null);
  }, [open, user]);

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

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setError(null);

    const parsedBudget = budget.trim() ? Number(budget.trim()) : null;
    if (parsedBudget !== null && (!Number.isFinite(parsedBudget) || parsedBudget <= 0)) {
      setError('Budget must be a positive number (INR) or blank.');
      return;
    }

    setSaving(true);
    try {
      const updated = await api.updateProfile({
        name: name.trim(),
        address: address.trim(),
        city,
        diet,
        allergens,
        default_budget: parsedBudget === null ? null : Math.round(parsedBudget),
      });
      onSaved(updated);
      onClose();
    } catch (err) {
      setError(formatErrorMessage(err, 'Failed to update profile.'));
    } finally {
      setSaving(false);
    }
  }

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
    <div className="fixed inset-0 z-50 flex items-end justify-center md:items-stretch md:justify-end">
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
        aria-label="Dietary profile settings"
        style={sheetStyle}
        className={`relative z-10 flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-surface shadow-2xl md:h-full md:max-h-none md:max-w-md md:rounded-none ${sheetAnimClass}`}
      >
        {/* Plum header matching CartDrawer + swipe-down handle on mobile */}
        <div
          onPointerDown={handleHeaderPointerDown}
          onPointerMove={handleHeaderPointerMove}
          onPointerUp={handleHeaderPointerEnd}
          onPointerCancel={handleHeaderPointerEnd}
          style={{
            backgroundImage:
              'radial-gradient(400px circle at 96% -20%, rgba(154,107,211,0.28), transparent 65%), radial-gradient(280px circle at 4% 120%, rgba(210,180,91,0.14), transparent 60%)',
          }}
          className="relative cursor-grab touch-none select-none rounded-t-3xl border-b border-gold/30 bg-plum px-4 pb-3.5 pt-2.5 text-cream active:cursor-grabbing md:cursor-auto md:touch-auto md:select-auto md:rounded-none md:px-6 md:py-5"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-gold/45 to-transparent"
          />

          <div aria-hidden="true" className="mb-2.5 flex justify-center md:hidden">
            <span className="h-1 w-10 rounded-full bg-white/30" />
          </div>

          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-gold/45 bg-gold/20 text-sm font-bold text-gold md:h-11 md:w-11">
                {getInitials(user.name, user.email)}
              </span>
              <div className="min-w-0">
                <h2 className="truncate text-base font-bold leading-tight md:text-lg md:leading-snug">
                  Profile &amp; Safety Rules
                </h2>
                <p className="mt-0.5 truncate text-xs text-gold/90 md:text-sm">
                  {user.is_eval_user ? 'Isolated demo user' : user.email}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close profile"
              className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl text-cream/80 transition-colors hover:bg-white/10 hover:text-cream md:flex"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <form onSubmit={handleSave} className="flex min-h-0 flex-1 flex-col">
          <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 md:space-y-5 md:px-6 md:py-5">
            {error && (
              <div
                role="alert"
                className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-900 md:px-4 md:py-3 md:text-sm"
              >
                {error}
              </div>
            )}

            {/* Personal & delivery fields */}
            <div className="space-y-3.5">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-plum/55">
                Account &amp; Delivery
              </span>

              <div>
                <label htmlFor="prof-name" className="mb-1.5 block text-xs font-semibold text-plum md:text-sm">
                  Name
                </label>
                <input
                  id="prof-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="tg-input min-h-[42px] w-full px-3.5 py-2 text-base md:min-h-[40px] md:text-sm"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="prof-city" className="mb-1.5 block text-xs font-semibold text-plum md:text-sm">
                    City
                  </label>
                  <select
                    id="prof-city"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="tg-select min-h-[42px] w-full py-2 pl-3.5 text-base font-medium md:min-h-[40px] md:text-sm"
                  >
                    {CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="prof-budget" className="mb-1.5 block text-xs font-semibold text-plum md:text-sm">
                    Budget (INR)
                  </label>
                  <input
                    id="prof-budget"
                    type="number"
                    min={1}
                    inputMode="numeric"
                    value={budget}
                    onChange={(e) => setBudget(e.target.value)}
                    placeholder="No limit"
                    className="tg-input min-h-[42px] w-full px-3.5 py-2 text-base tabular-nums md:min-h-[40px] md:text-sm"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="prof-addr" className="mb-1.5 block text-xs font-semibold text-plum md:text-sm">
                  Delivery address
                </label>
                <input
                  id="prof-addr"
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="tg-input min-h-[42px] w-full px-3.5 py-2 text-base md:min-h-[40px] md:text-sm"
                />
              </div>
            </div>

            {/* Diet & allergens (backend-enforced safety rules) */}
            <div className="space-y-3.5 border-t border-plum/10 pt-4">
              <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-royal">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-royal" />
                <span>Backend-enforced safety rules</span>
              </div>

              <div>
                <span className="mb-2 block text-xs font-semibold text-plum md:text-sm">Diet</span>
                <div className="grid grid-cols-2 gap-2">
                  {DIETS.map((d) => {
                    const active = diet === d.value;
                    return (
                      <button
                        key={d.value}
                        type="button"
                        onClick={() => setDiet(d.value)}
                        aria-pressed={active}
                        className={`min-h-[42px] rounded-xl border px-3 py-2 text-sm font-semibold transition-colors duration-150 md:min-h-[40px] ${
                          active
                            ? 'border-royal bg-royal text-cream shadow-sm'
                            : 'border-plum/15 bg-cream/40 text-plum hover:border-lavender hover:bg-cream/70'
                        }`}
                      >
                        {d.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <span className="mb-2 block text-xs font-semibold text-plum md:text-sm">
                  Restricted allergens
                </span>
                <AllergenToggleGroup selected={allergens} onChange={setAllergens} />
              </div>
            </div>
          </div>

          {/* Sticky footer matching CartDrawer */}
          <div className="flex items-center gap-2.5 border-t border-plum/15 bg-cream/60 px-4 pb-[calc(0.875rem+env(safe-area-inset-bottom))] pt-3 md:px-6 md:py-4">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] rounded-xl border border-plum/18 bg-surface px-4 py-2 text-sm font-semibold text-plum transition-colors hover:bg-cream-dark/60 md:min-h-[40px]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[42px] flex-1 rounded-xl bg-royal px-5 py-2 text-sm font-semibold text-cream shadow-md shadow-royal/20 transition-colors hover:bg-plum active:scale-[0.99] disabled:opacity-60 md:min-h-[40px]"
            >
              {saving ? 'Saving...' : 'Save profile'}
            </button>
          </div>
        </form>
      </aside>
    </div>
  );
}
