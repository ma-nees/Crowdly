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

/**
 * Redacts sensitive query parameter values from a URL string.
 */
export function redactUrl(urlString: string): string {
  try {
    const parsed = new URL(urlString);
    if (parsed.username) {
      parsed.username = '[REDACTED]';
    }
    if (parsed.password) {
      parsed.password = '[REDACTED]';
    }
    for (const [key] of parsed.searchParams.entries()) {
      if (SENSITIVE_QUERY_PARAMS.has(key.toLowerCase())) {
        parsed.searchParams.set(key, '[REDACTED]');
      }
    }
    return parsed.toString();
  } catch {
    return sanitizeErrorMessage(urlString.replace(/:\/\/[^/@\s]+@/g, '://[REDACTED]@'));
  }
}

/**
 * Sanitizes network/HTTP error messages by redacting embedded URLs and credential patterns
 * while preserving error codes and diagnostic context.
 */
export function sanitizeErrorMessage(message: string): string {
  let sanitized = message.replace(/https?:\/\/[^\s"'<>]+/gi, (match) => redactUrl(match));
  sanitized = sanitized.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [REDACTED]');
  sanitized = sanitized.replace(
    /\b(token|access_token|api_key|apikey|client_secret|secret|password|passwd|signature|sig|cookie|session)=([^\s&;"']+)/gi,
    '$1=[REDACTED]',
  );
  return sanitized;
}
