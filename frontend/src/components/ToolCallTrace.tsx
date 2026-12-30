import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronRight, Copy, Wrench, X } from 'lucide-react';
import type { ToolTraceEntry } from '../types';

interface ToolGroup {
  name: string;
  calls: ToolTraceEntry[];
  okCount: number;
  errorCount: number;
  pendingCount: number;
}

interface PopupPosition {
  top: number;
  left: number;
  width: number;
  caretLeft: number;
  placeAbove: boolean;
}

const EXIT_MS = 140;
const VIEWPORT_PAD = 12;
const CARET_GAP = 10;

async function copyJson(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
  }
}

function groupToolsByName(tools: ToolTraceEntry[]): ToolGroup[] {
  const map = new Map<string, ToolGroup>();
  for (const t of tools) {
    let group = map.get(t.name);
    if (!group) {
      group = { name: t.name, calls: [], okCount: 0, errorCount: 0, pendingCount: 0 };
      map.set(t.name, group);
    }
    group.calls.push(t);
    if (t.status === 'ok') group.okCount += 1;
    else if (t.status === 'error') group.errorCount += 1;
    else group.pendingCount += 1;
  }
  return Array.from(map.values());
}

function statusDotClass(status: ToolTraceEntry['status']): string {
  if (status === 'ok') return 'bg-emerald-500';
  if (status === 'error') return 'bg-rose-500';
  return 'bg-gold';
}

function statusBadgeClass(status: ToolTraceEntry['status']): string {
  if (status === 'ok') return 'bg-emerald-400/20 text-emerald-200 border-emerald-300/30';
  if (status === 'error') return 'bg-rose-400/20 text-rose-200 border-rose-300/30';
  return 'bg-gold/25 text-gold border-gold/40';
}

function CopyJsonButton({
  value,
  label,
  disabled,
}: {
  value: string;
  label: string;
  disabled?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  useEffect(() => {
    setCopied(false);
  }, [value]);

  async function handleCopy() {
    if (disabled) return;
    await copyJson(value);
    setCopied(true);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1600);
  }

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => void handleCopy()}
      aria-label={copied ? `${label} copied` : `Copy ${label.toLowerCase()}`}
      title={copied ? 'Copied' : `Copy ${label.toLowerCase()}`}
      className={`inline-flex h-5 items-center gap-1 rounded-md border px-1.5 text-[10px] font-semibold transition active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 ${
        copied
          ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
          : 'border-plum/15 bg-surface text-plum/70 hover:border-lavender hover:text-royal'
      }`}
    >
      {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
      <span>{copied ? 'Copied' : 'Copy'}</span>
    </button>
  );
}

