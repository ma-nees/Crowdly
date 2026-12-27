import { redactUrl } from '../reports/serializers.js';

const LOCALHOST_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

const SENSITIVE_HEADER_PATTERNS = [
  'authorization',
  'token',
  'secret',
  'key',
  'password',
  'cookie',
  'credential',
  'session',
];

function isSensitiveHeader(name: string): boolean {
  const lower = name.toLowerCase();
  return SENSITIVE_HEADER_PATTERNS.some((pattern) => lower.includes(pattern));
}

/**
 * Checks whether a hostname refers to a local loopback/development target.
 */
export function isLocalhostTarget(urlString: string): boolean {
  const parsed = new URL(urlString);
  return LOCALHOST_HOSTNAMES.has(parsed.hostname.toLowerCase());
}

/**
 * Validates that the target URL uses HTTP/HTTPS and that deployed targets
 * have explicit authorization acknowledgement.
 */
export function validateTargetSafety(urlString: string, authorized: boolean): void {
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    throw new Error(`Invalid target URL: "${redactUrl(urlString)}"`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      `Unsupported protocol "${parsed.protocol}". Only http: and https: are supported.`,
    );
  }

  if (!isLocalhostTarget(urlString) && !authorized) {
    throw new Error(
      `Target "${parsed.hostname}" is a non-localhost/deployed endpoint. ` +
        'Pass --authorized (or set authorized: true) to confirm you own or are authorized to test this target.',
    );
  }
}

/**
 * Returns a copy of headers with sensitive values redacted for safe logging.
 */
export function redactHeaders(headers: Record<string, string>): Record<string, string> {
  const redacted: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (isSensitiveHeader(key)) {
      redacted[key] = '[REDACTED]';
    } else {
      redacted[key] = value;
    }
  }
  return redacted;
}
