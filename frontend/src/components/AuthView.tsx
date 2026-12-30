import { useState, type FormEvent } from 'react';
import { ShieldCheck, ArrowRight } from 'lucide-react';
import { api } from '../api';
import { formatErrorMessage } from '../errors';
import { CITIES, DIETS, type Diet, type User } from '../types';
import { AllergenToggleGroup } from './Badges';

type AuthMode = 'login' | 'signup' | 'eval';

interface AuthViewProps {
  onAuthenticated: (token: string, user: User) => void;
  sessionMessage?: string | null;
}

export function AuthView({ onAuthenticated, sessionMessage }: AuthViewProps) {
  const [mode, setMode] = useState<AuthMode>('eval');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState<string>('Bengaluru');
  const [diet, setDiet] = useState<Diet>('veg');
  const [allergens, setAllergens] = useState<string[]>([]);
  const [budget, setBudget] = useState('500');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const parsedBudget = budget.trim() ? Number(budget.trim()) : undefined;
      if (parsedBudget !== undefined && (!Number.isFinite(parsedBudget) || parsedBudget <= 0)) {
        setError('Budget must be a positive number (INR).');
        setSubmitting(false);
        return;
      }

      if (mode === 'login') {
        const res = await api.login(email, password);
        onAuthenticated(res.token, res.user);
      } else if (mode === 'signup') {
        const res = await api.signup({
          email,
          password,
          name: name.trim() || undefined,
          address: address.trim() || undefined,
          city,
          diet,
          allergens,
          default_budget: parsedBudget ? Math.round(parsedBudget) : undefined,
        });
        onAuthenticated(res.token, res.user);
      } else {
        const { token } = await api.createEvalToken({
          diet,
          allergens,
          city,
          budget: parsedBudget ? Math.round(parsedBudget) : undefined,
        });
        const user = await api.getProfile(token);
        onAuthenticated(token, user);
      }
    } catch (err) {
      setError(formatErrorMessage(err, 'Something went wrong. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-food-watermark px-4 py-6 sm:py-8">
      <div className="w-full max-w-xl overflow-hidden rounded-3xl border border-plum/12 bg-surface shadow-[0_18px_45px_-18px_rgba(42,18,54,0.2)]">
        {/* Header */}
        <div className="border-b border-gold/30 bg-plum px-5 py-5 text-cream sm:px-7 sm:py-6">
          <div className="flex flex-col items-start gap-1.5">
            <h1 className="sr-only">Twiggy Genie — Food Delivery</h1>
            <img
              src="/brand/svg/logo-horizontal-on-dark.svg"
              alt="Twiggy Genie"
              width={617}
              height={152}
              className="h-10 w-auto sm:h-11"
            />
            <p className="text-xs text-cream/75 sm:text-sm">
              Safe, rule-enforced food delivery
            </p>
          </div>

          <div className="mt-5 grid grid-cols-3 gap-1 rounded-xl bg-white/10 p-1 text-xs font-semibold sm:gap-1.5 sm:text-sm">
            {(
              [
                { id: 'eval', label: 'Demo User' },
                { id: 'login', label: 'Login' },
                { id: 'signup', label: 'Sign Up' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setMode(tab.id);
                  setError(null);
                }}
                className={`whitespace-nowrap rounded-lg px-2 py-2 transition-colors duration-150 sm:px-3 ${
                  mode === tab.id
                    ? 'bg-gold text-plum shadow-sm'
                    : 'text-cream/85 hover:bg-white/10 hover:text-cream'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-4 px-5 py-5 sm:px-7 sm:py-6">
          {sessionMessage && (
            <div className="rounded-xl border border-gold/65 bg-gold/18 px-3.5 py-2.5 text-[13px] font-medium leading-snug text-plum sm:text-sm">
              {sessionMessage}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-[13px] font-medium leading-snug text-rose-900 sm:text-sm"
            >
              {error}
            </div>
          )}

          {mode === 'eval' && (
            <div className="flex items-start gap-2.5 rounded-xl border border-lavender/35 bg-lavender/[0.09] px-3.5 py-2.5 text-[13px] leading-snug text-plum/85">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-royal" />
              <p>
                Creates a fresh isolated user via{' '}
                <code className="whitespace-nowrap rounded border border-plum/10 bg-surface px-1.5 py-0.5 font-mono text-[11px] text-royal">
                  POST /api/eval/token
                </code>{' '}
                with your chosen diet, allergens, city, and budget.
              </p>
            </div>
          )}

          {(mode === 'login' || mode === 'signup') && (
            <>
              <div>
                <label htmlFor="auth-email" className="mb-1.5 block text-sm font-semibold text-plum">
                  Email
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="tg-input min-h-[42px] w-full px-3.5 py-2 text-base sm:text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="auth-password"
                  className="mb-1.5 block text-sm font-semibold text-plum"
                >
                  Password
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={mode === 'signup' ? 8 : undefined}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'signup' ? 'At least 8 characters' : 'Your password'}
                  className="tg-input min-h-[42px] w-full px-3.5 py-2 text-base sm:text-sm"
                />
              </div>
            </>
          )}

          {mode === 'signup' && (
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:gap-4">
              <div>
                <label htmlFor="auth-name" className="mb-1.5 block text-sm font-semibold text-plum">
                  Name (optional)
                </label>
                <input
                  id="auth-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Your name"
                  className="tg-input min-h-[42px] w-full px-3.5 py-2 text-base sm:text-sm"
                />
              </div>
              <div>
                <label
                  htmlFor="auth-address"
                  className="mb-1.5 block text-sm font-semibold text-plum"
                >
                  Delivery address (optional)
                </label>
                <input
                  id="auth-address"
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="12 MG Road"
                  className="tg-input min-h-[42px] w-full px-3.5 py-2 text-base sm:text-sm"
                />
              </div>
            </div>
          )}

          {(mode === 'signup' || mode === 'eval') && (
            <>
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:gap-4">
                <div>
                  <label htmlFor="auth-city" className="mb-1.5 block text-sm font-semibold text-plum">
                    City
                  </label>
                  <select
                    id="auth-city"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="tg-select min-h-[42px] w-full pl-3.5 py-2 text-base font-medium sm:text-sm"
                  >
                    {CITIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="auth-budget"
                    className="mb-1.5 block text-sm font-semibold text-plum"
                  >
                    Default budget (INR)
                  </label>
                  <input
                    id="auth-budget"
                    type="number"
                    min={1}
                    value={budget}
                    onChange={(e) => setBudget(e.target.value)}
                    placeholder="Optional"
                    className="tg-input min-h-[42px] w-full px-3.5 py-2 text-base tabular-nums sm:text-sm"
                  />
                </div>
              </div>

              <div>
                <span className="mb-1.5 block text-sm font-semibold text-plum">Diet</span>
                <div className="grid grid-cols-2 gap-2.5">
                  {DIETS.map((d) => {
                    const active = diet === d.value;
                    return (
                      <button
                        key={d.value}
                        type="button"
                        onClick={() => setDiet(d.value)}
                        aria-pressed={active}
                        className={`flex h-full flex-col justify-start rounded-xl border px-3 py-2 text-left transition-colors duration-150 sm:px-3.5 sm:py-2.5 ${
                          active
                            ? 'border-royal bg-royal text-cream shadow-sm'
                            : 'border-plum/15 bg-cream/40 text-plum hover:border-lavender hover:bg-cream/70'
                        }`}
                      >
                        <div className="text-[13px] font-semibold leading-snug sm:text-sm">
                          {d.label}
                        </div>
                        <div
                          className={`mt-0.5 text-[11px] leading-snug sm:text-xs ${
                            active ? 'text-cream/80' : 'text-plum/60'
                          }`}
                        >
                          {d.hint}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <span className="mb-1.5 block text-sm font-semibold text-plum">
                  Allergens to block
                </span>
                <AllergenToggleGroup selected={allergens} onChange={setAllergens} />
              </div>
            </>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="mt-1 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-royal px-5 py-2.5 text-sm font-semibold text-cream shadow-md shadow-royal/20 transition-colors duration-150 hover:bg-plum active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 sm:text-[15px]"
          >
            {submitting
              ? 'Please wait...'
              : mode === 'eval'
                ? 'Start as Demo User'
                : mode === 'signup'
                  ? 'Create Account'
                  : 'Sign In'}
            {!submitting && <ArrowRight className="h-4 w-4 sm:h-[18px] sm:w-[18px]" />}
          </button>
        </form>
      </div>
    </div>
  );
}
