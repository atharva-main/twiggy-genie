import { ApiRequestError } from './api';
import type { ChatSseEvent } from './types';

export type UiErrorKind =
  | 'offline'
  | 'network'
  | 'rate_limit'
  | 'timeout'
  | 'config'
  | 'auth'
  | 'overloaded'
  | 'guardrail'
  | 'validation'
  | 'unknown';

export interface UiError {
  code: string;
  kind: UiErrorKind;
  title: string;
  message: string;
  retryable: boolean;
  retryAfterSecs?: number;
}

export function isBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function getRetryAfterSecs(details?: Record<string, unknown>): number | undefined {
  const raw = details?.retry_after_secs;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return Math.ceil(raw);
  }
  return undefined;
}

function classifyByCode(
  code: string,
  message: string,
  opts: { retryable?: boolean; retryAfterSecs?: number; status?: number } = {},
): UiError {
  const cleanMsg = message.trim() || 'Something went wrong. Please try again.';
  const retryAfterSecs = opts.retryAfterSecs;

  if (code === 'OFFLINE' || (code === 'NETWORK_ERROR' && isBrowserOffline())) {
    return {
      code: 'OFFLINE',
      kind: 'offline',
      title: "You're offline",
      message: 'Check your internet connection and try again.',
      retryable: true,
    };
  }

  switch (code) {
    case 'NETWORK_ERROR':
      return {
        code,
        kind: 'network',
        title: 'Connection problem',
        message: "Couldn't reach Twiggy right now. Check your connection and try again.",
        retryable: true,
      };
    case 'LLM_UNAVAILABLE':
    case 'LLM_NETWORK_ERROR':
      return {
        code,
        kind: 'network',
        title: "Can't reach Genie",
        message: cleanMsg,
        retryable: true,
      };
    case 'LLM_STREAM_ERROR':
    case 'EMPTY_STREAM':
    case 'STREAM_INTERRUPTED':
      return {
        code,
        kind: 'network',
        title: 'Response interrupted',
        message: cleanMsg,
        retryable: true,
      };
    case 'LLM_EMPTY_RESPONSE':
      return {
        code,
        kind: 'overloaded',
        title: 'Empty reply',
        message: cleanMsg,
        retryable: true,
      };
    case 'LLM_RATE_LIMITED':
    case 'HTTP_429':
      return {
        code: 'LLM_RATE_LIMITED',
        kind: 'rate_limit',
        title: 'Limit reached',
        message: cleanMsg,
        retryable: true,
        retryAfterSecs,
      };
    case 'LLM_TIMEOUT':
    case 'CHAT_TIMEOUT':
    case 'REQUEST_TIMEOUT':
    case 'DB_TIMEOUT':
      return {
        code,
        kind: 'timeout',
        title: 'Request timed out',
        message: cleanMsg,
        retryable: true,
      };
    case 'LLM_MODEL_NOT_FOUND':
    case 'LLM_MODEL_UNSUPPORTED':
      return {
        code,
        kind: 'config',
        title: 'Model unavailable',
        message: cleanMsg,
        retryable: false,
      };
    case 'LLM_NOT_CONFIGURED':
    case 'LLM_AUTH_ERROR':
      return {
        code,
        kind: 'config',
        title: 'Genie unavailable',
        message: cleanMsg,
        retryable: false,
      };
    case 'LLM_CONTEXT_TOO_LARGE':
      return {
        code,
        kind: 'validation',
        title: 'Chat is too long',
        message: cleanMsg,
        retryable: false,
      };
    case 'LLM_INVALID_REQUEST':
      return {
        code,
        kind: 'validation',
        title: "Couldn't process message",
        message: cleanMsg,
        retryable: false,
      };
    case 'LLM_OVERLOADED':
    case 'LLM_PROVIDER_ERROR':
    case 'OVERLOADED':
    case 'DB_UNAVAILABLE':
      return {
        code,
        kind: 'overloaded',
        title: 'Temporarily busy',
        message: cleanMsg,
        retryable: true,
      };
    case 'TURN_IN_PROGRESS':
      return {
        code,
        kind: 'validation',
        title: 'Still responding',
        message: cleanMsg,
        retryable: false,
      };
    case 'UNAUTHENTICATED':
    case 'FORBIDDEN':
      return {
        code,
        kind: 'auth',
        title: 'Access denied',
        message: cleanMsg,
        retryable: false,
      };
    case 'ALLERGEN_VIOLATION':
      return {
        code,
        kind: 'guardrail',
        title: 'Blocked by allergen safety',
        message: cleanMsg,
        retryable: false,
      };
    case 'DIET_VIOLATION':
      return {
        code,
        kind: 'guardrail',
        title: 'Blocked by diet setting',
        message: cleanMsg,
        retryable: false,
      };
    case 'RESTAURANT_CLOSED':
    case 'DISH_UNAVAILABLE':
      return {
        code,
        kind: 'guardrail',
        title: 'Unavailable right now',
        message: cleanMsg,
        retryable: false,
      };
    case 'MIXED_RESTAURANT_CART':
    case 'EMPTY_CART':
    case 'CONFIRMATION_INVALID':
    case 'CONFIRMATION_EXPIRED':
    case 'CONFIRMATION_ALREADY_USED':
    case 'CART_MODIFIED_AFTER_PREVIEW':
    case 'HIGH_VALUE_CONFIRMATION_REQUIRED':
    case 'ORDER_NOT_CANCELLABLE':
    case 'INVALID_INPUT':
    case 'INVALID_DIET':
    case 'INVALID_CITY':
    case 'INVALID_EMAIL':
    case 'INVALID_PASSWORD':
    case 'INVALID_BUDGET':
    case 'INVALID_QUANTITY':
    case 'INVALID_COORDINATES':
    case 'INVALID_ORDER_ID':
    case 'PAYLOAD_TOO_LARGE':
    case 'EMAIL_ALREADY_EXISTS':
      return {
        code,
        kind: 'validation',
        title: 'Action needed',
        message: cleanMsg,
        retryable: false,
      };
    default: {
      if (opts.status === 429) {
        return {
          code,
          kind: 'rate_limit',
          title: 'Limit reached',
          message: cleanMsg,
          retryable: true,
          retryAfterSecs,
        };
      }
      if (opts.status && opts.status >= 500) {
        return {
          code,
          kind: 'overloaded',
          title: 'Server error',
          message: cleanMsg,
          retryable: opts.retryable ?? true,
        };
      }
      return {
        code,
        kind: 'unknown',
        title: 'Something went wrong',
        message: cleanMsg,
        retryable: opts.retryable ?? false,
        retryAfterSecs,
      };
    }
  }
}

