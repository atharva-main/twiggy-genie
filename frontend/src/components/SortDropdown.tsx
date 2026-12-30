import { useEffect, useRef, useState } from 'react';
import { ArrowUpDown, Check, ChevronDown } from 'lucide-react';

export interface SortDropdownOption<T extends string> {
  value: T;
  label: string;
  short: string;
}

interface SortDropdownProps<T extends string> {
  value: T;
  defaultValue: T;
  options: SortDropdownOption<T>[];
  ariaLabel: string;
  onChange: (next: T) => void;
  /** Icon-only trigger below `sm` (used inside tight single-line heading rows). */
  compactMobile?: boolean;
  /** Stretches trigger to fill available space below `sm`. */
  fullWidthMobile?: boolean;
  /** Horizontal alignment of the dropdown panel. */
  align?: 'left-mobile' | 'right';
  /** Background color behind the top caret so its mask matches the surrounding surface. */
  caretBg?: 'cream' | 'surface';
}

const EXIT_MS = 140;

export function SortDropdown<T extends string>({
  value,
  defaultValue,
  options,
  ariaLabel,
  onChange,
  compactMobile = false,
  fullWidthMobile = false,
  align = 'right',
  caretBg = 'cream',
}: SortDropdownProps<T>) {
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
    closeTimerRef.current = window.setTimeout(() => setClosing(false), EXIT_MS);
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
      if (!ref.current?.contains(e.target as Node)) requestClose();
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

  const current = options.find((o) => o.value === value) ?? options[0];
  const isCustom = value !== defaultValue;

  return (
    <div
      ref={ref}
      className={`relative shrink-0 ${fullWidthMobile ? 'min-w-0 flex-1 sm:flex-none' : ''}`}
    >
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={`${ariaLabel}: ${current.label}`}
        className={`inline-flex h-9 items-center gap-2 rounded-xl border text-xs font-semibold transition-colors duration-150 sm:text-[13px] md:h-10 md:px-3.5 ${
          compactMobile ? 'px-2.5 sm:px-3' : 'px-3'
        } ${
          fullWidthMobile ? 'w-full justify-between sm:w-auto sm:justify-start' : 'justify-center'
        } ${
          open
            ? 'border-royal bg-lavender/10 text-royal ring-2 ring-lavender/25'
            : isCustom
              ? 'border-royal/50 bg-lavender/10 text-royal hover:border-royal'
              : 'border-plum/18 bg-surface text-plum shadow-[var(--shadow-card)] hover:border-lavender hover:bg-cream/55'
        }`}
      >
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <ArrowUpDown
            className={`h-3.5 w-3.5 shrink-0 ${isCustom || open ? 'text-royal' : 'text-plum/55'}`}
          />
          <span className="hidden text-plum/60 sm:inline">Sort:</span>
          <span className={compactMobile ? 'hidden truncate sm:inline' : 'truncate'}>
            {current.short}
          </span>
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 transition-transform duration-150 ${
            compactMobile ? 'hidden sm:block' : ''
          } ${open ? 'rotate-180 text-royal' : 'text-plum/55'}`}
        />
      </button>

      {visible && (
        <div
          className={`absolute top-[46px] z-40 w-[200px] md:top-[50px] ${
            align === 'left-mobile' ? 'left-0 sm:left-auto sm:right-0' : 'right-0'
          } ${closing ? 'animate-popover-exit' : 'animate-popover-spring'}`}
        >
          {/* Seamless anti-aliased SVG caret matching the other popovers */}
          <svg
            aria-hidden="true"
            viewBox="0 0 24 10"
            className={`pointer-events-none absolute -top-[8px] z-10 h-[10px] w-6 ${
              align === 'left-mobile' ? 'left-8 sm:left-auto sm:right-8' : 'right-4 sm:right-8'
            }`}
          >
            <rect
              x="0"
              y="7"
              width="24"
              height="1"
              fill={caretBg === 'surface' ? 'var(--color-surface)' : 'var(--color-cream)'}
            />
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

          <div
            role="listbox"
            aria-label={ariaLabel}
            className="tg-popover-panel relative overflow-hidden rounded-2xl bg-surface p-1.5 text-plum"
          >
            {options.map((opt) => {
              const active = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    onChange(opt.value);
                    requestClose();
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-plum text-gold'
                      : 'text-plum/85 hover:bg-lavender/12 hover:text-royal'
                  }`}
                >
                  <span>{opt.label}</span>
                  {active && <Check className="h-3.5 w-3.5 shrink-0 text-gold" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
