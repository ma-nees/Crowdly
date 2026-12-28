import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import type { LoadTestConfig, RetryPolicy } from '../config/schema.js';
import type { ErrorCategory, RequestMeasurement } from '../metrics/collector.js';
import { isPrivateOrMetadataIp, type DnsLookupFn } from '../safety/validation.js';

export interface ExecuteRequestOptions {
  captureResponse?: boolean;
  rng?: () => number;
  lookupFn?: DnsLookupFn;
}

const SAFE_RETRY_METHODS = new Set(['GET']);
const LOCALHOST_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function sleepWithAbort(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) {
    return Promise.resolve(false);
  }
  if (ms <= 0) {
    return Promise.resolve(true);
  }
  return new Promise<boolean>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(!signal.aborted);
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function classifyNetworkError(
  error: unknown,
  timedOut: boolean,
): {
  category: ErrorCategory;
  message: string;
} {
  if (timedOut) {
    return { category: 'timeout', message: 'Request timed out' };
  }

  if (error instanceof Error) {
    if (error.name === 'AbortError') {
      return { category: 'aborted', message: 'Request aborted' };
    }

    const cause = (error as Error & { cause?: { code?: string; message?: string } }).cause;
    const code = cause?.code ?? (error as Error & { code?: string }).code ?? '';
    const msg = cause?.message ?? error.message;

    if (code === 'ECONNREFUSED') {
      return { category: 'connection_refused', message: msg };
    }
    if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
      return { category: 'dns_error', message: msg };
    }
    if (
      code.startsWith('ERR_TLS') ||
      code.startsWith('CERT_') ||
      code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'
    ) {
      return { category: 'tls_error', message: msg };
    }
    if (code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'ETIMEDOUT') {
      return { category: 'timeout', message: msg };
    }
    if (
      code === 'ECONNRESET' ||
      code === 'EPIPE' ||
      code === 'ECONNABORTED' ||
      code === 'ENETUNREACH' ||
      code === 'EHOSTUNREACH' ||
      code.startsWith('ERR_SOCKET_')
    ) {
      return { category: 'socket_error', message: msg };
    }
    return { category: 'network_error', message: msg };
  }

  return { category: 'unknown', message: String(error) };
}

function shouldRetryMeasurement(
  measurement: RequestMeasurement,
  method: string,
  policy: RetryPolicy,
): boolean {
  if (measurement.success) {
    return false;
  }
  if (!SAFE_RETRY_METHODS.has(method) && !policy.allowUnsafeMethods) {
    return false;
  }
  if (measurement.errorCategory === 'aborted') {
    return false;
  }
  if (measurement.statusCode !== undefined) {
    return policy.retryOnStatuses.includes(measurement.statusCode);
  }
  return policy.retryOnNetworkError;
}

export function computeBackoffDelayMs(
  retryIndex: number,
  policy: RetryPolicy,
  rng: () => number = Math.random,
): number {
  const exp = Math.min(policy.maxBackoffMs, policy.backoffMs * 2 ** retryIndex);
  if (!policy.jitter) {
    return exp;
  }
  // Full jitter in [0.5 * exp, exp] to prevent retry storms while keeping progress bounded
  const factor = 0.5 + 0.5 * Math.min(1, Math.max(0, rng()));
  return Math.max(1, Math.floor(exp * factor));
}

function createPinnedLookup(
  isLocalhost: boolean,
  allowPrivate: boolean,
  lookupFn: DnsLookupFn,
): http.RequestOptions['lookup'] {
  return (hostname, _options, callback) => {
    const bareHost = hostname.toLowerCase().replace(/^\[|\]$/g, '');

    if (net.isIP(bareHost) !== 0) {
      const check = isPrivateOrMetadataIp(bareHost);
      if (check.isMetadata) {
        callback(
          new Error(`Blocked cloud metadata / link-local target "${hostname}" (${bareHost})`),
          '',
          4,
        );
        return;
      }
      if (check.restricted && !isLocalhost && !allowPrivate) {
        callback(
          new Error(
            `Target "${hostname}" resolves to private/restricted IP "${bareHost}". Pass --allow-private to permit.`,
          ),
          '',
          4,
        );
        return;
      }
      callback(null, bareHost, net.isIPv6(bareHost) ? 6 : 4);
      return;
    }

    lookupFn(bareHost, { all: true })
      .then((records) => {
        if (records.length === 0) {
          const err = new Error(
            `DNS returned no addresses for "${bareHost}"`,
          ) as NodeJS.ErrnoException;
          err.code = 'ENOTFOUND';
          callback(err, '', 4);
          return;
        }
        // Validate every returned address before selecting one for TCP connect()
        for (const rec of records) {
          const check = isPrivateOrMetadataIp(rec.address);
          if (check.isMetadata) {
            callback(
              new Error(
                `Blocked cloud metadata / link-local IP "${rec.address}" resolved for "${bareHost}"`,
              ),
              '',
              4,
            );
            return;
          }
          if (check.restricted && !isLocalhost && !allowPrivate) {
            callback(
              new Error(
                `Target "${bareHost}" resolved to private/restricted IP "${rec.address}". Pass --allow-private to permit.`,
              ),
              '',
              4,
            );
            return;
          }
        }
        const chosen = records[0]!;
        callback(null, chosen.address, chosen.family);
      })
      .catch((err: unknown) => {
        callback(err instanceof Error ? err : new Error(String(err)), '', 4);
      });
  };
}

