import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, MapPin } from 'lucide-react';
import { api } from '../api';
import { formatErrorMessage } from '../errors';
import { activePresetForUser, presetsForCity, type PresetLocation } from '../locations';
import { CITIES, type User } from '../types';

interface LocationPopoverProps {
  user: User;
  align?: 'left' | 'right';
  compact?: boolean;
  onUpdated: (updated: User, preset: PresetLocation) => void;
  onError: (msg: string) => void;
}

const EXIT_MS = 140;

export function LocationPopover({
  user,
  align = 'right',
  compact = false,
  onUpdated,
  onError,
}: LocationPopoverProps) {
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [selectedCity, setSelectedCity] = useState<string>(user.city);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [compactPos, setCompactPos] = useState<{ top: number; left: number; caretLeft: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const closeTimerRef = useRef<number | null>(null);

  const visible = open || closing;

  const activePreset = activePresetForUser(user);
  const buttonLabel = activePreset ? activePreset.label : user.city;

  function computeCompactPos() {
    if (!compact || !buttonRef.current) return null;
    const rect = buttonRef.current.getBoundingClientRect();
    const edgePad = 12;
    const popoverWidth = Math.min(360, window.innerWidth - edgePad * 2);
    const left = align === 'left' ? edgePad : Math.max(edgePad, window.innerWidth - edgePad - popoverWidth);
    const top = Math.round(rect.bottom + 12);
    const triggerCenter = rect.left + Math.min(rect.width, 180) / 2;
    const caretLeft = Math.round(
      Math.max(24, Math.min(popoverWidth - 24, triggerCenter - left)),
    );
    return { top, left, caretLeft };
  }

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
      if (compact) {
        setCompactPos(computeCompactPos());
      }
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
    if (open) {
      setSelectedCity(user.city);
    }
  }, [open, user.city]);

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
    const onResize = () => {
      if (compact) {
        setCompactPos(computeCompactPos());
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    if (compact) {
      window.addEventListener('resize', onResize);
    }
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      if (compact) {
        window.removeEventListener('resize', onResize);
      }
    };
  });

  async function selectPreset(preset: PresetLocation) {
    setSavingId(preset.id);
    try {
      const updated = await api.updateProfile({
        city: preset.city,
        address: preset.address,
        lat: preset.lat,
        lng: preset.lng,
      });
      onUpdated(updated, preset);
      requestClose();
    } catch (err) {
      onError(formatErrorMessage(err, 'Could not update delivery location.'));
    } finally {
      setSavingId(null);
    }
  }

  const cityPresets = presetsForCity(selectedCity);

  return (
    <div ref={ref} className={`relative max-w-full ${compact ? 'flex' : ''}`}>
      <button
        ref={buttonRef}
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-label="Change delivery location"
        title={`${user.address} — click to switch sample location`}
        className={
          compact
            ? `relative mt-0.5 inline-flex max-w-full items-center gap-1 rounded-sm bg-transparent p-0 text-xs font-medium leading-tight transition after:absolute after:-bottom-2.5 after:-left-2 after:-right-2 after:-top-0.5 after:content-[''] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-gold/70 ${
                open ? 'text-cream' : 'text-cream/80 hover:text-cream'
              }`
            : `inline-flex h-10 items-center gap-1.5 rounded-xl border px-3 text-sm font-semibold transition-colors duration-150 ${
                open
                  ? 'border-gold bg-white/15 text-cream'
                  : 'border-white/15 bg-white/10 text-cream hover:border-white/25 hover:bg-white/15'
              }`
        }
      >
        {!compact && <MapPin className="h-4 w-4 shrink-0 text-gold" />}
        <span className={compact ? 'max-w-[190px] truncate' : 'max-w-[120px] truncate'}>
          {buttonLabel}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-cream/75 transition ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {visible && (
        <div
          role="dialog"
          aria-label="Choose sample delivery location"
          style={
            compact && compactPos
              ? { top: `${compactPos.top}px`, left: `${compactPos.left}px` }
              : undefined
          }
          className={`${compact ? 'fixed w-[min(360px,calc(100vw-24px))]' : 'absolute top-12 w-[min(320px,calc(100vw-24px))] sm:w-[360px]'} z-50 ${
            align === 'left'
              ? `${compact ? '' : 'left-0 '} ${closing ? 'animate-popover-exit-left' : 'animate-popover-spring-left'}`
              : `${compact ? '' : 'right-0 '} ${closing ? 'animate-popover-exit' : 'animate-popover-spring'}`
          }`}
        >
          {/* Smooth anti-aliased SVG caret matching LogoutPopover & ChatHistoryPopover */}
          <svg
            aria-hidden="true"
            viewBox="0 0 24 12"
            style={
              compact && compactPos
                ? { left: `${compactPos.caretLeft - 12}px` }
                : undefined
            }
            className={`pointer-events-none absolute -top-[10px] z-10 h-[12px] w-6 overflow-visible ${
              compact && compactPos ? '' : align === 'left' ? 'left-6' : 'right-6'
            }`}
          >
            <path
              d="M0 10C4.5 10 7 6.5 9.8 2.6Q12 -0.2 14.2 2.6C17 6.5 19.5 10 24 10"
              fill="none"
              stroke="rgba(210, 180, 91, 0.36)"
              strokeWidth="2"
              strokeLinecap="butt"
              strokeLinejoin="round"
            />
            <path
              d="M0 10C4.5 10 7 6.5 9.8 2.6Q12 -0.2 14.2 2.6C17 6.5 19.5 10 24 10L24 12L0 12Z"
              fill="var(--color-plum)"
            />
          </svg>

          <div className="tg-popover-panel relative overflow-hidden rounded-2xl bg-surface text-plum">
            <div className="border-b border-gold/30 bg-plum px-4 py-3 text-cream">
              <div
                className="animate-popover-item flex items-center gap-2 text-sm font-bold"
                style={{ animationDelay: '35ms' }}
              >
                <MapPin className="h-4 w-4 text-gold" />
                Sample Delivery Area
              </div>
              <p
                className="animate-popover-item mt-0.5 text-xs text-cream/75"
                style={{ animationDelay: '65ms' }}
              >
                Pick a preset neighborhood to recalculate closest spots &amp; ETAs.
              </p>
            </div>

            <div className="space-y-3 p-3.5">
            <div className="flex flex-wrap gap-1.5">
              {CITIES.map((city) => {
                const active = selectedCity === city;
                return (
                  <button
                    key={city}
                    type="button"
                    onClick={() => setSelectedCity(city)}
                    className={`rounded-full border px-2.5 py-1 text-xs font-semibold transition ${
                      compact ? 'min-h-[36px] px-3' : ''
                    } ${
                      active
                        ? 'border-royal bg-royal text-cream'
                        : 'border-plum/15 bg-cream/60 text-plum/80 hover:border-lavender'
                    }`}
                  >
                    {city}
                  </button>
                );
              })}
            </div>

            <ul className="space-y-1.5">
              {cityPresets.map((preset) => {
                const isCurrent = activePreset?.id === preset.id;
                const isSaving = savingId === preset.id;
                return (
                  <li key={preset.id}>
                    <button
                      type="button"
                      disabled={savingId !== null}
                      onClick={() => void selectPreset(preset)}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition disabled:opacity-60 ${
                        isCurrent
                          ? 'border-royal bg-lavender/15 text-plum'
                          : 'border-plum/10 bg-cream/40 text-plum hover:border-lavender hover:bg-cream'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold">{preset.label}</div>
                        <div className="truncate text-xs text-plum/65">{preset.address}</div>
                      </div>
                      {isSaving ? (
                        <span className="text-xs font-semibold text-royal">Saving…</span>
                      ) : isCurrent ? (
                        <Check className="h-4 w-4 shrink-0 text-royal" />
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
