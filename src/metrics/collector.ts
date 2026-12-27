import { computeLatencyStats, type LatencyStats } from './statistics.js';

export type ErrorCategory =
  | 'http_3xx'
  | 'http_4xx'
  | 'http_5xx'
  | 'timeout'
  | 'connection_refused'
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
}

/**
 * Collects per-request measurements and computes aggregated load-test metrics.
 */
export class MetricsCollector {
  private totalRequests = 0;
  private successfulRequests = 0;
  private failedRequests = 0;
  private readonly latenciesMs: number[] = [];
  private readonly statusDistribution: Record<number, number> = {};
  private readonly errorCategories: Partial<Record<ErrorCategory, number>> = {};

  record(measurement: RequestMeasurement): void {
    this.totalRequests += 1;
    this.latenciesMs.push(measurement.latencyMs);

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

  getLatencies(): number[] {
    return [...this.latenciesMs];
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
      latency: computeLatencyStats(this.latenciesMs),
      statusDistribution: { ...this.statusDistribution },
      errorCategories: { ...this.errorCategories },
    };
  }
}