async function serializeBody(
  body: unknown,
  method: string,
  headers: Record<string, string>,
): Promise<Buffer | undefined> {
  if (body === undefined || method === 'GET') {
    return undefined;
  }
  if (Buffer.isBuffer(body)) {
    return body;
  }
  if (typeof body === 'string') {
    if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
      headers['Content-Type'] = 'application/json';
    }
    return Buffer.from(body, 'utf8');
  }
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    // Use native Response serialization so boundary is always RFC-compliant
    const res = new Response(body);
    const ct = res.headers.get('content-type');
    if (ct) {
      for (const k of Object.keys(headers)) {
        if (k.toLowerCase() === 'content-type') delete headers[k];
      }
      headers['Content-Type'] = ct;
    }
    const buf = await res.arrayBuffer();
    return Buffer.from(buf);
  }
  if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
    headers['Content-Type'] = 'application/json';
  }
  return Buffer.from(JSON.stringify(body), 'utf8');
}

async function executeSingleAttempt(
  config: LoadTestConfig,
  signal: AbortSignal,
  captureResponse: boolean,
  lookupFn: DnsLookupFn,
): Promise<RequestMeasurement> {
  const startMs = performance.now();
  const parsedUrl = new URL(config.url);
  const isHttps = parsedUrl.protocol === 'https:';
  const hostLower = parsedUrl.hostname.toLowerCase();
  const isLocalhost = LOCALHOST_HOSTNAMES.has(hostLower);

  const headers: Record<string, string> = { ...config.headers };
  const payloadBuf = await serializeBody(config.body, config.method, headers);
  if (payloadBuf && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-length')) {
    headers['Content-Length'] = String(payloadBuf.byteLength);
  }

  let timedOut = false;
  let connectTimedOut = false;
  let connectTimer: ReturnType<typeof setTimeout> | undefined;
  let totalTimer: ReturnType<typeof setTimeout> | undefined;

  return new Promise<RequestMeasurement>((resolve) => {
    let settled = false;
    const finish = (measurement: RequestMeasurement) => {
      if (settled) return;
      settled = true;
      if (connectTimer) clearTimeout(connectTimer);
      if (totalTimer) clearTimeout(totalTimer);
      signal.removeEventListener('abort', onExternalAbort);
      resolve(measurement);
    };

    const transport = isHttps ? https : http;
    const reqOptions: https.RequestOptions = {
      protocol: parsedUrl.protocol,
      hostname: parsedUrl.hostname.replace(/^\[|\]$/g, ''),
      port: parsedUrl.port ? Number(parsedUrl.port) : isHttps ? 443 : 80,
      path: `${parsedUrl.pathname}${parsedUrl.search}`,
      method: config.method,
      headers,
      lookup: createPinnedLookup(isLocalhost, Boolean(config.allowPrivate), lookupFn),
      ...(isHttps ? { servername: parsedUrl.hostname.replace(/^\[|\]$/g, '') } : {}),
    };

    const req = transport.request(reqOptions, (res) => {
      if (connectTimer) {
        clearTimeout(connectTimer);
        connectTimer = undefined;
      }

      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => {
        if (captureResponse) {
          chunks.push(chunk);
        }
      });
      res.on('end', () => {
        const latencyMs = performance.now() - startMs;
        const statusCode = res.statusCode ?? 0;

        let responseHeaders: Record<string, string> | undefined;
        let responseBody: string | undefined;
        if (captureResponse) {
          responseHeaders = {};
          for (const [k, v] of Object.entries(res.headers)) {
            if (v === undefined) continue;
            responseHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join('\n') : v;
          }
          responseBody = Buffer.concat(chunks).toString('utf8');
        }

        if (statusCode >= 200 && statusCode < 300) {
          finish({
            success: true,
            statusCode,
            latencyMs,
            ...(captureResponse ? { responseHeaders, responseBody } : {}),
          });
          return;
        }
        if (statusCode >= 300 && statusCode < 400) {
          finish({
            success: false,
            statusCode,
            latencyMs,
            errorCategory: 'http_3xx',
            errorMessage: `HTTP ${statusCode} (redirect not followed)`,
            ...(captureResponse ? { responseHeaders, responseBody } : {}),
          });
          return;
        }
        const errorCategory: ErrorCategory =
          statusCode === 429 ? 'rate_limited' : statusCode >= 500 ? 'http_5xx' : 'http_4xx';
        const errorMessage = statusCode === 429 ? 'HTTP 429 (rate limited)' : `HTTP ${statusCode}`;
        finish({
          success: false,
          statusCode,
          latencyMs,
          errorCategory,
          errorMessage,
          ...(captureResponse ? { responseHeaders, responseBody } : {}),
        });
      });
      res.on('error', (err) => {
        const latencyMs = performance.now() - startMs;
        const { category, message } = classifyNetworkError(err, timedOut || connectTimedOut);
        finish({ success: false, latencyMs, errorCategory: category, errorMessage: message });
      });
    });

    const onExternalAbort = () => {
      const abortErr = new Error('Request aborted');
      abortErr.name = 'AbortError';
      req.destroy(abortErr);
    };
    if (signal.aborted) {
      onExternalAbort();
      return;
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });

    totalTimer = setTimeout(() => {
      timedOut = true;
      req.destroy(new Error('Request timed out'));
    }, config.timeoutMs);

    if (config.connectTimeoutMs !== undefined) {
      req.on('socket', (socket) => {
        if (!socket.connecting) return;
        const clearConnect = () => {
          if (connectTimer) {
            clearTimeout(connectTimer);
            connectTimer = undefined;
          }
        };
        connectTimer = setTimeout(() => {
          connectTimedOut = true;
          const err = new Error('Connection timed out') as NodeJS.ErrnoException;
          err.code = 'UND_ERR_CONNECT_TIMEOUT';
          socket.destroy(err);
          req.destroy(err);
        }, config.connectTimeoutMs);
        socket.once(isHttps ? 'secureConnect' : 'connect', clearConnect);
        socket.once('close', clearConnect);
      });
    }

    req.on('error', (err) => {
      const latencyMs = performance.now() - startMs;
      const { category, message } = classifyNetworkError(err, timedOut || connectTimedOut);
      finish({
        success: false,
        latencyMs,
        errorCategory: category,
        errorMessage: connectTimedOut ? 'Connection timed out' : message,
      });
    });

    if (payloadBuf) {
      req.write(payloadBuf);
    }
    req.end();
  });
}

