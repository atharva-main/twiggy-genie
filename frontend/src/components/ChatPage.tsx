import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  Loader2,
  MessageSquarePlus,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  WifiOff,
  Wrench,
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
import { ChatHistoryPopover } from './ChatHistoryPopover';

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

interface BrowserSpeechRecognitionEvent {
  results: ArrayLike<{ 0: { transcript: string } }>;
}

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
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
function renderInlineBold(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-bold text-plum">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function FormattedReply({ text }: { text: string }) {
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
              <span>{renderInlineBold(bulletMatch[1])}</span>
            </div>
          );
        }
        return <p key={idx}>{renderInlineBold(line)}</p>;
      })}
    </div>
  );
}

function InlinePlanBar({ plan, isStreaming }: { plan: AgentPlan; isStreaming: boolean }) {
  return (
    <div className="mb-3 rounded-xl border border-gold/70 bg-gold/15 px-3.5 py-2.5">
      <div className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-plum/75">
        <Sparkles className="h-3.5 w-3.5 text-royal" />
        <span className="truncate">{plan.goal}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {plan.steps.map((step) => (
          <span
            key={step.id}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
              step.status === 'done'
                ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                : step.status === 'in_progress'
                  ? 'border-royal/40 bg-surface text-royal'
                  : step.status === 'failed'
                    ? 'border-rose-300 bg-rose-50 text-rose-900'
                    : 'border-plum/15 bg-surface/70 text-plum/65'
            }`}
          >
            <PlanStatusIcon status={step.status} isStreaming={isStreaming} />
            <span>{step.title}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function InlineToolTrace({ tools }: { tools: ToolTraceEntry[] }) {
  const [open, setOpen] = useState(false);
  const errorCount = tools.filter((t) => t.status === 'error').length;
  const pendingCount = tools.filter((t) => t.status === 'pending').length;

  return (
    <div className="mb-3">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold transition ${
          errorCount > 0
            ? 'border-rose-300 bg-rose-50 text-rose-900 hover:bg-rose-100'
            : pendingCount > 0
              ? 'border-lavender bg-lavender/15 text-royal'
              : 'border-plum/15 bg-cream/70 text-plum/80 hover:border-lavender'
        }`}
      >
        {open ? (
          <ChevronDown className="h-3.5 w-3.5" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5" />
        )}
        <Wrench className="h-3.5 w-3.5" />
        <span>
          {tools.length} tool call{tools.length === 1 ? '' : 's'}
          {pendingCount > 0 ? ' (running...)' : ''}
          {errorCount > 0 ? ` • ${errorCount} blocked` : ''}
        </span>
      </button>

      {open && (
        <div className="mt-2.5 space-y-2.5 rounded-xl border border-plum/15 bg-cream/55 p-3 text-xs">
          {tools.map((t) => (
            <div
              key={t.id}
              className="overflow-hidden rounded-lg border border-plum/10 bg-surface"
            >
              <div className="flex items-center justify-between border-b border-plum/10 bg-cream/60 px-3 py-2">
                <span className="font-mono text-xs font-bold text-royal">{t.name}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                    t.status === 'ok'
                      ? 'bg-emerald-100 text-emerald-900'
                      : t.status === 'error'
                        ? 'bg-rose-100 text-rose-900'
                        : 'bg-gold/30 text-plum'
                  }`}
                >
                  {t.status}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2 p-2.5 md:grid-cols-2">
                <div>
                  <div className="mb-1 text-[10px] font-bold uppercase text-plum/55">
                    Arguments
                  </div>
                  <pre className="max-h-44 overflow-auto rounded bg-plum/5 p-2 font-mono text-[11px] text-plum">
                    {JSON.stringify(t.arguments, null, 2)}
                  </pre>
                </div>
                <div>
                  <div className="mb-1 text-[10px] font-bold uppercase text-plum/55">
                    Result
                  </div>
                  <pre className="max-h-44 overflow-auto rounded bg-plum/5 p-2 font-mono text-[11px] text-plum">
                    {t.result ? JSON.stringify(t.result, null, 2) : 'Waiting...'}
                  </pre>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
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
      className={`mt-3 rounded-xl border px-3.5 py-3 text-xs sm:text-sm ${boxStyle}`}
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
              {secondsLeft > 0 ? `Retry in ${secondsLeft}s` : 'Retry'}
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
  const [isOnline, setIsOnline] = useState(() => !isBrowserOffline());
  const [listening, setListening] = useState(false);
  const [voiceOutput, setVoiceOutput] = useState(false);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const lastSpokenIdRef = useRef<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const sttSupported = Boolean(getSpeechRecognitionCtor());
  const ttsSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;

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

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
      if (ttsSupported) window.speechSynthesis.cancel();
    };
  }, [ttsSupported]);

  // Read completed Genie replies aloud when voice output is enabled.
  useEffect(() => {
    if (!voiceOutput || !ttsSupported || streaming) return;
    const last = turns[turns.length - 1];
    if (
      last &&
      last.role === 'assistant' &&
      last.status === 'completed' &&
      last.text.trim() &&
      last.id !== lastSpokenIdRef.current
    ) {
      lastSpokenIdRef.current = last.id;
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(stripMarkdownForSpeech(last.text));
      utterance.lang = 'en-IN';
      window.speechSynthesis.speak(utterance);
    }
  }, [turns, streaming, voiceOutput, ttsSupported]);

  function toggleListening() {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    try {
      const recognition = new Ctor();
      recognition.lang = 'en-IN';
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognition.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript?.trim();
        if (transcript) {
          setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
        }
      };
      recognition.onerror = () => setListening(false);
      recognition.onend = () => setListening(false);
      recognitionRef.current = recognition;
      setListening(true);
      recognition.start();
    } catch {
      setListening(false);
    }
  }

  function toggleVoiceOutput() {
    if (!ttsSupported) return;
    setVoiceOutput((prev) => {
      const next = !prev;
      if (!next) {
        window.speechSynthesis.cancel();
      }
      return next;
    });
  }

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [turns, streaming]);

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
    void submitText(input);
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submitText(input);
    }
  }

  return (
    <section
      aria-label="Genie chat"
      className="flex h-full min-h-[540px] flex-col rounded-2xl border border-plum/15 bg-surface shadow-md shadow-plum/10"
    >
      {/* Chat header with floating history popover */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-t-2xl border-b border-plum/10 bg-cream/55 px-4 py-3">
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
            <h1 className="truncate text-base font-bold text-plum">{activeTitle}</h1>
            <p className="truncate text-xs text-plum/65">
              {user.city} • {user.diet}
              {user.allergens.length > 0
                ? ` • no ${user.allergens.map(formatAllergen).join(', ')}`
                : ''}
            </p>
          </div>
        </div>

        {ttsSupported && (
          <button
            type="button"
            onClick={toggleVoiceOutput}
            aria-pressed={voiceOutput}
            title={voiceOutput ? 'Mute spoken replies' : 'Read Genie replies aloud'}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
              voiceOutput
                ? 'border-royal bg-royal text-cream'
                : 'border-plum/20 bg-surface text-plum/80 hover:border-lavender'
            }`}
          >
            {voiceOutput ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
            <span className="hidden sm:inline">{voiceOutput ? 'Voice on' : 'Voice off'}</span>
          </button>
        )}
      </div>

      {/* Scrollable transcript */}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-5">
        {turns.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center py-8 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-plum text-gold shadow-md">
              <Sparkles className="h-7 w-7" />
            </div>
            <h2 className="mt-4 text-xl font-bold text-plum">
              What are you craving today?
            </h2>
            <p className="mt-1.5 max-w-md text-sm text-plum/70">
              Ask Genie to search menus, compare dishes, edit your cart, and preview your order.
              All diet and allergen rules are enforced server-side.
            </p>

            <div className="mt-6 flex flex-wrap justify-center gap-2.5">
              {SAMPLE_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void submitText(prompt)}
                  className="rounded-full border border-plum/20 bg-cream/60 px-4 py-2 text-sm font-medium text-plum transition hover:border-lavender hover:bg-lavender/15 hover:text-royal"
                >
                  {prompt}
                </button>
              ))}
            </div>

            {favorites.some((f) => f.compatible_with_profile && f.restaurant_is_open) && (
              <div className="mt-6 w-full max-w-lg border-t border-plum/10 pt-4">
                <p className="mb-2 text-xs font-bold uppercase tracking-wide text-plum/55">
                  Your usuals
                </p>
                <div className="flex flex-wrap justify-center gap-2">
                  {favorites
                    .filter((f) => f.compatible_with_profile && f.restaurant_is_open)
                    .slice(0, 3)
                    .map((fav) => (
                      <button
                        key={fav.dish_id}
                        type="button"
                        onClick={() =>
                          void submitText(
                            `Add my usual ${fav.dish_name} from ${fav.restaurant_name} (${fav.dish_id})`,
                          )
                        }
                        className="rounded-full border border-gold/80 bg-gold/20 px-3.5 py-1.5 text-xs font-semibold text-plum transition hover:border-royal hover:bg-gold/35"
                      >
                        {fav.dish_name} • ₹{fav.price_inr}
                      </button>
                    ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          turns.map((turn, idx) =>
            turn.role === 'user' ? (
              <div key={turn.id} className="flex justify-end">
                <div className="max-w-[78%] rounded-2xl rounded-br-sm bg-royal px-4 py-3 text-sm leading-relaxed text-cream shadow-sm sm:text-base">
                  <p className="whitespace-pre-wrap">{turn.text}</p>
                </div>
              </div>
            ) : (
              <div key={turn.id} className="flex justify-start">
                <div className="max-w-[90%] rounded-2xl rounded-bl-sm border border-plum/12 bg-cream/45 px-4 py-3.5 text-sm text-plum shadow-sm sm:text-base">
                  <div className="mb-2 flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-royal" />
                    <span className="text-sm font-bold text-plum">Genie</span>
                    {turn.simulated && (
                      <span className="rounded-full bg-gold/35 px-2 py-0.5 text-[11px] font-bold text-plum">
                        Simulated
                      </span>
                    )}
                    {turn.status === 'streaming' && (
                      <span className="text-xs font-medium text-royal">Thinking...</span>
                    )}
                    {turn.status === 'cancelled' && (
                      <span className="text-xs font-medium text-plum/55">Stopped</span>
                    )}
                  </div>

                  {turn.plan && (
                    <InlinePlanBar plan={turn.plan} isStreaming={turn.status === 'streaming'} />
                  )}
                  {turn.tools.length > 0 && <InlineToolTrace tools={turn.tools} />}

                  {turn.text ? (
                    <FormattedReply text={turn.text} />
                  ) : turn.status === 'streaming' ? (
                    <span className="inline-block h-4 w-2 animate-pulse rounded bg-royal/60" />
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
          className="flex items-center gap-2 border-t border-rose-200 bg-rose-50 px-4 py-2 text-xs font-medium text-rose-900 sm:text-sm"
        >
          <WifiOff className="h-4 w-4 shrink-0 text-rose-700" />
          <span>You&apos;re offline. Reconnect to send messages to Genie.</span>
        </div>
      )}

      {/* Bottom composer */}
      <form
        onSubmit={handleFormSubmit}
        className="flex items-end gap-3 rounded-b-2xl border-t border-plum/10 bg-cream/60 px-4 py-3.5"
      >
        <textarea
          rows={1}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder='Ask Genie ("spicy veg under ₹300 that arrives in 30 min")...'
          aria-label="Message Genie"
          className="max-h-28 min-h-[44px] flex-1 resize-none rounded-xl border border-plum/20 bg-surface px-4 py-2.5 text-sm text-plum placeholder:text-plum/45 focus:border-royal sm:text-base"
        />

        {sttSupported && !streaming && (
          <button
            type="button"
            disabled={!isOnline}
            onClick={toggleListening}
            aria-pressed={listening}
            aria-label={listening ? 'Stop voice input' : 'Speak your order'}
            title={listening ? 'Stop listening' : 'Voice order (English / Hinglish)'}
            className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition disabled:opacity-45 ${
              listening
                ? 'animate-pulse border-rose-400 bg-rose-600 text-white'
                : 'border-plum/20 bg-surface text-plum hover:border-lavender hover:text-royal'
            }`}
          >
            {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </button>
        )}

        {streaming ? (
          <button
            type="button"
            onClick={() => void onStopStreaming()}
            aria-label="Stop response"
            className="inline-flex h-11 shrink-0 items-center gap-2 rounded-xl bg-rose-700 px-4 text-sm font-semibold text-white hover:bg-rose-800"
          >
            <Square className="h-4 w-4 fill-current" />
            Stop
          </button>
        ) : (
          <button
            type="submit"
            disabled={!input.trim() || !isOnline}
            aria-label="Send message"
            className="inline-flex h-11 shrink-0 items-center gap-2 rounded-xl bg-royal px-5 text-sm font-semibold text-cream shadow-sm transition hover:bg-plum disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Send className="h-4 w-4" />
            Send
          </button>
        )}
      </form>
    </section>
  );
}
