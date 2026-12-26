import { useState, type FormEvent } from 'react';
import { Sparkles, ShieldCheck, ArrowRight } from 'lucide-react';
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
    <div className="flex min-h-screen items-center justify-center bg-cream px-4 py-12">
      <div className="w-full max-w-xl overflow-hidden rounded-3xl border border-plum/15 bg-surface shadow-xl shadow-plum/10">
        {/* Header */}
        <div className="bg-plum px-7 py-7 text-cream">
          <div className="flex items-center gap-3.5">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gold text-plum shadow-sm">
              <Sparkles className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight">Twiggy Genie</h1>
              <p className="mt-0.5 text-sm text-cream/75">
                Safe, rule-enforced food delivery
              </p>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-3 gap-1.5 rounded-xl bg-white/10 p-1 text-sm font-semibold">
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
                className={`rounded-lg px-3 py-2.5 transition ${
                  mode === tab.id
                    ? 'bg-gold text-plum shadow-sm'
                    : 'text-cream/85 hover:bg-white/10'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-5 px-7 py-7">
          {sessionMessage && (
            <div className="rounded-xl border border-gold/70 bg-gold/20 px-4 py-3 text-sm font-medium text-plum">
              {sessionMessage}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-900"
            >
              {error}
            </div>
          )}

          {mode === 'eval' && (
            <div className="flex items-start gap-3 rounded-xl border border-lavender/40 bg-lavender/10 px-4 py-3 text-sm text-plum/85">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-royal" />
              <p>
                Creates a fresh isolated user via{' '}
                <code className="rounded bg-cream px-1.5 py-0.5 font-mono text-xs">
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
                  className="w-full rounded-xl border border-plum/20 bg-cream/40 px-4 py-2.5 text-base text-plum placeholder:text-plum/40 focus:border-royal focus:bg-surface"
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
                  className="w-full rounded-xl border border-plum/20 bg-cream/40 px-4 py-2.5 text-base text-plum placeholder:text-plum/40 focus:border-royal focus:bg-surface"
                />
              </div>
            </>
          )}

          {mode === 'signup' && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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
                  className="w-full rounded-xl border border-plum/20 bg-cream/40 px-4 py-2.5 text-sm text-plum placeholder:text-plum/40 focus:border-royal focus:bg-surface"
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
                  className="w-full rounded-xl border border-plum/20 bg-cream/40 px-4 py-2.5 text-sm text-plum placeholder:text-plum/40 focus:border-royal focus:bg-surface"
                />
              </div>
            </div>
          )}

          {(mode === 'signup' || mode === 'eval') && (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="auth-city" className="mb-1.5 block text-sm font-semibold text-plum">
                    City
                  </label>
                  <select
                    id="auth-city"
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
                    className="w-full rounded-xl border border-plum/20 bg-cream/40 px-4 py-2.5 text-sm text-plum placeholder:text-plum/40 focus:border-royal focus:bg-surface"
                  />
                </div>
              </div>

              <div>
                <span className="mb-2 block text-sm font-semibold text-plum">Diet</span>
                <div className="grid grid-cols-2 gap-2.5">
                  {DIETS.map((d) => {
                    const active = diet === d.value;
                    return (
                      <button
                        key={d.value}
                        type="button"
                        onClick={() => setDiet(d.value)}
                        aria-pressed={active}
                        className={`rounded-xl border px-3.5 py-2.5 text-left transition ${
                          active
                            ? 'border-royal bg-royal text-cream shadow-sm'
                            : 'border-plum/15 bg-cream/40 text-plum hover:border-lavender'
                        }`}
                      >
                        <div className="text-sm font-semibold">{d.label}</div>
                        <div
                          className={`text-xs ${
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
                <span className="mb-2 block text-sm font-semibold text-plum">
                  Allergens to block
                </span>
                <AllergenToggleGroup selected={allergens} onChange={setAllergens} />
              </div>
            </>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-royal px-5 py-3.5 text-base font-semibold text-cream shadow-md shadow-royal/20 transition hover:bg-plum disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting
              ? 'Please wait...'
              : mode === 'eval'
                ? 'Start as Demo User'
                : mode === 'signup'
                  ? 'Create Account'
                  : 'Sign In'}
            {!submitting && <ArrowRight className="h-5 w-5" />}
          </button>
        </form>
      </div>
    </div>
  );
}
