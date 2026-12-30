import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Menu,
  MessageSquarePlus,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import type { ConversationSummary } from '../types';

interface ChatHistoryPopoverProps {
  conversations: ConversationSummary[];
  activeId: string | null;
  loading: boolean;
  variant?: 'header' | 'floating';
  onSelect: (id: string) => void;
  onNewChat: () => void;
  onRename: (id: string, title: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

const EXIT_MS = 140;

export function ChatHistoryPopover({
  conversations,
  activeId,
  loading,
  variant = 'header',
  onSelect,
  onNewChat,
  onRename,
  onDelete,
}: ChatHistoryPopoverProps) {
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number | null>(null);

  const visible = open || closing;

  function requestClose() {
    if (!open || closing) return;
    setClosing(true);
    setOpen(false);
    setEditingId(null);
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
      if (confirmDeleteId) return;
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        requestClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (confirmDeleteId) {
          setConfirmDeleteId(null);
        } else if (editingId) {
          setEditingId(null);
        } else {
          requestClose();
        }
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  });

  async function commitRename(id: string) {
    const trimmed = draftTitle.trim();
    if (!trimmed) {
      setEditingId(null);
      return;
    }
    setBusyId(id);
    try {
      await onRename(id, trimmed);
      setEditingId(null);
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(id: string) {
    setBusyId(id);
    try {
      await onDelete(id);
      setConfirmDeleteId(null);
    } finally {
      setBusyId(null);
    }
  }

  const pendingDeleteConv = confirmDeleteId
    ? conversations.find((c) => c.id === confirmDeleteId) ?? null
    : null;

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-label="Toggle chat history"
        title="Chat history"
        className={`flex items-center justify-center rounded-xl border transition duration-150 active:scale-90 ${
          variant === 'floating'
            ? open
              ? 'h-11 w-11 border-gold bg-plum text-gold shadow-lg shadow-plum/25'
              : 'h-11 w-11 border-gold/40 bg-plum text-cream shadow-lg shadow-plum/25 hover:border-gold'
            : open
              ? 'h-10 w-10 border-gold bg-gold/20 text-gold shadow-sm'
              : 'h-10 w-10 border-white/20 bg-white/10 text-cream hover:border-gold/50 hover:bg-white/15'
        }`}
      >
        {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
      </button>

      {visible && (
        <div
          role="dialog"
          aria-label="Chat conversations"
          className={`absolute z-40 w-[min(320px,calc(100vw-24px))] sm:w-96 ${
            variant === 'floating' ? 'left-0 top-[60px]' : '-left-3 top-[56px]'
          } ${
            closing ? 'animate-popover-exit-left' : 'animate-popover-spring-left'
          }`}
        >
          {/* Seamless anti-aliased SVG caret matching LocationPopover */}
          <svg
            aria-hidden="true"
            viewBox="0 0 24 10"
            className={`pointer-events-none absolute -top-[8px] z-10 h-[10px] w-6 ${
              variant === 'floating' ? 'left-[18px]' : 'left-5'
            }`}
          >
            <rect
              x="0"
              y="7"
              width="24"
              height="1"
              fill={variant === 'floating' ? 'var(--color-surface)' : 'var(--color-plum)'}
            />
            <path
              d="M0 8C4.5 8 7.2 5.2 9.8 2.6Q12 0.4 14.2 2.6C16.8 5.2 19.5 8 24 8L24 10L0 10Z"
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

          <div className="tg-popover-panel relative flex max-h-[26rem] flex-col overflow-hidden rounded-2xl bg-surface">
            <div className="flex items-center justify-between border-b border-gold/30 bg-plum px-4 py-3 text-cream">
              <span
                className="animate-popover-item text-sm font-bold"
                style={{ animationDelay: '35ms' }}
              >
                Conversations
              </span>

              <button
                type="button"
                onClick={() => {
                  onNewChat();
                  requestClose();
                }}
                className="animate-popover-item inline-flex items-center gap-1.5 rounded-lg bg-gold px-3 py-1.5 text-xs font-bold text-plum transition hover:bg-cream active:scale-95"
                style={{ animationDelay: '65ms' }}
              >
                <MessageSquarePlus className="h-4 w-4" />
                New chat
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-2.5">
            {loading && conversations.length === 0 ? (
              <p className="px-3 py-8 text-center text-sm text-plum/60">
                Loading conversations...
              </p>
            ) : conversations.length === 0 ? (
              <p className="px-3 py-8 text-center text-sm text-plum/60">
                No conversations yet. Send a message to start one.
              </p>
            ) : (
              <ul className="space-y-1">
                {conversations.map((conv) => {
                  const isActive = conv.id === activeId;
                  const isEditing = editingId === conv.id;
                  const isBusy = busyId === conv.id;

                  return (
                    <li
                      key={conv.id}
                      className={`group flex items-center gap-2 rounded-xl border px-3 py-2.5 transition ${
                        isActive
                          ? 'border-royal/40 bg-lavender/15 text-plum'
                          : 'border-transparent hover:border-plum/15 hover:bg-cream/80'
                      }`}
                    >
                      {isEditing ? (
                        <form
                          className="flex flex-1 items-center gap-1.5"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void commitRename(conv.id);
                          }}
                        >
                          <input
                            type="text"
                            value={draftTitle}
                            onChange={(e) => setDraftTitle(e.target.value)}
                            maxLength={120}
                            autoFocus
                            aria-label="Rename conversation"
                            className="min-w-0 flex-1 rounded-lg border border-royal bg-surface px-2.5 py-1.5 text-sm text-plum"
                          />
                          <button
                            type="submit"
                            disabled={isBusy}
                            aria-label="Save title"
                            className="rounded-lg bg-royal p-1.5 text-cream hover:bg-plum disabled:opacity-50"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            aria-label="Cancel rename"
                            className="rounded-lg p-1.5 text-plum/60 hover:bg-cream-dark"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </form>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              onSelect(conv.id);
                              requestClose();
                            }}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="truncate text-sm font-semibold text-plum">
                              {conv.title}
                            </div>
                            <div className="truncate text-xs text-plum/60">
                              {conv.message_count} msg{conv.message_count === 1 ? '' : 's'}
                              {conv.last_message_preview ? ` • ${conv.last_message_preview}` : ''}
                            </div>
                          </button>

                          <div className="flex shrink-0 items-center gap-0.5 opacity-75 transition-opacity md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                setConfirmDeleteId(null);
                                setEditingId(conv.id);
                                setDraftTitle(conv.title);
                              }}
                              aria-label={`Rename ${conv.title}`}
                              title="Rename"
                              className="rounded-lg p-1.5 text-plum/70 hover:bg-lavender/20 hover:text-royal"
                            >
                              <Pencil className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => {
                                setEditingId(null);
                                setConfirmDeleteId(conv.id);
                              }}
                              aria-label={`Delete ${conv.title}`}
                              title="Delete"
                              className="rounded-lg p-1.5 text-plum/70 hover:bg-rose-100 hover:text-rose-800"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            </div>
          </div>
        </div>
      )}

      {pendingDeleteConv &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <div
              className="absolute inset-0 bg-plum/60 backdrop-blur-[2px]"
              onClick={() => {
                if (busyId !== pendingDeleteConv.id) setConfirmDeleteId(null);
              }}
              aria-hidden="true"
            />

            <div
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="delete-chat-title"
              aria-describedby="delete-chat-desc"
              className="relative z-10 w-full max-w-md overflow-hidden rounded-3xl border border-plum/15 bg-surface shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-gold/30 bg-plum px-6 py-4 text-cream">
                <div className="flex items-center gap-2.5">
                  <Trash2 className="h-5 w-5 text-rose-300" />
                  <h2 id="delete-chat-title" className="text-base font-bold">
                    Delete conversation?
                  </h2>
                </div>
                <button
                  type="button"
                  disabled={busyId === pendingDeleteConv.id}
                  onClick={() => setConfirmDeleteId(null)}
                  aria-label="Close confirmation dialog"
                  className="rounded-lg p-1 text-cream/80 hover:bg-white/10 hover:text-cream disabled:opacity-50"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="px-6 py-5">
                <p id="delete-chat-desc" className="text-sm leading-relaxed text-plum/85">
                  Are you sure you want to permanently delete{' '}
                  <strong className="text-plum">&ldquo;{pendingDeleteConv.title}&rdquo;</strong>?
                  This removes all messages and cannot be undone.
                </p>
              </div>

              <div className="flex items-center justify-end gap-3 border-t border-plum/10 bg-cream/60 px-6 py-4">
                <button
                  type="button"
                  disabled={busyId === pendingDeleteConv.id}
                  onClick={() => setConfirmDeleteId(null)}
                  className="rounded-xl border border-plum/20 bg-surface px-4 py-2 text-sm font-semibold text-plum hover:bg-cream-dark/60 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busyId === pendingDeleteConv.id}
                  onClick={() => void handleDelete(pendingDeleteConv.id)}
                  className="rounded-xl bg-rose-700 px-5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-rose-800 disabled:opacity-60"
                >
                  {busyId === pendingDeleteConv.id ? 'Deleting...' : 'Delete'}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
