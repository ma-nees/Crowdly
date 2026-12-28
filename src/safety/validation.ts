import { lookup } from 'node:dns/promises';
import net from 'node:net';
import { redactUrl } from '../reports/serializers.js';

const LOCALHOST_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const METADATA_HOSTNAMES = new Set([
  'metadata.google.internal',
  'metadata.goog',
  '169.254.169.254',
]);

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

export type TargetEnvironment = 'development' | 'staging' | 'production';

export interface TargetSafetyOptions {
  authorized?: boolean;
  allowPrivate?: boolean;
  environment?: TargetEnvironment;
  confirmProduction?: boolean;
}

export type DnsLookupFn = (
  hostname: string,
  options: { all: true },
) => Promise<Array<{ address: string; family: number }>>;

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
 * Returns true if an IPv4 or IPv6 address belongs to private, loopback,
 * link-local, CGNAT, or cloud-metadata ranges.
 */
export function isPrivateOrMetadataIp(ip: string): { restricted: boolean; isMetadata: boolean } {
  const trimmed = ip.replace(/^\[|\]$/g, '').toLowerCase();

  // Handle IPv4-mapped IPv6 (e.g. ::ffff:169.254.169.254)
  if (trimmed.startsWith('::ffff:')) {
    const v4Part = trimmed.slice('::ffff:'.length);
    if (net.isIPv4(v4Part)) {
      return isPrivateOrMetadataIp(v4Part);
    }
  }

  if (net.isIPv4(trimmed)) {
    const parts = trimmed.split('.').map(Number);
    const [a = 0, b = 0] = parts;
    if (a === 169 && b === 254) {
      return { restricted: true, isMetadata: true };
    }
    if (
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a === 127 ||
      a === 0 ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return { restricted: true, isMetadata: false };
    }
    return { restricted: false, isMetadata: false };
  }

  if (net.isIPv6(trimmed)) {
    if (
      trimmed === '::1' ||
      trimmed === '::' ||
      trimmed.startsWith('fc') ||
      trimmed.startsWith('fd') ||
      trimmed.startsWith('fe80:')
    ) {
      return { restricted: true, isMetadata: false };
    }
  }

  return { restricted: false, isMetadata: false };
}

function assertIpAllowed(
  ip: string,
  hostname: string,
  isLocalhost: boolean,
  allowPrivate: boolean,
): void {
  const check = isPrivateOrMetadataIp(ip);
  if (check.isMetadata) {
    throw new Error(
      `Blocked cloud metadata / link-local target "${hostname}" (${ip}) for SSRF protection.`,
    );
  }
  if (check.restricted && !isLocalhost && !allowPrivate) {
    throw new Error(
      `Target "${hostname}" resolves to private/restricted IP "${ip}". Pass --allow-private (alongside --authorized) to permit private-network testing.`,
    );
  }
}

/**
 * Validates that the target URL uses HTTP/HTTPS, enforces production confirmation,
 * blocks private/metadata literal IPs unless permitted, and requires --authorized
 * for non-localhost targets.
 */
export function validateTargetSafety(
  urlString: string,
  authorizedOrOptions: boolean | TargetSafetyOptions = false,
): void {
  const opts: TargetSafetyOptions =
    typeof authorizedOrOptions === 'boolean'
      ? { authorized: authorizedOrOptions }
      : authorizedOrOptions;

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

  const host = parsed.hostname.toLowerCase();
  const bareHost = host.replace(/^\[|\]$/g, '');
  const isLocalhost = LOCALHOST_HOSTNAMES.has(host);

  if (METADATA_HOSTNAMES.has(bareHost)) {
    throw new Error(`Blocked cloud metadata hostname "${host}" for SSRF protection.`);
  }

  if (net.isIP(bareHost) !== 0) {
    assertIpAllowed(bareHost, host, isLocalhost, Boolean(opts.allowPrivate));
  }

  if (!isLocalhost && !opts.authorized) {
    throw new Error(
      `Target "${parsed.hostname}" is a non-localhost/deployed endpoint. ` +
        'Pass --authorized (or set authorized: true) to confirm you own or are authorized to test this target.',
    );
  }

  if (opts.environment === 'production' && !opts.confirmProduction) {
    throw new Error(
      'Target environment is marked as "production". Pass --confirm-production (or set target.confirmProduction: true) to confirm production load testing.',
    );
  }
}

/**
 * Resolves DNS for a target URL and validates every returned IP address to mitigate
 * DNS rebinding and private-network SSRF bypasses.
 */
export async function resolveAndValidateTargetSafety(
  urlString: string,
  options: TargetSafetyOptions = {},
  lookupFn: DnsLookupFn = lookup,
): Promise<void> {
  validateTargetSafety(urlString, options);
  const parsed = new URL(urlString);
  const host = parsed.hostname.toLowerCase();
  const bareHost = host.replace(/^\[|\]$/g, '');

  if (LOCALHOST_HOSTNAMES.has(host) || net.isIP(bareHost) !== 0) {
    return;
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await lookupFn(bareHost, { all: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`DNS resolution failed for "${bareHost}": ${msg}`, { cause: err });
  }

  for (const rec of records) {
    assertIpAllowed(rec.address, bareHost, false, Boolean(options.allowPrivate));
  }
}

/**
 * Revalidates a redirect Location header against target safety & DNS SSRF rules.
 */
export async function revalidateRedirectLocation(
  locationHeader: string,
  baseUrl: string,
  options: TargetSafetyOptions = {},
  lookupFn: DnsLookupFn = lookup,
): Promise<string> {
  const resolved = new URL(locationHeader, baseUrl).toString();
  await resolveAndValidateTargetSafety(resolved, options, lookupFn);
  return resolved;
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
