import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Copy,
  Loader2,
  MessageSquarePlus,
  Mic,
  RotateCcw,
  Send,
  Square,
  Volume2,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import { isBrowserOffline, type UiError } from '../errors';
import type {
  AgentPlan,
  ChatDisplayTurn,
  ConversationSummary,
  FavoriteDish,
  PlanStepStatus,
  ToolTraceEntry,
  User,
} from '../types';
import { formatAllergen } from './Badges';
import { getDishImage } from '../dishImages';
import { ChatHistoryPopover } from './ChatHistoryPopover';
import { LazyPicture } from './LazyPicture';
import { ToolCallTrace } from './ToolCallTrace';

interface ChatPageProps {
  user: User;
  favorites: FavoriteDish[];
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  activeTitle: string;
  historyLoading: boolean;
  turns: ChatDisplayTurn[];
  streaming: boolean;
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
  onRenameConversation: (id: string, title: string) => Promise<void>;
  onDeleteConversation: (id: string) => Promise<void>;
  onSendMessage: (text: string) => Promise<boolean>;
  onStopStreaming: () => Promise<void>;
}

const SAMPLE_PROMPTS = [
  'Open restaurants near me',
  'Teekha veg under ₹300, jaldi bhejo',
  'View my cart',
  'Preview my order',
];

interface BrowserSpeechRecognitionAlternative {
  transcript: string;
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  0: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: ArrayLike<BrowserSpeechRecognitionResult>;
}

interface BrowserSpeechRecognitionErrorEvent {
  error: string;
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

const VOICE_BARS: { height: string; delay: string; duration: string }[] = [
  { height: '10px', delay: '0ms', duration: '660ms' },
  { height: '14px', delay: '140ms', duration: '740ms' },
  { height: '11px', delay: '280ms', duration: '620ms' },
  { height: '13px', delay: '90ms', duration: '700ms' },
  { height: '9px', delay: '220ms', duration: '640ms' },
];

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

function speechErrorMessage(code: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission blocked. Allow mic access in your browser settings and try again.';
    case 'audio-capture':
      return 'No microphone available. Check that another app is not using it.';
    case 'network':
      return 'Voice recognition failed due to a network error. Check your connection and try again.';
    case 'language-not-supported':
      return 'Your browser does not support voice input for this language.';
    default:
      return 'Voice input could not start. Please try again or type your message.';
  }
}

