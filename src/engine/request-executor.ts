import type { LoadTestConfig } from '../config/schema.js';
import type { ErrorCategory, RequestMeasurement } from '../metrics/collector.js';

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

/**
 * Executes a single HTTP/HTTPS request and measures latency, status, and errors.
 */
export async function executeHttpRequest(
  config: LoadTestConfig,
  signal: AbortSignal,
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
    await response.arrayBuffer();

    const latencyMs = performance.now() - startMs;
    const statusCode = response.status;

    if (statusCode >= 200 && statusCode < 300) {
      return {
        success: true,
        statusCode,
        latencyMs,
      };
    }

    if (statusCode >= 300 && statusCode < 400) {
      return {
        success: false,
        statusCode,
        latencyMs,
        errorCategory: 'http_3xx',
        errorMessage: `HTTP ${statusCode} (redirect not followed)`,
      };
    }

    const errorCategory: ErrorCategory = statusCode >= 500 ? 'http_5xx' : 'http_4xx';
    return {
      success: false,
      statusCode,
      latencyMs,
      errorCategory,
      errorMessage: `HTTP ${statusCode}`,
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
