const SENSITIVE_QUERY_PARAMS = new Set([
  'token',
  'access_token',
  'refresh_token',
  'api_key',
  'apikey',
  'key',
  'secret',
  'client_secret',
  'signature',
  'sig',
  'password',
  'passwd',
  'auth',
  'authorization',
  'session',
  'session_id',
  'sid',
  'jwt',
]);

/**
 * Escapes untrusted text for safe insertion into HTML text or attributes.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Serializes JSON for safe embedding inside an HTML <script> tag,
 * preventing </script> breakout and HTML injection.
 */
export function safeJsonForHtml(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Pure, non-recursive credential redactor for raw text and malformed URLs.
 * Must NEVER call redactUrl() or sanitizeErrorMessage().
 */
function encodeQueryParamName(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function redactCredentialsInText(value: string, extraSensitiveParams?: Iterable<string>): string {
  let sanitized = value.replace(/:\/\/[^/@\s]+@/g, '://[REDACTED]@');
  sanitized = sanitized.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [REDACTED]');
  const extraSet = new Set<string>();
  if (extraSensitiveParams) {
    for (const raw of extraSensitiveParams) {
      const trimmed = raw.trim();
      if (trimmed.length === 0) continue;
      extraSet.add(trimmed);
      const encoded = encodeQueryParamName(trimmed);
      if (encoded !== trimmed) {
        extraSet.add(encoded);
      }
    }
  }
  const extraList = Array.from(extraSet)
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp);
  const baseNames =
    'access_token|refresh_token|client_secret|authorization|session_id|signature|password|api_key|apikey|session|passwd|cookie|secret|token|auth|sig|sid|jwt|key';
  const pattern = extraList.length > 0 ? `${extraList.join('|')}|${baseNames}` : baseNames;
  const regex = new RegExp(`(^|[?&#;\\s"'(\\[,])(${pattern})=([^\\s&;"'#)]+)`, 'gi');
  sanitized = sanitized.replace(regex, '$1$2=[REDACTED]');
  return sanitized;
}

/**
 * Dedicated, non-recursive fallback for malformed URLs that fail `new URL()`.
 */
export function redactMalformedUrl(
  urlString: string,
  extraSensitiveParams?: Iterable<string>,
): string {
  return redactCredentialsInText(urlString, extraSensitiveParams);
}

/**
 * Redacts credentials and sensitive query parameter values from a URL string.
 * Never throws on malformed input and never recurses back into sanitizeErrorMessage().
 */
export function redactUrl(urlString: string, extraSensitiveParams?: Iterable<string>): string {
  const sensitiveSet = new Set(SENSITIVE_QUERY_PARAMS);
  if (extraSensitiveParams) {
    for (const p of extraSensitiveParams) {
      const lower = p.trim().toLowerCase();
      if (lower.length > 0) {
        sensitiveSet.add(lower);
        if (lower.includes('+')) {
          sensitiveSet.add(lower.replace(/\+/g, ' '));
        }
      }
    }
  }

  try {
    const parsed = new URL(urlString);
    if (parsed.username) {
      parsed.username = '[REDACTED]';
    }
    if (parsed.password) {
      parsed.password = '[REDACTED]';
    }
    for (const [key] of parsed.searchParams.entries()) {
      if (sensitiveSet.has(key.toLowerCase())) {
        parsed.searchParams.set(key, '[REDACTED]');
      }
    }
    return parsed.toString();
  } catch {
    return redactMalformedUrl(urlString, sensitiveSet);
  }
}

/**
 * Sanitizes network/HTTP error messages by redacting embedded URLs and credential patterns
 * while preserving error codes and diagnostic context.
 * Strictly acyclic: sanitizeErrorMessage -> redactUrl -> redactMalformedUrl -> redactCredentialsInText.
 */
export function sanitizeErrorMessage(
  message: string,
  extraSensitiveParams?: Iterable<string>,
): string {
  const withRedactedUrls = message.replace(/https?:\/\/[^\s"'<>]+/gi, (match) =>
    redactUrl(match, extraSensitiveParams),
  );
  return redactCredentialsInText(withRedactedUrls, extraSensitiveParams);
}
