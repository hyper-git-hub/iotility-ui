import { HttpErrorResponse } from '@angular/common/http';

const GENERIC_TEXT = 'Something went wrong. Please try again.';
const CONNECTION_TEXT = "Couldn't connect to the server. Check your internet connection and try again.";
const TIMEOUT_TEXT = 'The server took too long to respond. Please try again.';
const TIMEOUT_STATUSES = new Set([408, 504, 522, 524]);
/** Answered by the gateway or CDN, not the API: a plain-text body here is theirs ("error code: 522"). */
const GATEWAY_STATUSES = new Set([502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 527]);
/** Longer than any message meant for a person: a stack trace or a dump. */
const MAX_LENGTH = 400;
/** Keys that say "the whole request", so they aren't shown in front of their message. */
const UNLABELLED_KEYS = new Set(['error', 'errors', 'message', 'detail', 'non_field_errors', '__all__']);

/**
 * What to tell the user about a failed request: the API's own words when it sent any, else what is known
 * about the failure (no connection, timeout), else `fallback`. The generic default suits dialogs, whose title
 * already says what failed; pass a fallback where the text stands alone.
 *
 * Takes an HTTP error, or a response body that reports a failure. `data.error` (a sentence, a list, or
 * field → messages) is the actual reason, so it wins over the envelope's `message`.
 */
export function apiErrorText(source: unknown, fallback = GENERIC_TEXT): string {
  if (!(source instanceof HttpErrorResponse)) return bodyText(source) || fallback;
  const gatewayText = typeof source.error === 'string' && GATEWAY_STATUSES.has(source.status);
  const text = gatewayText ? '' : bodyText(source.error);
  if (text) return text;
  if (source.status === 0) return CONNECTION_TEXT;
  if (TIMEOUT_STATUSES.has(source.status)) return TIMEOUT_TEXT;
  return fallback;
}

function bodyText(body: unknown): string {
  if (typeof body === 'string') return readable(body);
  if (!body || typeof body !== 'object') return '';
  const { data, errors, message, detail, error } = body as Record<string, unknown>;
  const reason = data && typeof data === 'object' ? (data as Record<string, unknown>)['error'] : undefined;
  for (const candidate of [reason, errors, message, detail, error]) {
    const text = readable(flatten(candidate));
    if (text) return text;
  }
  return '';
}

/** A sentence, a list of them, or field → messages, as one line. */
function flatten(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) return value.map(flatten).filter(Boolean).join(' ');
  if (!value || typeof value !== 'object' || value instanceof Error) return '';
  return Object.entries(value)
    .map(([key, entry]) => {
      const text = flatten(entry);
      const label = key.replace(/_/g, ' ').trim();
      // "This field is required." says nothing without the field; "Phone already exists." does.
      const needsLabel = text && !UNLABELLED_KEYS.has(key) && !text.toLowerCase().includes(label.toLowerCase());
      return needsLabel ? `${label.charAt(0).toUpperCase()}${label.slice(1)}: ${text}` : text;
    })
    .filter(Boolean)
    .join(' ');
}

/** The text if a person can read it; HTML error pages, stack traces and dumps are not messages. */
function readable(text: string): string {
  const value = text.trim();
  const unusable =
    value.length > MAX_LENGTH || /^<|<\/?(html|body|!doctype)\b|^Traceback \(|^Http failure |^error code: \d+$/i.test(value);
  return unusable ? '' : value;
}