export function ToolCallTrace({ tools }: { tools: ToolTraceEntry[] }) {
  const [listOpen, setListOpen] = useState(false);
  const [selectedName, setSelectedName] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const [selectedCallIdx, setSelectedCallIdx] = useState(0);
  const [pos, setPos] = useState<PopupPosition | null>(null);

  const labelRef = useRef<HTMLSpanElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const closeTimerRef = useRef<number | null>(null);
  const [collapsedWidth, setCollapsedWidth] = useState<number | null>(null);

  const groups = useMemo(() => groupToolsByName(tools), [tools]);
  const errorCount = tools.filter((t) => t.status === 'error').length;
  const pendingCount = tools.filter((t) => t.status === 'pending').length;

  const activeGroup = useMemo(
    () => (selectedName ? groups.find((g) => g.name === selectedName) ?? null : null),
    [groups, selectedName],
  );
  const popupVisible = Boolean(activeGroup) || closing;

  const requestClosePopup = useCallback(() => {
    if (!selectedName || closing) return;
    setClosing(true);
    if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => {
      setSelectedName(null);
      setClosing(false);
      setPos(null);
    }, EXIT_MS);
  }, [selectedName, closing]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    };
  }, []);

  // Clamp selectedCallIdx if tool list changes while popup is open.
  useEffect(() => {
    if (!activeGroup) return;
    if (selectedCallIdx >= activeGroup.calls.length) {
      setSelectedCallIdx(0);
    }
  }, [activeGroup, selectedCallIdx]);

  const updatePosition = useCallback(() => {
    if (!selectedName) return;
    const anchor = rowRefs.current[selectedName];
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const width = Math.min(440, window.innerWidth - VIEWPORT_PAD * 2);
    const left = Math.max(
      VIEWPORT_PAD,
      Math.min(rect.left, window.innerWidth - width - VIEWPORT_PAD),
    );
    const anchorCenterX = rect.left + rect.width / 2;
    const caretLeft = Math.max(24, Math.min(anchorCenterX - left, width - 24));

    const spaceBelow = window.innerHeight - rect.bottom - VIEWPORT_PAD;
    const spaceAbove = rect.top - VIEWPORT_PAD;
    const estimatedHeight = popupRef.current?.offsetHeight ?? 240;
    const placeAbove = spaceBelow < Math.min(220, estimatedHeight) && spaceAbove > spaceBelow;
    const top = placeAbove
      ? rect.top - CARET_GAP
      : rect.bottom + CARET_GAP;

    setPos({ top, left, width, caretLeft, placeAbove });
  }, [selectedName]);

  useLayoutEffect(() => {
    if (!selectedName) return;
    updatePosition();
  }, [selectedName, selectedCallIdx, activeGroup?.calls.length, updatePosition]);

  useEffect(() => {
    if (!selectedName) return;
    const onResize = () => updatePosition();
    const onScroll = (e: Event) => {
      if (popupRef.current && e.target instanceof Node && popupRef.current.contains(e.target)) {
        return;
      }
      const anchor = rowRefs.current[selectedName];
      if (!anchor) {
        requestClosePopup();
        return;
      }
      const rect = anchor.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) {
        requestClosePopup();
      } else {
        updatePosition();
      }
    };
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (popupRef.current?.contains(target)) return;
      if (listRef.current?.contains(target)) return;
      requestClosePopup();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') requestClosePopup();
    };

    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [selectedName, updatePosition, requestClosePopup]);

  function handleToggleRow(name: string) {
    if (selectedName === name && !closing) {
      requestClosePopup();
      return;
    }
    if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    setClosing(false);
    setSelectedCallIdx(0);
    setSelectedName(name);
  }

  function handleToggleList() {
    if (listOpen) {
      requestClosePopup();
    }
    setListOpen((v) => !v);
  }

  const activeCall = activeGroup?.calls[Math.min(selectedCallIdx, activeGroup.calls.length - 1)] ?? null;
  const argsJson = activeCall ? JSON.stringify(activeCall.arguments, null, 2) : '';
  const hasResult = Boolean(activeCall && activeCall.result !== undefined);
  const resultJson = activeCall && activeCall.result !== undefined
    ? JSON.stringify(activeCall.result, null, 2)
    : 'Waiting...';

  const labelText = `${tools.length} tool call${tools.length === 1 ? '' : 's'}${
    pendingCount > 0 ? ' (running...)' : ''
  }${errorCount > 0 ? ` • ${errorCount} blocked` : ''}`;

  // Measure the natural pill label width so collapsed→expanded smoothly transitions width
  // without shifting the icon/text by a single pixel.
  useLayoutEffect(() => {
    const el = labelRef.current;
    if (!el) return;
    const width = Math.ceil(el.getBoundingClientRect().width) + 26; // px-3 (24px) + 1px borders (2px)
    setCollapsedWidth(width);
  }, [labelText]);

  const containerTone =
    errorCount > 0
      ? 'border-rose-300/80 bg-surface'
      : pendingCount > 0
        ? 'border-lavender bg-surface'
        : 'border-lavender/35 bg-surface';
  const headerTone =
    errorCount > 0
      ? 'bg-rose-50 text-rose-900 hover:bg-rose-100/80'
      : pendingCount > 0
        ? 'bg-lavender/15 text-royal'
        : 'bg-lavender/10 text-royal hover:bg-lavender/15';
  const headerDivider = listOpen
    ? errorCount > 0
      ? 'border-rose-200/80'
      : pendingCount > 0
        ? 'border-lavender/30'
        : 'border-lavender/25'
    : 'border-transparent';

  return (
    <div className="mb-3 flex flex-col items-start">
      <div
        style={
          collapsedWidth !== null
            ? { maxWidth: listOpen ? '100%' : `${collapsedWidth}px` }
            : undefined
        }
        className={`overflow-hidden rounded-2xl border transition-[max-width,border-color,box-shadow] duration-[250ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${containerTone} ${
          listOpen ? 'w-full shadow-xs' : collapsedWidth !== null ? 'w-full' : 'w-fit max-w-full'
        }`}
      >
        <button
          type="button"
          onClick={handleToggleList}
          aria-expanded={listOpen}
          className={`flex w-full items-center whitespace-nowrap border-b px-3 py-1.5 text-xs font-semibold transition-colors duration-200 motion-reduce:transition-none ${headerTone} ${headerDivider}`}
        >
          <span ref={labelRef} className="inline-flex shrink-0 items-center gap-2">
            <ChevronRight
              className={`h-3.5 w-3.5 shrink-0 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                listOpen ? 'rotate-90' : ''
              }`}
            />
            <Wrench className="h-3.5 w-3.5 shrink-0" />
            <span>{labelText}</span>
          </span>
        </button>

        <div
          aria-hidden={!listOpen}
          className={`grid transition-[grid-template-rows,opacity] duration-[250ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
            listOpen ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
          }`}
        >
          <div className="min-h-0 overflow-hidden">
            <div ref={listRef} className="bg-surface p-1.5 text-xs">
              <ul className="space-y-0.5">
                {groups.map((group, idx) => {
                  const isOpen = selectedName === group.name && !closing;
                  const isMixed = group.okCount > 0 && group.errorCount > 0;
                  return (
                    <li
                      key={group.name}
                      style={{
                        transitionDelay: listOpen ? `${idx * 35}ms` : '0ms',
                        opacity: listOpen ? 1 : 0,
                        transform: listOpen ? 'translateY(0)' : 'translateY(-4px)',
                      }}
                      className="transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
                    >
                      <button
                        type="button"
                        tabIndex={listOpen ? 0 : -1}
                        ref={(node) => {
                          rowRefs.current[group.name] = node;
                        }}
                        aria-expanded={isOpen}
                        aria-haspopup="dialog"
                        onClick={() => handleToggleRow(group.name)}
                        className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition ${
                          isOpen
                            ? 'border-royal/45 bg-lavender/15 text-plum shadow-xs'
                            : 'border-transparent hover:border-lavender/30 hover:bg-lavender/[0.07]'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            aria-hidden="true"
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              group.pendingCount > 0
                                ? 'animate-pulse bg-gold'
                                : group.errorCount > 0 && group.okCount === 0
                                  ? 'bg-rose-500'
                                  : isMixed
                                    ? 'bg-amber-500'
                                    : 'bg-emerald-500'
                            }`}
                          />
                          <span className="truncate font-mono text-xs font-semibold text-royal">
                            {group.name}
                          </span>
                          {group.calls.length > 1 && (
                            <span className="inline-flex shrink-0 items-center rounded-full bg-plum/8 px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums text-plum/70">
                              ×{group.calls.length}
                            </span>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {group.pendingCount > 0 && (
                            <span className="rounded-full bg-gold/30 px-2 py-0.5 text-[10px] font-bold leading-none text-plum">
                              {group.calls.length > 1 ? `${group.pendingCount} running` : 'running'}
                            </span>
                          )}
                          {group.okCount > 0 && (
                            <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold leading-none text-emerald-900">
                              {isMixed || group.pendingCount > 0 ? `${group.okCount} ok` : 'ok'}
                            </span>
                          )}
                          {group.errorCount > 0 && (
                            <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold leading-none text-rose-900">
                              {isMixed || group.pendingCount > 0 || group.errorCount > 1
                                ? `${group.errorCount} failed`
                                : 'failed'}
                            </span>
                          )}
                          <ChevronRight
                            className={`h-3.5 w-3.5 text-plum/45 transition-transform duration-150 ${
                              isOpen ? 'translate-x-0.5 text-royal' : ''
                            }`}
                          />
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          </div>
        </div>
      </div>

      {popupVisible &&
        activeGroup &&
        activeCall &&
        pos &&
        createPortal(
          <div
            ref={popupRef}
            role="dialog"
            aria-label={`${activeGroup.name} details`}
            style={{
              top: pos.top,
              left: pos.left,
              width: pos.width,
              transform: pos.placeAbove ? 'translateY(-100%)' : undefined,
            }}
            className="fixed z-50"
          >
            <div
              style={{
                transformOrigin: `${pos.caretLeft}px ${pos.placeAbove ? 'calc(100% + 8px)' : '-8px'}`,
              }}
              className={`relative ${closing ? 'animate-popover-exit' : 'animate-popover-spring'}`}
            >
              {/* Seamless anti-aliased SVG caret matching Location, Logout, ChatHistory, and Filter popovers */}
              <svg
                aria-hidden="true"
                viewBox="0 0 24 10"
                style={{ left: pos.caretLeft - 12 }}
                className={`pointer-events-none absolute z-10 h-[10px] w-6 ${
                  pos.placeAbove ? '-bottom-[8px] rotate-180' : '-top-[8px]'
                }`}
              >
                <rect x="0" y="7" width="24" height="1" fill="var(--color-surface)" />
                <path
                  d="M0 8C4.5 8 7.2 5.2 9.8 2.6Q12 0.4 14.2 2.6C16.8 5.2 19.5 8 24 8L24 10L0 10Z"
                  fill={pos.placeAbove ? 'var(--color-surface)' : 'var(--color-plum)'}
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
                <div className="flex items-center justify-between gap-2 border-b border-gold/30 bg-plum px-3 py-2 text-cream">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-mono text-xs font-bold text-cream">
                      {activeGroup.name}
                    </span>
                    <span
                      className={`inline-flex shrink-0 items-center rounded-full border px-1.5 py-0.5 text-[9.5px] font-bold uppercase leading-none ${statusBadgeClass(
                        activeCall.status,
                      )}`}
                    >
                      {activeCall.status === 'error' ? 'failed' : activeCall.status}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={requestClosePopup}
                    aria-label="Close tool details"
                    className="rounded-md p-1 text-cream/75 transition hover:bg-white/10 hover:text-cream"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                {activeGroup.calls.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1 border-b border-plum/10 bg-plum/[0.025] px-3 py-1.5">
                    {activeGroup.calls.map((call, idx) => {
                      const active = idx === selectedCallIdx;
                      return (
                        <button
                          key={call.id}
                          type="button"
                          onClick={() => setSelectedCallIdx(idx)}
                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition ${
                            active
                              ? 'border-royal bg-royal text-cream shadow-xs'
                              : 'border-plum/15 bg-surface text-plum/75 hover:border-lavender hover:text-royal'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`h-1.5 w-1.5 rounded-full ${statusDotClass(call.status)}`}
                          />
                          <span className="tabular-nums">#{idx + 1}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                <div className="thin-scrollbar grid max-h-[260px] grid-cols-1 gap-2.5 overflow-y-auto p-3 sm:grid-cols-2">
                  <div className="min-w-0">
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-wide text-plum/55">
                        Arguments
                      </span>
                      <CopyJsonButton value={argsJson} label="Arguments" />
                    </div>
                    <pre className="thin-scrollbar max-h-40 overflow-auto rounded-lg border border-plum/10 bg-plum/[0.035] p-2 font-mono text-[10.5px] leading-snug text-plum">
                      {argsJson}
                    </pre>
                  </div>

                  <div className="min-w-0">
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-wide text-plum/55">
                        Result
                      </span>
                      <CopyJsonButton
                        value={resultJson}
                        label="Result"
                        disabled={!hasResult}
                      />
                    </div>
                    <pre className="thin-scrollbar max-h-40 overflow-auto rounded-lg border border-plum/10 bg-plum/[0.035] p-2 font-mono text-[10.5px] leading-snug text-plum">
                      {resultJson}
                    </pre>
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
