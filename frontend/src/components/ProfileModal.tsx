import { useEffect, useState, type FormEvent } from 'react';
import { UserRound, X } from 'lucide-react';
import { api } from '../api';
import { formatErrorMessage } from '../errors';
import { CITIES, DIETS, type Diet, type User } from '../types';
import { AllergenToggleGroup } from './Badges';

interface ProfileModalProps {
  open: boolean;
  user: User;
  onClose: () => void;
  onSaved: (updated: User) => void;
}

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
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-plum/60 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden="true"
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Dietary profile settings"
        className="relative z-10 w-full max-w-xl overflow-hidden rounded-3xl border border-plum/15 bg-surface shadow-2xl"
      >
        <div className="flex items-center justify-between bg-plum px-6 py-5 text-cream">
          <div className="flex items-center gap-3">
            <UserRound className="h-5 w-5 text-gold" />
            <div>
              <h2 className="text-lg font-bold">Profile & Safety Rules</h2>
              <p className="text-sm text-cream/75">
                {user.is_eval_user ? 'Isolated demo user' : user.email}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile"
            className="rounded-lg p-1.5 text-cream/80 hover:bg-white/10 hover:text-cream"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-5 px-6 py-6">
          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-900"
            >
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="prof-name" className="mb-1.5 block text-sm font-semibold text-plum">
                Name
              </label>
              <input
                id="prof-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border border-plum/20 bg-cream/40 px-3.5 py-2.5 text-sm text-plum focus:border-royal focus:bg-surface"
              />
            </div>

            <div>
              <label htmlFor="prof-city" className="mb-1.5 block text-sm font-semibold text-plum">
                City
              </label>
              <select
                id="prof-city"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full rounded-xl border border-plum/20 bg-cream/40 px-3.5 py-2.5 text-sm text-plum focus:border-royal focus:bg-surface"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="prof-addr" className="mb-1.5 block text-sm font-semibold text-plum">
                Delivery address
              </label>
              <input
                id="prof-addr"
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full rounded-xl border border-plum/20 bg-cream/40 px-3.5 py-2.5 text-sm text-plum focus:border-royal focus:bg-surface"
              />
            </div>

            <div>
              <label htmlFor="prof-budget" className="mb-1.5 block text-sm font-semibold text-plum">
                Default budget (INR)
              </label>
              <input
                id="prof-budget"
                type="number"
                min={1}
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
                placeholder="Blank to clear"
                className="w-full rounded-xl border border-plum/20 bg-cream/40 px-3.5 py-2.5 text-sm text-plum placeholder:text-plum/45 focus:border-royal focus:bg-surface"
              />
            </div>
          </div>

          <div>
            <span className="mb-2 block text-sm font-semibold text-plum">Diet</span>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {DIETS.map((d) => {
                const active = diet === d.value;
                return (
                  <button
                    key={d.value}
                    type="button"
                    onClick={() => setDiet(d.value)}
                    aria-pressed={active}
                    className={`rounded-xl border px-3 py-2.5 text-sm font-semibold transition ${
                      active
                        ? 'border-royal bg-royal text-cream shadow-sm'
                        : 'border-plum/15 bg-cream/40 text-plum hover:border-lavender'
                    }`}
                  >
                    {d.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <span className="mb-2 block text-sm font-semibold text-plum">
              Restricted allergens
            </span>
            <AllergenToggleGroup selected={allergens} onChange={setAllergens} />
          </div>

          <div className="flex justify-end gap-3 border-t border-plum/10 pt-5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-plum/20 bg-surface px-4 py-2.5 text-sm font-semibold text-plum hover:bg-cream-dark/60"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-royal px-5 py-2.5 text-sm font-semibold text-cream shadow-sm hover:bg-plum disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save profile'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
