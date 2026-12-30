import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, MapPin, X } from 'lucide-react';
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

function LocationBody({
  selectedCity,
  onSelectCity,
  cityPresets,
  activePresetId,
  savingId,
  onSelectPreset,
}: {
  selectedCity: string;
  onSelectCity: (city: string) => void;
  cityPresets: PresetLocation[];
  activePresetId: string | undefined;
  savingId: string | null;
  onSelectPreset: (preset: PresetLocation) => void;
}) {
  return (
    <div className="space-y-3">
      {/* City chips */}
      <div className="space-y-1.5">
        <span className="block text-[10px] font-bold uppercase tracking-wide text-plum/55">
          City
        </span>
        <div className="grid grid-cols-3 gap-1.5">
          {CITIES.map((city) => {
            const active = selectedCity === city;
            return (
              <button
                key={city}
                type="button"
                onClick={() => onSelectCity(city)}
                aria-pressed={active}
                className={`inline-flex min-h-[34px] items-center justify-center rounded-xl border px-2 py-1 text-xs font-semibold leading-none transition-colors duration-150 md:min-h-[28px] md:text-[11px] ${
                  active
                    ? 'border-royal bg-royal text-cream shadow-xs'
                    : 'border-plum/15 bg-cream/45 text-plum/85 hover:border-lavender hover:bg-lavender/10 hover:text-royal'
                }`}
              >
                {city}
              </button>
            );
          })}
        </div>
      </div>

      {/* Neighborhood presets */}
      <div className="space-y-1.5">
        <span className="block text-[10px] font-bold uppercase tracking-wide text-plum/55">
          Neighborhoods in {selectedCity}
        </span>
        <ul className="space-y-1.5">
          {cityPresets.map((preset) => {
            const isCurrent = activePresetId === preset.id;
            const isSaving = savingId === preset.id;
            return (
              <li key={preset.id}>
                <button
                  type="button"
                  disabled={savingId !== null}
                  onClick={() => onSelectPreset(preset)}
                  className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-colors duration-150 disabled:opacity-60 ${
                    isCurrent
                      ? 'border-royal bg-lavender/15 text-plum shadow-xs'
                      : 'border-plum/15 bg-cream/45 text-plum hover:border-lavender hover:bg-lavender/10'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold md:text-[12px]">
                      {preset.label}
                    </div>
                    <div className="truncate text-[11px] text-plum/65">{preset.address}</div>
                  </div>
                  {isSaving ? (
                    <span className="shrink-0 text-[11px] font-semibold text-royal">Saving…</span>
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
  );
}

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
  const sheetRef = useRef<HTMLDivElement>(null);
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
      const target = e.target as Node;
      if (ref.current?.contains(target)) return;
      if (sheetRef.current?.contains(target)) return;
      requestClose();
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

      {/* Desktop popover — styled identically to FilterPopover */}
      {visible && (
        <div
          role="dialog"
          aria-label="Choose sample delivery location"
          style={
            compact && compactPos
              ? { top: `${compactPos.top}px`, left: `${compactPos.left}px` }
              : undefined
          }
          className={`${compact ? 'fixed w-[336px]' : 'absolute top-12 w-[336px]'} z-50 hidden md:block ${
            align === 'left'
              ? `${compact ? '' : 'left-0 '} ${closing ? 'animate-popover-exit-left' : 'animate-popover-spring-left'}`
              : `${compact ? '' : 'right-0 '} ${closing ? 'animate-popover-exit' : 'animate-popover-spring'}`
          }`}
        >
          {/* Seamless anti-aliased SVG caret: plum mask replaces the 1px box-shadow ring under the caret (zero double-alpha/ticks) and clears the open button's gold border */}
          <svg
            aria-hidden="true"
            viewBox="0 0 24 10"
            style={
              compact && compactPos
                ? { left: `${compactPos.caretLeft - 12}px` }
                : undefined
            }
            className={`pointer-events-none absolute -top-[8px] z-10 h-[10px] w-6 ${
              compact && compactPos ? '' : align === 'left' ? 'left-8' : 'right-8'
            }`}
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
            <div className="flex h-10 items-center justify-between gap-2 border-b border-gold/30 bg-plum px-3.5 text-cream">
              <div className="flex items-center gap-2">
                <MapPin className="h-3.5 w-3.5 text-gold" />
                <span className="text-sm font-bold leading-none">Delivery location</span>
              </div>
            </div>

            <div className="max-h-[62vh] overflow-y-auto p-3">
              <LocationBody
                selectedCity={selectedCity}
                onSelectCity={setSelectedCity}
                cityPresets={cityPresets}
                activePresetId={activePreset?.id}
                savingId={savingId}
                onSelectPreset={(preset) => void selectPreset(preset)}
              />
            </div>
          </div>
        </div>
      )}

      {/* Mobile bottom sheet (portaled to body, matching FilterPopover) */}
      {open &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-end justify-center md:hidden">
            <div
              className="animate-backdrop-in absolute inset-0 bg-plum/55 backdrop-blur-[1px]"
              onClick={requestClose}
              aria-hidden="true"
            />
            <div
              ref={sheetRef}
              role="dialog"
              aria-modal="true"
              aria-label="Choose sample delivery location"
              className="animate-sheet-up relative z-10 flex max-h-[86dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-surface text-plum shadow-2xl"
            >
              <div aria-hidden="true" className="flex justify-center bg-plum pt-2.5">
                <span className="h-1 w-10 rounded-full bg-white/30" />
              </div>
              <div className="flex items-center justify-between border-b border-gold/30 bg-plum px-5 py-3.5 text-cream">
                <div className="flex items-center gap-2.5">
                  <MapPin className="h-4 w-4 text-gold" />
                  <div>
                    <h2 className="text-base font-bold leading-snug">Delivery location</h2>
                    <p className="text-xs text-cream/75">
                      Pick a preset area to recalculate spots &amp; ETAs
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={requestClose}
                  aria-label="Close delivery location picker"
                  className="flex h-10 w-10 items-center justify-center rounded-xl text-cream/80 transition-colors hover:bg-white/10 hover:text-cream"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="overflow-y-auto px-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-3">
                <LocationBody
                  selectedCity={selectedCity}
                  onSelectCity={setSelectedCity}
                  cityPresets={cityPresets}
                  activePresetId={activePreset?.id}
                  savingId={savingId}
                  onSelectPreset={(preset) => void selectPreset(preset)}
                />
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
