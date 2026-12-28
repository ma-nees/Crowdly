import type { LoadTestConfig, RetryPolicy } from '../config/schema.js';
import type { ErrorCategory, RequestMeasurement } from '../metrics/collector.js';

export interface ExecuteRequestOptions {
  captureResponse?: boolean;
  rng?: () => number;
}

const SAFE_RETRY_METHODS = new Set(['GET']);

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

async function executeSingleAttempt(
  config: LoadTestConfig,
  signal: AbortSignal,
  captureResponse: boolean,
): Promise<RequestMeasurement> {
  const startMs = performance.now();
  const timeoutController = new AbortController();
  const timeoutId = setTimeout(() => timeoutController.abort(), config.timeoutMs);

  const combinedSignal = AbortSignal.any([signal, timeoutController.signal]);

  try {
    const headers: Record<string, string> = { ...config.headers };
    let body: string | undefined;

    if (config.body !== undefined && config.method !== 'GET') {
      body = typeof config.body === 'string' ? config.body : JSON.stringify(config.body);
      if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
        headers['Content-Type'] = 'application/json';
      }
    }

    const response = await fetch(config.url, {
      method: config.method,
      headers,
      body,
      signal: combinedSignal,
      redirect: 'manual',
    });

    // Drain body so underlying socket is cleanly released
    const rawBuf = await response.arrayBuffer();
    const latencyMs = performance.now() - startMs;
    const statusCode = response.status;

    let responseHeaders: Record<string, string> | undefined;
    let responseBody: string | undefined;
    if (captureResponse) {
      responseHeaders = {};
      response.headers.forEach((value, key) => {
        responseHeaders![key.toLowerCase()] = value;
      });
      // Handle Set-Cookie arrays explicitly if available
      const setCookies =
        typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
      if (setCookies.length > 0) {
        responseHeaders['set-cookie'] = setCookies.join('\n');
      }
      responseBody = Buffer.from(rawBuf).toString('utf8');
    }

    if (statusCode >= 200 && statusCode < 300) {
      return {
        success: true,
        statusCode,
        latencyMs,
        ...(captureResponse ? { responseHeaders, responseBody } : {}),
      };
    }

    if (statusCode >= 300 && statusCode < 400) {
      return {
        success: false,
        statusCode,
        latencyMs,
        errorCategory: 'http_3xx',
        errorMessage: `HTTP ${statusCode} (redirect not followed)`,
        ...(captureResponse ? { responseHeaders, responseBody } : {}),
      };
    }

    const errorCategory: ErrorCategory = statusCode >= 500 ? 'http_5xx' : 'http_4xx';
    return {
      success: false,
      statusCode,
      latencyMs,
      errorCategory,
      errorMessage: `HTTP ${statusCode}`,
      ...(captureResponse ? { responseHeaders, responseBody } : {}),
    };
  } catch (error) {
    const latencyMs = performance.now() - startMs;
    const timedOut = timeoutController.signal.aborted && !signal.aborted;
    const { category, message } = classifyNetworkError(error, timedOut);

    return {
      success: false,
      latencyMs,
      errorCategory: category,
      errorMessage: message,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Executes an HTTP/HTTPS request with optional bounded retry/backoff policy,
 * measuring latency, status, and errors.
 */
export async function executeHttpRequest(
  config: LoadTestConfig,
  signal: AbortSignal,
  options?: ExecuteRequestOptions,
): Promise<RequestMeasurement> {
  const captureResponse = options?.captureResponse ?? false;
  const policy = config.retry;
  const maxRetries = policy?.maxRetries ?? 0;

  let attempts = 0;
  let lastMeasurement: RequestMeasurement;

  while (true) {
    attempts += 1;
    lastMeasurement = await executeSingleAttempt(config, signal, captureResponse);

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