function stripMarkdownForSpeech(raw: string): string {
  return raw
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/[*_`#]+/g, '')
    .replace(/₹\s*/g, 'rupees ')
    .replace(/\s+/g, ' ')
    .trim();
}

function PlanStatusIcon({
  status,
  isStreaming,
}: {
  status: PlanStepStatus;
  isStreaming: boolean;
}) {
  if (status === 'done') return <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-700" />;
  if (status === 'in_progress') {
    return isStreaming ? (
      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-royal" />
    ) : (
      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-gold" />
    );
  }
  if (status === 'failed') return <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-700" />;
  return <Circle className="h-3.5 w-3.5 shrink-0 text-plum/35" />;
}

/**
 * Lightweight safe renderer for Genie's own reply text: handles `**bold**` and
 * simple `* ` / `- ` bullet lines using pure React nodes (zero raw HTML).
 */
function renderWords(segment: string, animate: boolean, keyPrefix: string) {
  if (!animate) return segment;
  const tokens = segment.split(/(\s+)/);
  return tokens.map((token, idx) => {
    if (!token) return null;
    if (/^\s+$/.test(token)) return token;
    return (
      <span key={`${keyPrefix}-${idx}`} className="animate-word-in">
        {token}
      </span>
    );
  });
}

function headerDietChipClass(diet: User['diet']): string {
  switch (diet) {
    case 'veg':
      return 'border-emerald-300/30 bg-emerald-400/15 text-emerald-200';
    case 'jain':
      return 'border-gold/40 bg-gold/20 text-gold';
    case 'eggetarian':
      return 'border-amber-300/30 bg-amber-400/15 text-amber-200';
    case 'nonveg':
      return 'border-rose-300/30 bg-rose-400/15 text-rose-200';
  }
}

function renderInlineBold(text: string, animate: boolean, lineIdx: number) {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-bold text-plum">
          {renderWords(part.slice(2, -2), animate, `l${lineIdx}-b${idx}`)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-lavender/12 px-1.5 py-0.5 font-mono text-[0.85em] text-royal"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{renderWords(part, animate, `l${lineIdx}-p${idx}`)}</span>;
  });
}

function FormattedReply({ text, isStreaming }: { text: string; isStreaming: boolean }) {
  // Capture streaming state on mount so live words animate once and never replay on reload or finish.
  const animateRef = useRef(isStreaming);
  const shouldAnimate = animateRef.current;
  const lines = text.split('\n');
  return (
    <div className="space-y-1.5 leading-relaxed text-plum/90">
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={idx} className="h-1" />;
        const bulletMatch = trimmed.match(/^(?:[-*•]|\d+\.)\s+(.*)$/);
        if (bulletMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-royal" />
              <span>{renderInlineBold(bulletMatch[1], shouldAnimate, idx)}</span>
            </div>
          );
        }
        return <p key={idx}>{renderInlineBold(line, shouldAnimate, idx)}</p>;
      })}
    </div>
  );
}

const STEP_MIN_DWELL_MS = 420;
const STEP_STAGGER_MS = 220;

interface TimelineStep {
  id: string;
  title: string;
  status: PlanStepStatus;
  activeLabel: string;
  errorLabel: string;
  total: number;
  doneCount: number;
  failedCount: number;
  pendingCount: number;
}

function describeToolCall(name: string): { title: string; activeLabel: string; errorLabel: string } {
  switch (name) {
    case 'update_plan':
      return { title: 'Updating plan', activeLabel: 'Planning…', errorLabel: 'Failed' };
    case 'search_restaurants':
      return { title: 'Finding restaurants', activeLabel: 'Searching…', errorLabel: 'Failed' };
    case 'search_dishes':
      return { title: 'Searching safe dishes', activeLabel: 'Searching…', errorLabel: 'Failed' };
    case 'get_restaurant':
      return { title: 'Checking restaurant', activeLabel: 'Analyzing…', errorLabel: 'Failed' };
    case 'get_menu':
      return { title: 'Reading menu', activeLabel: 'Analyzing…', errorLabel: 'Failed' };
    case 'get_profile':
      return { title: 'Checking diet & allergens', activeLabel: 'Analyzing…', errorLabel: 'Failed' };
    case 'get_favorites':
      return { title: 'Checking your usuals', activeLabel: 'Analyzing…', errorLabel: 'Failed' };
    case 'view_cart':
      return { title: 'Checking cart', activeLabel: 'Analyzing…', errorLabel: 'Failed' };
    case 'add_to_cart':
      return { title: 'Adding to cart', activeLabel: 'Updating…', errorLabel: 'Blocked' };
    case 'update_cart_item':
      return { title: 'Updating cart item', activeLabel: 'Updating…', errorLabel: 'Blocked' };
    case 'remove_from_cart':
      return { title: 'Removing item', activeLabel: 'Updating…', errorLabel: 'Failed' };
    case 'clear_cart':
      return { title: 'Clearing cart', activeLabel: 'Updating…', errorLabel: 'Failed' };
    case 'preview_order':
      return { title: 'Preparing order preview', activeLabel: 'Preparing…', errorLabel: 'Blocked' };
    case 'place_order':
      return { title: 'Placing order', activeLabel: 'Preparing…', errorLabel: 'Blocked' };
    case 'track_order':
    case 'list_orders':
      return { title: 'Checking order status', activeLabel: 'Analyzing…', errorLabel: 'Failed' };
    case 'cancel_order':
      return { title: 'Cancelling order', activeLabel: 'Updating…', errorLabel: 'Blocked' };
    default:
      return {
        title: name.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
        activeLabel: 'Analyzing…',
        errorLabel: 'Failed',
      };
  }
}

function activeVerbForPlanTitle(title: string): string {
  const lower = title.toLowerCase();
  if (lower.includes('search') || lower.includes('find') || lower.includes('look')) return 'Searching…';
  if (lower.includes('add') || lower.includes('update') || lower.includes('cart') || lower.includes('remove')) return 'Updating…';
  if (lower.includes('preview') || lower.includes('order') || lower.includes('confirm')) return 'Preparing…';
  return 'Analyzing…';
}

function groupToolCalls(tools: ToolTraceEntry[]): TimelineStep[] {
  const groups: TimelineStep[] = [];
  for (const t of tools) {
    const prev = groups[groups.length - 1];
    const meta = describeToolCall(t.name);
    const incDone = t.status === 'ok' ? 1 : 0;
    const incFailed = t.status === 'error' ? 1 : 0;
    const incPending = t.status === 'pending' ? 1 : 0;

    if (prev && prev.title === meta.title) {
      prev.total += 1;
      prev.doneCount += incDone;
      prev.failedCount += incFailed;
      prev.pendingCount += incPending;
      prev.status =
        prev.pendingCount > 0
          ? 'in_progress'
          : prev.doneCount > 0
            ? 'done'
            : 'failed';
    } else {
      groups.push({
        id: `group:${t.id}`,
        title: meta.title,
        activeLabel: meta.activeLabel,
        errorLabel: meta.errorLabel,
        total: 1,
        doneCount: incDone,
        failedCount: incFailed,
        pendingCount: incPending,
        status:
          incPending > 0 ? 'in_progress' : incFailed > 0 ? 'failed' : 'done',
      });
    }
  }
  return groups;
}

function statusLabelForStep(step: TimelineStep, isStreaming: boolean): string {
  if (step.status === 'in_progress') {
    if (!isStreaming) return 'Done';
    const finished = step.doneCount + step.failedCount;
    return step.total > 1 ? `${step.activeLabel} ${finished}/${step.total}` : step.activeLabel;
  }
  if (step.status === 'done') {
    if (step.failedCount > 0) {
      return `${step.doneCount} ok · ${step.failedCount} failed`;
    }
    return 'Done';
  }
  if (step.status === 'failed') {
    return step.total > 1 ? `${step.failedCount} ${step.errorLabel.toLowerCase()}` : step.errorLabel;
  }
  if (step.status === 'skipped') return 'Skipped';
  return 'Queued';
}

function TaskTimeline({
  plan,
  tools,
  isStreaming,
}: {
  plan?: AgentPlan | null;
  tools: ToolTraceEntry[];
  isStreaming: boolean;
}) {
  // Capture streaming state on mount so live steps settle smoothly while history renders instantly.
  const liveTurnRef = useRef(isStreaming);
  const isLiveTurn = liveTurnRef.current;

  const rawSteps: TimelineStep[] =
    tools.length > 0
      ? groupToolCalls(tools)
      : (plan?.steps ?? []).map((s) => ({
          id: `plan:${s.id}`,
          title: s.title,
          status: s.status,
          activeLabel: activeVerbForPlanTitle(s.title),
          errorLabel: 'Failed',
          total: 1,
          doneCount: s.status === 'done' ? 1 : 0,
          failedCount: s.status === 'failed' ? 1 : 0,
          pendingCount: s.status === 'in_progress' ? 1 : 0,
        }));

  const [settledCounts, setSettledCounts] = useState<Record<string, number>>(() => {
    if (isLiveTurn) return {};
    const initial: Record<string, number> = {};
    for (const step of rawSteps) {
      if (step.status === 'done' || step.status === 'failed' || step.status === 'skipped') {
        initial[step.id] = step.total;
      }
    }
    return initial;
  });

  const firstSeenRef = useRef<Record<string, number>>({});
  const scheduledRef = useRef<Set<string>>(new Set());
  const nextCascadeAtRef = useRef(0);
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    const timers = timersRef.current;
    const scheduled = scheduledRef.current;
    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      timers.length = 0;
      // Clear scheduled keys so React StrictMode dev remounts re-schedule cleanly.
      scheduled.clear();
    };
  }, []);

  useEffect(() => {
    if (!isLiveTurn) return;
    const now = Date.now();
    for (const step of rawSteps) {
      if (!(step.id in firstSeenRef.current)) {
        firstSeenRef.current[step.id] = now;
      }
      const isTerminal =
        step.pendingCount === 0 &&
        (step.status === 'done' || step.status === 'failed' || step.status === 'skipped');
      const settleKey = `${step.id}:${step.total}`;
      if (isTerminal && !scheduledRef.current.has(settleKey)) {
        scheduledRef.current.add(settleKey);
        const minAt = firstSeenRef.current[step.id] + STEP_MIN_DWELL_MS;
        const targetAt = Math.max(minAt, nextCascadeAtRef.current);
        nextCascadeAtRef.current = targetAt + STEP_STAGGER_MS;
        const delay = Math.max(0, targetAt - now);
        const settledTotal = step.total;
        const timerId = window.setTimeout(() => {
          setSettledCounts((prev) => {
            if ((prev[step.id] ?? 0) >= settledTotal) return prev;
            return { ...prev, [step.id]: settledTotal };
          });
        }, delay);
        timersRef.current.push(timerId);
      }
    }
  });

  if (rawSteps.length === 0) return null;

  return (
    <div className="mb-2.5 pl-0.5 md:mb-3.5">
      {plan?.goal && (
        <div className="mb-1.5 text-xs font-semibold text-plum/60 md:mb-2">{plan.goal}</div>
      )}
      <ol className="isolate flex flex-col">
        {rawSteps.map((step, idx) => {
          const isLast = idx === rawSteps.length - 1;
          const isTerminal =
            step.pendingCount === 0 &&
            (step.status === 'done' || step.status === 'failed' || step.status === 'skipped');
          const isSettled = (settledCounts[step.id] ?? 0) >= step.total;
          const waitForCascade = isStreaming && isLiveTurn && isTerminal && !isSettled;
          const effectiveStatus: PlanStepStatus = waitForCascade ? 'in_progress' : step.status;
          const showAsActive = effectiveStatus === 'in_progress' && (isStreaming || waitForCascade);
          const hasMixedResult = effectiveStatus === 'done' && step.failedCount > 0;
          const statusLabel = statusLabelForStep(
            { ...step, status: effectiveStatus },
            showAsActive,
          );

          return (
            <li
              key={step.id}
              className={`relative flex items-start gap-2 md:gap-2.5 ${isLast ? '' : 'pb-2 md:pb-3'}`}
            >
              {/* Dotted vertical connector centered under the 14px icon */}
              {!isLast && (
                <span
                  aria-hidden="true"
                  className={`absolute bottom-0 left-[6.5px] top-[18px] w-0 border-l border-dotted transition-colors duration-300 ${
                    effectiveStatus === 'done'
                      ? 'border-emerald-600/45'
                      : effectiveStatus === 'failed'
                        ? 'border-rose-400/55'
                        : 'border-plum/25'
                  }`}
                />
              )}

              <span className="relative z-10 mt-[1px] flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                <PlanStatusIcon status={effectiveStatus} isStreaming={showAsActive} />
              </span>

              <div className="min-w-0 flex-1 text-xs leading-4 transition-colors duration-300">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={
                      showAsActive
                        ? 'animate-pulse font-semibold text-royal'
                        : effectiveStatus === 'done' || effectiveStatus === 'in_progress'
                          ? 'font-medium text-plum/85'
                          : effectiveStatus === 'failed'
                            ? 'font-semibold text-rose-800'
                            : 'text-plum/45'
                    }
                  >
                    {step.title}
                  </span>

                  {step.total > 1 && (
                    <span
                      className={`inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums ${
                        showAsActive
                          ? 'bg-lavender/20 text-royal'
                          : effectiveStatus === 'failed'
                            ? 'bg-rose-100 text-rose-800'
                            : hasMixedResult
                              ? 'bg-amber-100 text-amber-900'
                              : 'bg-plum/8 text-plum/65'
                      }`}
                    >
                      ×{step.total}
                    </span>
                  )}

                  <span
                    className={`text-[11px] tabular-nums ${
                      showAsActive
                        ? 'text-royal/75'
                        : effectiveStatus === 'failed'
                          ? 'text-rose-700/80'
                          : hasMixedResult
                            ? 'text-amber-800/85'
                            : 'text-plum/40'
                    }`}
                  >
                    {statusLabel}
                  </span>
                </div>

                {showAsActive && (
                  <div
                    aria-hidden="true"
                    className="mt-1.5 h-[3px] w-28 overflow-hidden rounded-full bg-lavender/20"
                  >
                    <div className="animate-timeline-shimmer h-full w-1/2 rounded-full" />
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function ChatErrorCard({
  error,
  canRetry,
  streaming,
  onRetry,
  onNewChat,
}: {
  error: UiError;
  canRetry: boolean;
  streaming: boolean;
  onRetry: () => void;
  onNewChat: () => void;
}) {
  const [secondsLeft, setSecondsLeft] = useState(error.retryAfterSecs ?? 0);

  useEffect(() => {
    setSecondsLeft(error.retryAfterSecs ?? 0);
  }, [error]);

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const id = window.setInterval(() => {
      setSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [secondsLeft]);

  const isAmber =
    error.kind === 'rate_limit' || error.kind === 'timeout' || error.kind === 'overloaded';
  const boxStyle = isAmber
    ? 'border-amber-300 bg-amber-50 text-amber-950'
    : 'border-rose-300 bg-rose-50 text-rose-950';
  const iconStyle = isAmber ? 'text-amber-700' : 'text-rose-700';

  const Icon =
    error.kind === 'offline' || error.kind === 'network'
      ? WifiOff
      : error.kind === 'timeout'
        ? Clock
        : error.kind === 'rate_limit' || error.kind === 'overloaded' || error.kind === 'config'
          ? AlertTriangle
          : AlertCircle;

  const showRetry = canRetry && error.retryable;
  const showNewChat = error.code === 'LLM_CONTEXT_TOO_LARGE';

  return (
    <div
      role="alert"
      className={`mt-2.5 rounded-xl border px-3 py-2.5 text-xs md:mt-3 md:px-3.5 md:py-3 sm:text-sm ${boxStyle}`}
    >
      <div className="flex items-start gap-2.5">
        <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconStyle}`} />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="font-bold">{error.title}</div>
          <p className="leading-relaxed opacity-90">{error.message}</p>
        </div>
      </div>

      {(showRetry || showNewChat) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2 pl-6">
          {showRetry && (
            <button
              type="button"
              disabled={streaming || secondsLeft > 0}
              onClick={onRetry}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-55 ${
                isAmber
                  ? 'border-amber-400 bg-white/80 text-amber-950 hover:bg-white'
                  : 'border-rose-300 bg-white/80 text-rose-950 hover:bg-white'
              }`}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span className="tabular-nums">
                {secondsLeft > 0 ? `Retry in ${secondsLeft}s` : 'Retry'}
              </span>
            </button>
          )}
          {showNewChat && (
            <button
              type="button"
              onClick={onNewChat}
              className="inline-flex items-center gap-1.5 rounded-lg border border-plum/20 bg-surface px-3 py-1.5 text-xs font-semibold text-plum hover:bg-cream"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              Start new chat
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function ChatPage({
  user,
  favorites,
  conversations,
  activeConversationId,
  activeTitle,
  historyLoading,
  turns,
  streaming,
  onSelectConversation,
  onNewChat,
  onRenameConversation,
  onDeleteConversation,
  onSendMessage,
  onStopStreaming,
}: ChatPageProps) {
  const [input, setInput] = useState('');
  const [composerExpanded, setComposerExpanded] = useState(false);
  const [isOnline, setIsOnline] = useState(() => !isBrowserOffline());
  const [isRecording, setIsRecording] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [speakingTurnId, setSpeakingTurnId] = useState<string | null>(null);
  const [copiedTurnId, setCopiedTurnId] = useState<string | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const isRecordingRef = useRef(false);
  const fatalVoiceErrorRef = useRef(false);
  const langRetryPendingRef = useRef(false);
  const voiceLangRef = useRef<string>('en-IN');
  const restartTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const baseInputRef = useRef('');
  const committedTranscriptRef = useRef('');
  const segmentFinalRef = useRef('');
  const interimTranscriptRef = useRef('');
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const measureCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const inlineWidthRef = useRef(0);
  const needsInstantScrollRef = useRef(true);
  const prevConversationIdRef = useRef(activeConversationId);
  const isSecureCtx = typeof window === 'undefined' ? true : window.isSecureContext;
  const sttSupported = Boolean(getSpeechRecognitionCtor());
  const showMicButton = sttSupported || !isSecureCtx;
  const ttsSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;

  useEffect(() => {
    isRecordingRef.current = isRecording;
  }, [isRecording]);

  // Keep the composer 1 line tall when empty/short; expand to full width above buttons as text grows.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;

    const inlineMinPx = window.innerWidth >= 768 ? 36 : 32;
    if (!input) {
      if (composerExpanded) setComposerExpanded(false);
      el.style.height = `${inlineMinPx}px`;
      el.style.overflowY = 'hidden';
      return;
    }

    if (!measureCtxRef.current) {
      measureCtxRef.current = document.createElement('canvas').getContext('2d');
    }
    const cs = window.getComputedStyle(el);
    const ctx = measureCtxRef.current;
    let textWidth = 0;
    if (ctx && !input.includes('\n')) {
      ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      textWidth = ctx.measureText(input).width;
    }

    if (!composerExpanded) {
      const padH = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      const avail = el.clientWidth - padH;
      if (avail > 0) inlineWidthRef.current = avail;
      if (input.includes('\n') || (avail > 0 && textWidth > avail - 6)) {
        setComposerExpanded(true);
        return;
      }
      el.style.height = `${inlineMinPx}px`;
      el.style.overflowY = 'hidden';
      return;
    }

    if (
      !input.includes('\n') &&
      inlineWidthRef.current > 0 &&
      textWidth <= inlineWidthRef.current - 20
    ) {
      setComposerExpanded(false);
      return;
    }

    el.style.height = 'auto';
    const maxPx = 168;
    const minPx = 24;
    const nextHeight = Math.min(maxPx, Math.max(minPx, el.scrollHeight));
    el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > maxPx ? 'auto' : 'hidden';
  }, [input, composerExpanded]);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  function stopRecognitionInstance(abort = false) {
    if (restartTimerRef.current) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    const inst = recognitionRef.current;
    recognitionRef.current = null;
    if (!inst) return;
    inst.onresult = null;
    inst.onerror = null;
    inst.onend = null;
    try {
      if (abort) inst.abort();
      else inst.stop();
    } catch {
      // Ignore already-stopped instance errors.
    }
  }

  useEffect(() => {
    return () => {
      isRecordingRef.current = false;
      stopRecognitionInstance(true);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      if (ttsSupported) window.speechSynthesis.cancel();
    };
  }, [ttsSupported]);

  function handleToggleSpeakTurn(turnId: string, text: string) {
    if (!ttsSupported) return;
    if (speakingTurnId === turnId) {
      window.speechSynthesis.cancel();
      setSpeakingTurnId(null);
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(stripMarkdownForSpeech(text));
    utterance.lang = 'en-IN';
    utterance.onend = () => setSpeakingTurnId((cur) => (cur === turnId ? null : cur));
    utterance.onerror = () => setSpeakingTurnId((cur) => (cur === turnId ? null : cur));
    setSpeakingTurnId(turnId);
    window.speechSynthesis.speak(utterance);
  }

  async function handleCopyTurn(turnId: string, text: string) {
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
    setCopiedTurnId(turnId);
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedTurnId((cur) => (cur === turnId ? null : cur));
    }, 1600);
  }

  function buildMergedTranscript(): string {
    return [
      baseInputRef.current,
      committedTranscriptRef.current.trim(),
      segmentFinalRef.current.trim(),
      interimTranscriptRef.current.trim(),
    ]
      .filter(Boolean)
      .join(' ');
  }

  function syncLiveTranscriptToInput() {
    setInput(buildMergedTranscript());
  }

  function startRecognitionSegment() {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor || !isRecordingRef.current) return;

    try {
      const recognition = new Ctor();
      if (voiceLangRef.current) {
        recognition.lang = voiceLangRef.current;
      }
      // Keep a single continuous session on both desktop and mobile so OS mic chimes
      // only play once on start and once on stop (never looping on silence).
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onresult = (event) => {
        // Rebuild from index 0 and absorb cumulative prefix repeats emitted by Android Chrome.
        let segFinal = '';
        let segInterim = '';
        for (let i = 0; i < event.results.length; i++) {
          const result = event.results[i];
          const text = (result?.[0]?.transcript ?? '').trim();
          if (!text) continue;
          if (result.isFinal) {
            if (!segFinal) {
              segFinal = text;
            } else if (text.startsWith(segFinal)) {
              segFinal = text;
            } else {
              segFinal = `${segFinal} ${text}`;
            }
          } else {
            segInterim = segInterim ? `${segInterim} ${text}` : text;
          }
        }
        segmentFinalRef.current = segFinal;
        interimTranscriptRef.current = segInterim;
        syncLiveTranscriptToInput();
      };

      recognition.onerror = (event) => {
        // Silence timeout and intentional aborts stop cleanly without showing an error or looping.
        if (event.error === 'no-speech' || event.error === 'aborted') {
          return;
        }
        // Retry once using the browser default language if en-IN isn't installed on this device.
        if (event.error === 'language-not-supported' && voiceLangRef.current === 'en-IN') {
          voiceLangRef.current = '';
          langRetryPendingRef.current = true;
          return;
        }
        fatalVoiceErrorRef.current = true;
        langRetryPendingRef.current = false;
        isRecordingRef.current = false;
        stopRecognitionInstance(true);
        setIsRecording(false);
        setVoiceError(speechErrorMessage(event.error));
      };

      recognition.onend = () => {
        const segText = [segmentFinalRef.current.trim(), interimTranscriptRef.current.trim()]
          .filter(Boolean)
          .join(' ');
        if (segText) {
          committedTranscriptRef.current = [committedTranscriptRef.current.trim(), segText]
            .filter(Boolean)
            .join(' ');
          segmentFinalRef.current = '';
          interimTranscriptRef.current = '';
          syncLiveTranscriptToInput();
        }

        // Only restart for the single one-time en-IN -> default-language fallback.
        if (langRetryPendingRef.current && isRecordingRef.current && !fatalVoiceErrorRef.current) {
          langRetryPendingRef.current = false;
          restartTimerRef.current = window.setTimeout(() => {
            if (isRecordingRef.current && !fatalVoiceErrorRef.current) {
              startRecognitionSegment();
            }
          }, 150);
          return;
        }

        // Never auto-restart after silence/end — stops cleanly with a single stop chime.
        recognitionRef.current = null;
        isRecordingRef.current = false;
        committedTranscriptRef.current = '';
        segmentFinalRef.current = '';
        interimTranscriptRef.current = '';
        setIsRecording(false);
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      fatalVoiceErrorRef.current = true;
      isRecordingRef.current = false;
      setIsRecording(false);
      setVoiceError('Voice input could not start. Check microphone permissions and try again.');
    }
  }

  function stopVoiceRecording(): string {
    const merged = buildMergedTranscript();
    langRetryPendingRef.current = false;
    isRecordingRef.current = false;
    stopRecognitionInstance(false);
    committedTranscriptRef.current = '';
    segmentFinalRef.current = '';
    interimTranscriptRef.current = '';
    setIsRecording(false);
    if (merged) {
      setInput(merged);
    }
    return merged || input;
  }

  function toggleVoiceRecording() {
    if (isRecordingRef.current) {
      stopVoiceRecording();
      return;
    }
    if (!isSecureCtx) {
      setVoiceError('Voice input requires HTTPS or localhost — mobile HTTP blocks the mic.');
      return;
    }
    if (!sttSupported) {
      setVoiceError('Voice input is not supported in this mobile browser.');
      return;
    }
    if (!isOnline || streaming) return;
    if (ttsSupported) {
      window.speechSynthesis.cancel();
      setSpeakingTurnId(null);
    }
    setVoiceError(null);
    fatalVoiceErrorRef.current = false;
    langRetryPendingRef.current = false;
    baseInputRef.current = input.trim();
    committedTranscriptRef.current = '';
    segmentFinalRef.current = '';
    interimTranscriptRef.current = '';
    isRecordingRef.current = true;
    setIsRecording(true);
    startRecognitionSegment();
  }

  // Snap to the bottom before paint when opening or switching chats; smooth-scroll for live updates.
  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    if (prevConversationIdRef.current !== activeConversationId) {
      prevConversationIdRef.current = activeConversationId;
      if (!streaming) {
        needsInstantScrollRef.current = true;
      }
    }

    if (needsInstantScrollRef.current) {
      if (turns.length > 0) {
        el.scrollTop = el.scrollHeight;
        needsInstantScrollRef.current = false;
      } else if (!historyLoading) {
        needsInstantScrollRef.current = false;
      }
      return;
    }

    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeConversationId, turns, streaming, historyLoading]);

  async function submitText(text: string, clearComposer = true) {
    const clean = text.trim();
    if (!clean || streaming) return;
    if (clearComposer) setInput('');
    const sent = await onSendMessage(clean);
    if (!sent && clearComposer) {
      setInput((prev) => (prev ? prev : clean));
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    setVoiceError(null);
    const text = isRecordingRef.current ? stopVoiceRecording() : input;
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      textareaRef.current?.blur();
    }
    void submitText(text);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      setVoiceError(null);
      const text = isRecordingRef.current ? stopVoiceRecording() : input;
      if (typeof window !== 'undefined' && window.innerWidth < 768) {
        textareaRef.current?.blur();
      }
      void submitText(text);
    }
  }

  const actionButton = streaming ? (
    <button
      type="button"
      onPointerDown={(e) => e.preventDefault()}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => void onStopStreaming()}
      aria-label="Stop response"
      title="Stop response"
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-rose-700 text-white outline-none transition hover:bg-rose-800 focus:outline-none focus-visible:outline-none focus-visible:ring-0 active:scale-95 md:h-9 md:w-9"
    >
      <Square className="h-3.5 w-3.5 fill-current" />
    </button>
  ) : (
    <button
      type="submit"
      disabled={!input.trim() || !isOnline}
      onPointerDown={(e) => e.preventDefault()}
      onMouseDown={(e) => e.preventDefault()}
      aria-label="Send message"
      title="Send message"
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-royal text-cream outline-none transition hover:bg-plum focus:outline-none focus-visible:outline-none focus-visible:ring-0 active:scale-95 disabled:cursor-not-allowed disabled:opacity-45 md:h-9 md:w-9"
    >
      <Send className="h-3.5 w-3.5 -translate-x-[0.5px] md:h-4 md:w-4" />
    </button>
  );

  return (
    <section
      aria-label="Genie chat"
      className="relative flex h-full min-h-0 flex-1 flex-col rounded-none border-0 bg-surface shadow-none md:min-h-[360px] md:rounded-2xl md:border md:border-plum/12 md:shadow-[var(--shadow-card)] lg:min-h-0"
    >
      {/* Mobile floating chat menu button (belongs to chatbot, below guards strip) */}
      <div className="absolute left-2.5 top-2.5 z-20 md:hidden">
        <ChatHistoryPopover
          conversations={conversations}
          activeId={activeConversationId}
          loading={historyLoading}
          variant="floating"
          onSelect={onSelectConversation}
          onNewChat={onNewChat}
          onRename={onRenameConversation}
          onDelete={onDeleteConversation}
        />
      </div>

      {/* Desktop chat header anchored in brand plum with subtle ambient glow (no overflow-hidden so history popover escapes!) */}
      <div
        className="relative hidden min-h-[68px] flex-wrap items-center justify-between gap-3 rounded-t-2xl border-b border-gold/30 bg-plum px-5 py-3.5 text-cream md:flex"
        style={{
          backgroundImage:
            'radial-gradient(460px circle at 96% -20%, rgba(154,107,211,0.28), transparent 65%), radial-gradient(320px circle at 4% 120%, rgba(210,180,91,0.14), transparent 60%)',
        }}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-gold/45 to-transparent"
        />
        <div className="flex min-w-0 items-center gap-3">
          <ChatHistoryPopover
            conversations={conversations}
            activeId={activeConversationId}
            loading={historyLoading}
            onSelect={onSelectConversation}
            onNewChat={onNewChat}
            onRename={onRenameConversation}
            onDelete={onDeleteConversation}
          />
          <div className="min-w-0">
            <h1 className="truncate text-base font-bold leading-snug text-cream">{activeTitle}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-cream/75">
              <span>{user.city}</span>
              <span
                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold leading-none capitalize ${headerDietChipClass(
                  user.diet,
                )}`}
              >
                {user.diet}
              </span>
              {user.allergens.length > 0 && (
                <span className="inline-flex items-center rounded-full border border-white/15 bg-white/10 px-2 py-0.5 text-[10px] font-medium leading-none text-cream/85">
                  no {user.allergens.map(formatAllergen).join(', ')}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Scrollable transcript (no scrollbar on empty default view; clears floating menu on mobile) */}
      <div
        ref={scrollContainerRef}
        className={`isolate min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-3 md:px-5 ${
          turns.length === 0
            ? 'no-scrollbar pb-3 pt-12 md:py-4'
            : 'space-y-3 pb-3 pt-[60px] md:space-y-4 md:py-5'
        }`}
      >
        {turns.length === 0 ? (
          <div className="flex min-h-full flex-col items-center justify-center py-1 text-center md:py-2">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-plum p-2.5 shadow-lg shadow-plum/20 ring-4 ring-lavender/15 md:h-14 md:w-14">
              <img
                src="/brand/svg/mark-on-dark.svg"
                alt="Twiggy Genie"
                width={200}
                height={200}
                className="h-full w-full object-contain"
              />
            </div>
            <h2 className="mt-3.5 text-base font-bold tracking-tight text-plum md:mt-4 md:text-xl">
              What are you craving today?
            </h2>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-plum/70 md:text-sm">
              Ask Genie to search menus, compare dishes, edit your cart, and preview your order.
              All diet and allergen rules are enforced server-side.
            </p>

            <div className="mt-4 flex flex-wrap justify-center gap-1.5 md:mt-5 md:gap-2">
              {SAMPLE_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void submitText(prompt)}
                  className="min-h-[34px] rounded-full border border-plum/16 bg-surface px-3 py-1.5 text-xs font-medium text-plum shadow-[var(--shadow-card)] transition-all duration-150 hover:-translate-y-px hover:border-royal hover:bg-lavender/12 hover:text-royal md:min-h-0 md:px-3.5 md:text-[13px]"
                >
                  {prompt}
                </button>
              ))}
            </div>

            {favorites.some((f) => f.compatible_with_profile && f.restaurant_is_open) && (
              <div className="mt-4 w-full max-w-xl border-t border-plum/10 pt-3 md:mt-5 md:pt-3.5">
                <p className="mb-2 text-[10px] font-bold uppercase tracking-wider text-plum/55 md:text-[11px]">
                  Your usuals
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  {favorites
                    .filter((f) => f.compatible_with_profile && f.restaurant_is_open)
                    .slice(0, 3)
                    .map((fav) => {
                      const favThumb = getDishImage(fav.dish_id, fav.dish_name);
                      return (
                        <button
                          key={fav.dish_id}
                          type="button"
                          onClick={() =>
                            void submitText(
                              `Add my usual ${fav.dish_name} from ${fav.restaurant_name} (${fav.dish_id})`,
                            )
                          }
                          className="group inline-flex min-h-[36px] items-center gap-2 rounded-full border border-gold/75 bg-gold/18 py-1 pl-1 pr-3.5 text-xs font-semibold text-plum shadow-xs transition-all duration-150 hover:-translate-y-px hover:border-royal hover:bg-gold/30"
                        >
                          {favThumb && (
                            <span className="h-7 w-7 shrink-0 overflow-hidden rounded-full border border-gold/50 bg-cream-dark">
                              <LazyPicture
                                basePath={favThumb}
                                alt=""
                                width={96}
                                height={96}
                                eager
                                className="h-full w-full object-cover group-hover:scale-110"
                              />
                            </span>
                          )}
                          <span>{fav.dish_name}</span>
                          <span className="tabular-nums text-plum/65">• ₹{fav.price_inr}</span>
                        </button>
                      );
                    })}
                </div>
              </div>
            )}
          </div>
        ) : (
          turns.map((turn, idx) =>
            turn.role === 'user' ? (
              <div key={turn.id} className="flex justify-end">
                <div className="max-w-[82%] rounded-2xl rounded-br-sm bg-royal px-3 py-2 text-sm leading-snug text-cream shadow-sm md:max-w-[78%] md:px-4 md:py-3 md:text-base md:leading-relaxed">
                  <p className="whitespace-pre-wrap">{turn.text}</p>
                </div>
              </div>
            ) : (
              <div key={turn.id} className="flex justify-start">
                <div className="max-w-[92%] rounded-2xl rounded-bl-sm border border-lavender/20 bg-lavender/[0.06] px-3 py-2.5 text-sm text-plum shadow-sm ring-1 ring-lavender/10 md:max-w-[90%] md:px-4 md:py-3.5 md:text-base">
                  <div className="mb-2 flex items-center gap-2 leading-none md:mb-2.5">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-surface p-0.5 shadow-xs ring-1 ring-plum/10">
                      <img
                        src="/brand/svg/mark-on-light.svg"
                        alt=""
                        aria-hidden="true"
                        width={20}
                        height={20}
                        className="block h-full w-full object-contain"
                      />
                    </span>
                    <span className="text-sm font-bold leading-none text-plum md:text-[15px]">
                      Genie
                    </span>
                    {turn.simulated && (
                      <span className="inline-flex items-center rounded-full bg-gold/35 px-2 py-0.5 text-[11px] font-bold leading-none text-plum">
                        Simulated
                      </span>
                    )}
                    {turn.status === 'cancelled' && (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium leading-none text-plum/55">
                        <span className="text-plum/30">•</span>
                        <span>Stopped</span>
                      </span>
                    )}
                  </div>

                  {(turn.plan || turn.tools.length > 0) && (
                    <TaskTimeline
                      plan={turn.plan}
                      tools={turn.tools}
                      isStreaming={turn.status === 'streaming'}
                    />
                  )}
                  {turn.tools.length > 0 && <ToolCallTrace tools={turn.tools} />}

                  {turn.text ? (
                    <FormattedReply text={turn.text} isStreaming={turn.status === 'streaming'} />
                  ) : turn.status === 'streaming' ? (
                    <div
                      role="status"
                      aria-label="Genie is thinking"
                      className="inline-flex items-center gap-2 py-1"
                    >
                      <span aria-hidden="true" className="inline-flex items-center gap-1.5">
                        <span
                          className="animate-genie-dot h-2 w-2 rounded-full bg-royal"
                          style={{ animationDelay: '0ms' }}
                        />
                        <span
                          className="animate-genie-dot h-2 w-2 rounded-full bg-lavender"
                          style={{ animationDelay: '160ms' }}
                        />
                        <span
                          className="animate-genie-dot h-2 w-2 rounded-full bg-gold"
                          style={{ animationDelay: '320ms' }}
                        />
                      </span>
                      <span className="text-xs font-medium text-plum/60">
                        {turn.tools.length > 0 ? 'Putting it together…' : 'Thinking…'}
                      </span>
                    </div>
                  ) : null}

                  {turn.error && (() => {
                    const prevUser = turns
                      .slice(0, idx)
                      .reverse()
                      .find((t) => t.role === 'user');
                    const isLatestTurn = idx === turns.length - 1;
                    return (
                      <ChatErrorCard
                        error={turn.error}
                        canRetry={Boolean(isLatestTurn && prevUser?.text)}
                        streaming={streaming}
                        onRetry={() => {
                          if (prevUser?.text) void submitText(prevUser.text, false);
                        }}
                        onNewChat={onNewChat}
                      />
                    );
                  })()}

                  {turn.text && turn.status !== 'streaming' && (
                    <div className="mt-2 flex items-center gap-0.5 pt-0.5 md:mt-2.5 md:gap-1 md:pt-1">
                      <button
                        type="button"
                        onClick={() => void handleCopyTurn(turn.id, turn.text)}
                        aria-label={copiedTurnId === turn.id ? 'Copied' : 'Copy response'}
                        title={copiedTurnId === turn.id ? 'Copied' : 'Copy response'}
                        className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition active:scale-95 md:h-7 md:w-7 ${
                          copiedTurnId === turn.id
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'text-plum/50 hover:bg-plum/10 hover:text-plum'
                        }`}
                      >
                        {copiedTurnId === turn.id ? (
                          <Check className="h-3.5 w-3.5" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>

                      {ttsSupported && (
                        <button
                          type="button"
                          onClick={() => handleToggleSpeakTurn(turn.id, turn.text)}
                          aria-pressed={speakingTurnId === turn.id}
                          aria-label={
                            speakingTurnId === turn.id ? 'Stop reading aloud' : 'Read aloud'
                          }
                          title={speakingTurnId === turn.id ? 'Stop reading' : 'Read aloud'}
                          className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition active:scale-95 md:h-7 md:w-7 ${
                            speakingTurnId === turn.id
                              ? 'bg-royal text-cream'
                              : 'text-plum/50 hover:bg-plum/10 hover:text-plum'
                          }`}
                        >
                          {speakingTurnId === turn.id ? (
                            <Square className="h-3 w-3 fill-current" />
                          ) : (
                            <Volume2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ),
          )
        )}
        <div ref={endRef} />
      </div>

      {!isOnline && (
        <div
          role="status"
          className="flex items-center gap-2 border-t border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-900 md:px-4 md:py-2 sm:text-sm"
        >
          <WifiOff className="h-4 w-4 shrink-0 text-rose-700" />
          <span>You&apos;re offline. Reconnect to send messages to Genie.</span>
        </div>
      )}

      {voiceError && (
        <div
          role="alert"
          className="flex items-start gap-2 border-t border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-950 md:px-4 md:py-2"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
          <span className="flex-1 leading-snug">{voiceError}</span>
          <button
            type="button"
            onClick={() => setVoiceError(null)}
            aria-label="Dismiss voice notice"
            className="shrink-0 text-amber-800/70 hover:text-amber-950"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Unified composer card: 1 line when empty/short, expands full-width above buttons as text grows */}
      <form
        onSubmit={handleFormSubmit}
        className="shrink-0 border-t border-plum/10 bg-plum/[0.03] px-2.5 py-2 md:rounded-b-2xl md:px-4 md:py-3"
      >
        <div
          className={`flex rounded-2xl border border-plum/16 bg-surface shadow-[var(--shadow-card)] transition-[border-color,box-shadow] duration-150 focus-within:border-royal focus-within:shadow-[0_0_0_3px_rgba(154,107,211,0.14)] ${
            composerExpanded
              ? 'flex-col gap-1.5 px-3 pb-2 pt-2.5 md:gap-2 md:px-3.5 md:pb-2.5 md:pt-3'
              : 'flex-row items-center gap-1.5 px-2 py-1.5 md:gap-2 md:px-2.5 md:py-1.5'
          }`}
        >
          <textarea
            ref={textareaRef}
            data-chat-composer="true"
            data-gramm="false"
            data-gramm_editor="false"
            data-enable-grammarly="false"
            rows={1}
            value={input}
            onChange={(e) => {
              const next = e.target.value;
              setInput(next);
              if (isRecordingRef.current) {
                baseInputRef.current = next;
                committedTranscriptRef.current = '';
                segmentFinalRef.current = '';
                interimTranscriptRef.current = '';
              }
            }}
            onKeyDown={handleKeyDown}
            placeholder={
              isRecording ? 'Listening…' : 'Ask Genie ("spicy veg under ₹300")...'
            }
            aria-label="Message Genie"
            className={`composer-scrollbar max-h-[168px] resize-none overflow-y-hidden border-0 bg-transparent text-sm leading-6 text-plum placeholder:text-plum/45 outline-none focus:outline-none focus:ring-0 focus-visible:outline-none focus-visible:ring-0 md:text-base ${
              composerExpanded
                ? 'min-h-[24px] w-full p-0'
                : 'h-8 min-h-[32px] min-w-0 flex-1 py-1 pl-1.5 pr-0.5 md:h-9 md:min-h-[36px] md:py-1.5'
            } ${input ? '' : 'overflow-x-hidden whitespace-nowrap text-ellipsis'}`}
          />

          <div
            className={`flex shrink-0 items-center gap-1 ${
              composerExpanded ? 'w-full justify-end' : ''
            }`}
          >
            {showMicButton && !streaming && (
              <button
                type="button"
                disabled={!isOnline}
                onPointerDown={(e) => e.preventDefault()}
                onMouseDown={(e) => e.preventDefault()}
                onClick={toggleVoiceRecording}
                aria-pressed={isRecording}
                aria-label={isRecording ? 'Pause voice recording' : 'Speak your order'}
                title={
                  isRecording
                    ? 'Listening — tap to pause'
                    : 'Voice order (English / Hinglish)'
                }
                className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full outline-none transition focus:outline-none focus-visible:outline-none focus-visible:ring-0 active:scale-95 disabled:opacity-45 md:h-9 md:w-9 ${
                  isRecording
                    ? 'voice-mic-active bg-rose-600 text-white hover:bg-rose-700'
                    : 'text-plum/70 hover:bg-lavender/15 hover:text-royal'
                }`}
              >
                {isRecording ? (
                  <span aria-hidden="true" className="inline-flex items-center gap-[2px]">
                    {VOICE_BARS.map((bar, i) => (
                      <span
                        key={i}
                        className="voice-bar block w-[2.5px] rounded-full bg-white"
                        style={{
                          height: bar.height,
                          animationDelay: bar.delay,
                          animationDuration: bar.duration,
                        }}
                      />
                    ))}
                  </span>
                ) : (
                  <Mic className="h-4 w-4" />
                )}
              </button>
            )}

            {actionButton}
          </div>
        </div>
      </form>
    </section>
  );
}