export function toUiError(
  err: unknown,
  fallback = 'Something went wrong. Please try again.',
): UiError {
  if (err instanceof ApiRequestError) {
    return classifyByCode(err.code, err.message, {
      status: err.status,
      retryAfterSecs: getRetryAfterSecs(err.details),
    });
  }
  if (isBrowserOffline()) {
    return classifyByCode('OFFLINE', "You're offline. Check your internet connection and try again.");
  }
  if (err instanceof Error && err.message.trim()) {
    return {
      code: 'CLIENT_ERROR',
      kind: 'unknown',
      title: 'Something went wrong',
      message: fallback,
      retryable: false,
    };
  }
  return {
    code: 'UNKNOWN_ERROR',
    kind: 'unknown',
    title: 'Something went wrong',
    message: fallback,
    retryable: false,
  };
}

export function sseErrorToUiError(
  event: Extract<ChatSseEvent, { type: 'error' }>,
): UiError {
  return classifyByCode(event.code, event.message, {
    retryable: event.retryable,
    retryAfterSecs: event.retry_after_secs,
  });
}

/** Classifies persisted assistant error text after reloading a conversation. */
export function persistedChatError(rawText: string | null): UiError {
  const message = rawText?.trim() || 'Something went wrong. Please try again.';
  const lower = message.toLowerCase();
  if (lower.includes('rate limit') || lower.includes('quota') || lower.includes('too many requests')) {
    return classifyByCode('LLM_RATE_LIMITED', message);
  }
  if (lower.includes('timed out') || lower.includes('too long')) {
    return classifyByCode('LLM_TIMEOUT', message);
  }
  if (lower.includes('model') && (lower.includes('unavailable') || lower.includes('retired') || lower.includes("isn't supported"))) {
    return classifyByCode('LLM_MODEL_NOT_FOUND', message);
  }
  if (lower.includes('conversation is too long')) {
    return classifyByCode('LLM_CONTEXT_TOO_LARGE', message);
  }
  if (lower.includes('connection') || lower.includes('unable to reach')) {
    return classifyByCode('LLM_UNAVAILABLE', message);
  }
  if (lower.includes('busy')) {
    return classifyByCode('LLM_OVERLOADED', message);
  }
  return {
    code: 'CHAT_ERROR',
    kind: 'unknown',
    title: "Couldn't finish reply",
    message,
    retryable: true,
  };
}

/** Returns a concise user-facing error message with no raw error code prefix. */
export function formatErrorMessage(err: unknown, fallback?: string): string {
  return toUiError(err, fallback).message;
}
