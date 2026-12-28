import {
  BoundedLatencySampler,
  DEFAULT_LATENCY_RESERVOIR_SIZE,
  type LatencyStats,
} from './statistics.js';

export type ErrorCategory =
  | 'http_3xx'
  | 'http_4xx'
  | 'http_5xx'
  | 'rate_limited'
  | 'timeout'
  | 'connection_refused'
  | 'socket_error'
  | 'dns_error'
  | 'tls_error'
  | 'aborted'
  | 'network_error'
  | 'unknown';

export interface RequestMeasurement {
  success: boolean;
  statusCode?: number;
  latencyMs: number;
  errorCategory?: ErrorCategory;
  errorMessage?: string;
  attempts?: number;
  retried?: boolean;
  responseHeaders?: Record<string, string>;
  responseBody?: string;
}

export interface MetricsSummary {
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  elapsedMs: number;
  requestsPerSecond: number;
  latency: LatencyStats;
  statusDistribution: Record<number, number>;
  errorCategories: Partial<Record<ErrorCategory, number>>;
  retriedRequests?: number;
  totalRetryAttempts?: number;
}

export interface MetricsCollectorOptions {
  maxLatencySamples?: number;
}

/**
 * Collects per-request measurements in bounded memory and computes aggregated load-test metrics.
 */
export class MetricsCollector {
  private totalRequests = 0;
  private successfulRequests = 0;
  private failedRequests = 0;
  private retriedRequests = 0;
  private totalRetryAttempts = 0;
  private readonly sampler: BoundedLatencySampler;
  private statusDistribution: Record<number, number> = {};
  private errorCategories: Partial<Record<ErrorCategory, number>> = {};

  constructor(options?: MetricsCollectorOptions) {
    this.sampler = new BoundedLatencySampler(
      options?.maxLatencySamples ?? DEFAULT_LATENCY_RESERVOIR_SIZE,
    );
  }

  record(measurement: RequestMeasurement): void {
    this.totalRequests += 1;
    this.sampler.record(measurement.latencyMs);
    if (measurement.retried) {
      this.retriedRequests += 1;
    }
    if (measurement.attempts && measurement.attempts > 1) {
      this.totalRetryAttempts += measurement.attempts - 1;
    }

    if (measurement.statusCode !== undefined) {
      this.statusDistribution[measurement.statusCode] =
        (this.statusDistribution[measurement.statusCode] ?? 0) + 1;
    }

    if (measurement.success) {
      this.successfulRequests += 1;
    } else {
      this.failedRequests += 1;
      const category = measurement.errorCategory ?? 'unknown';
      this.errorCategories[category] = (this.errorCategories[category] ?? 0) + 1;
    }
  }

  getTotalRequests(): number {
    return this.totalRequests;
  }

  getLatencies(): number[] {
    return this.sampler.getSamples();
  }

  reset(): void {
    this.totalRequests = 0;
    this.successfulRequests = 0;
    this.failedRequests = 0;
    this.retriedRequests = 0;
    this.totalRetryAttempts = 0;
    this.sampler.reset();
    this.statusDistribution = {};
    this.errorCategories = {};
  }

  summarize(elapsedMs: number): MetricsSummary {
    const safeElapsedMs = Math.max(1, elapsedMs);
    const requestsPerSecond = this.totalRequests / (safeElapsedMs / 1_000);

    return {
      totalRequests: this.totalRequests,
      successfulRequests: this.successfulRequests,
      failedRequests: this.failedRequests,
      elapsedMs,
      requestsPerSecond,
      latency: this.sampler.summarize(),
      statusDistribution: { ...this.statusDistribution },
      errorCategories: { ...this.errorCategories },
      ...(this.retriedRequests > 0
        ? {
            retriedRequests: this.retriedRequests,
            totalRetryAttempts: this.totalRetryAttempts,
          }
        : {}),
    };
  }
}