/**
 * Executes an HTTP/HTTPS request with DNS-pinned SSRF protection, optional
 * independent connect timeout, manual redirect handling, and bounded retry/backoff.
 */
export async function executeHttpRequest(
  config: LoadTestConfig,
  signal: AbortSignal,
  options?: ExecuteRequestOptions,
): Promise<RequestMeasurement> {
  const captureResponse = options?.captureResponse ?? false;
  const lookupFn = options?.lookupFn ?? dnsLookup;
  const policy = config.retry;
  const maxRetries = policy?.maxRetries ?? 0;

  let attempts = 0;
  let lastMeasurement: RequestMeasurement;

  while (true) {
    attempts += 1;
    lastMeasurement = await executeSingleAttempt(config, signal, captureResponse, lookupFn);

    if (
      !policy ||
      attempts > maxRetries ||
      signal.aborted ||
      !shouldRetryMeasurement(lastMeasurement, config.method, policy)
    ) {
      return {
        ...lastMeasurement,
        attempts,
        retried: attempts > 1,
      };
    }

    const delayMs = computeBackoffDelayMs(attempts - 1, policy, options?.rng);
    const continued = await sleepWithAbort(delayMs, signal);
    if (!continued) {
      return {
        ...lastMeasurement,
        attempts,
        retried: attempts > 1,
      };
    }
  }
}
