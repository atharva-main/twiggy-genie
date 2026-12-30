import { useEffect, useState } from 'react';

const BOOT_QUOTES = [
  'Double-checking diets, allergens, and secret spice levels…',
  'Waking up the Genie — no lamps were rubbed unfairly.',
  'Good biryani takes patience. Cold starts do too.',
  'Scanning open kitchens so you never crave a closed door.',
  'Verifying every rupee before a single order leaves the pot.',
  'Warming up the tawa and polishing the silver thali…',
];

const QUOTE_INTERVAL_MS = 3200;
const COLD_START_HINT_MS = 9000;

/**
 * Lightweight startup splash shown only while a stored auth token is verified.
 * Adds zero artificial delay — vanishes the moment the backend responds.
 */
export function BootSplash() {
  const [quoteIdx, setQuoteIdx] = useState(0);
  const [showColdHint, setShowColdHint] = useState(false);

  useEffect(() => {
    const rotateId = window.setInterval(() => {
      setQuoteIdx((i) => (i + 1) % BOOT_QUOTES.length);
    }, QUOTE_INTERVAL_MS);
    const hintId = window.setTimeout(() => {
      setShowColdHint(true);
    }, COLD_START_HINT_MS);
    return () => {
      window.clearInterval(rotateId);
      window.clearTimeout(hintId);
    };
  }, []);

  return (
    <div
      role="status"
      aria-live="polite"
      className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-food-watermark px-6 text-center text-plum"
    >
      {/* Subtle brand ambient glow behind medallion */}
      <div
        aria-hidden="true"
        className="pointer-events-none h-72 w-72 rounded-full opacity-60 blur-3xl"
        style={{
          position: 'absolute',
          background:
            'radial-gradient(circle, rgba(154,107,211,0.22) 0%, rgba(210,180,91,0.14) 55%, transparent 75%)',
        }}
      />

      <div className="relative z-10 flex max-w-sm flex-col items-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-plum p-3 shadow-lg shadow-plum/20 ring-4 ring-gold/25">
          <img
            src="/brand/svg/mark-on-dark.svg"
            alt="Twiggy Genie"
            width={64}
            height={64}
            className="h-full w-full object-contain"
          />
        </div>

        <h1 className="mt-4 text-lg font-bold tracking-tight">
          <span className="text-plum">Twiggy</span>{' '}
          <span className="text-royal">Genie</span>
        </h1>

        {/* Shimmer progress rail */}
        <div
          aria-hidden="true"
          className="mt-3.5 h-[3px] w-44 overflow-hidden rounded-full bg-plum/12"
        >
          <div className="animate-timeline-shimmer h-full w-1/2 rounded-full" />
        </div>

        {/* Rotating quote (fixed min-height prevents vertical jump as text swaps) */}
        <div className="mt-4 flex min-h-[40px] items-center justify-center">
          <p
            key={quoteIdx}
            className="animate-card-enter text-xs font-medium leading-relaxed text-plum/75 sm:text-sm"
          >
            {BOOT_QUOTES[quoteIdx]}
          </p>
        </div>

        {showColdHint && (
          <p className="animate-card-enter mt-2 rounded-full border border-gold/45 bg-gold/15 px-3 py-1 text-[11px] font-medium text-plum/75">
            Waking up the server — usually just a few more seconds.
          </p>
        )}
      </div>
    </div>
  );
}
