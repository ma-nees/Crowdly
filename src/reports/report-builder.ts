import type { LoadTestResult } from '../engine/engine.js';
import { redactHeaders } from '../safety/validation.js';
import { analyzeBreakingPoint } from './breaking-point.js';
import { redactUrl } from './serializers.js';
import {
  REPORT_SCHEMA_VERSION,
  type PerformanceInsight,
  type ReportData,
  type ReportGeneratorOptions,
} from './types.js';

/**
 * Generates evidence-backed performance insights from actual load-test measurements.
 * Clearly separates confirmed observations from unverified hypotheses.
 */
export function generateInsights(result: LoadTestResult): PerformanceInsight[] {
  const { metrics, config, terminationReason } = result;
  const insights: PerformanceInsight[] = [];

  if (metrics.totalRequests === 0) {
    insights.push({
      severity: 'info',
      title: 'No requests completed',
      observation:
        'Total completed requests is 0; no latency or error-rate conclusions can be drawn.',
    });
    return insights;
  }

  const errorRate = (metrics.failedRequests / metrics.totalRequests) * 100;

  if (errorRate >= 5) {
    insights.push({
      severity: 'critical',
      title: 'Elevated error rate',
      observation: `${metrics.failedRequests} of ${metrics.totalRequests} requests failed (${errorRate.toFixed(1)}%).`,
      hypothesis:
        'Possible causes include server overload, rate limiting, or invalid request configuration; inspect error categories and server logs.',
    });
  } else if (errorRate > 0) {
    insights.push({
      severity: 'warning',
      title: 'Non-zero request failures',
      observation: `${metrics.failedRequests} of ${metrics.totalRequests} requests failed (${errorRate.toFixed(1)}%).`,
    });
  }

  if ((metrics.errorCategories.http_5xx ?? 0) > 0) {
    insights.push({
      severity: 'critical',
      title: 'HTTP 5xx server errors detected',
      observation: `Recorded ${metrics.errorCategories.http_5xx} HTTP 5xx responses.`,
      hypothesis:
        'The target application or an upstream dependency may be failing under this load; check application error logs.',
    });
  }

  if ((metrics.errorCategories.timeout ?? 0) > 0) {
    insights.push({
      severity: 'warning',
      title: 'Request timeouts occurred',
      observation: `${metrics.errorCategories.timeout} requests exceeded the configured ${config.timeoutMs}ms timeout.`,
      hypothesis:
        'Slow request processing or resource contention may be delaying responses beyond the timeout threshold.',
    });
  }

  if ((metrics.errorCategories.rate_limited ?? 0) > 0) {
    insights.push({
      severity: 'warning',
      title: 'Rate limiting detected (HTTP 429)',
      observation: `${metrics.errorCategories.rate_limited} requests received HTTP 429 Too Many Requests.`,
      hypothesis:
        'Target API or upstream gateway rate limits were exceeded; reduce target RPS, add backoff retries, or coordinate with API owners.',
    });
  }

  if ((metrics.errorCategories.socket_error ?? 0) > 0) {
    insights.push({
      severity: 'critical',
      title: 'Socket errors detected',
      observation: `${metrics.errorCategories.socket_error} requests failed due to reset, closed, or unreachable sockets.`,
      hypothesis:
        'Server keep-alive timeouts, reverse-proxy worker restarts, or OS ephemeral port/file-descriptor exhaustion may be closing connections.',
    });
  }

  if ((metrics.errorCategories.dns_error ?? 0) > 0) {
    insights.push({
      severity: 'critical',
      title: 'DNS resolution errors detected',
      observation: `${metrics.errorCategories.dns_error} requests failed DNS lookup.`,
      hypothesis:
        'Local DNS resolver rate limits, transient lookup failures, or an invalid hostname may be causing resolution failures.',
    });
  }

  if ((metrics.errorCategories.tls_error ?? 0) > 0) {
    insights.push({
      severity: 'critical',
      title: 'TLS/certificate errors detected',
      observation: `${metrics.errorCategories.tls_error} requests failed TLS handshake or certificate verification.`,
      hypothesis:
        'Expired, self-signed, or mismatched certificates, or TLS session exhaustion under load, may be rejecting connections.',
    });
  }

  if ((metrics.errorCategories.connection_refused ?? 0) > 0) {
    insights.push({
      severity: 'critical',
      title: 'Connection refused errors',
      observation: `${metrics.errorCategories.connection_refused} requests were refused at the TCP level.`,
      hypothesis:
        'The target server may not be listening, or its connection backlog/socket limit may be exhausted.',
    });
  }

  if (metrics.latency.p95Ms > 1_000) {
    insights.push({
      severity: 'warning',
      title: 'High P95 tail latency',
      observation: `P95 latency reached ${metrics.latency.p95Ms.toFixed(1)}ms (P50: ${metrics.latency.p50Ms.toFixed(1)}ms).`,
      hypothesis:
        'Tail latency spikes may indicate queueing, slow downstream queries, or garbage collection pauses.',
    });
  }

  if (terminationReason === 'cancelled') {
    insights.push({
      severity: 'info',
      title: 'Test cancelled early',
      observation: `The test was stopped via cancellation after ${(metrics.elapsedMs / 1_000).toFixed(2)}s.`,
    });
  }

  if (insights.length === 0) {
    insights.push({
      severity: 'info',
      title: 'All requests succeeded',
      observation: `${metrics.successfulRequests} of ${metrics.totalRequests} requests succeeded with P95 latency of ${metrics.latency.p95Ms.toFixed(1)}ms.`,
    });
  }

  return insights;
}

/**
 * Builds a deterministic, redacted ReportData object from a completed LoadTestResult.
 */
export function buildReportData(
  result: LoadTestResult,
  options?: Pick<
    ReportGeneratorOptions,
    'startedAt' | 'endedAt' | 'generatedAt' | 'sensitiveQueryParams' | 'thresholdEvaluation'
  >,
): ReportData {
  const endedAt = options?.endedAt ?? new Date();
  const startedAt =
    options?.startedAt ?? new Date(endedAt.getTime() - Math.max(0, result.metrics.elapsedMs));
  const generatedAt = options?.generatedAt ?? new Date();

  const total = result.metrics.totalRequests;
  const errorRatePercent = total > 0 ? (result.metrics.failedRequests / total) * 100 : 0;

  return {
    schemaVersion: REPORT_SCHEMA_VERSION,
    metadata: {
      tool: 'crowdly',
      generatedAt: generatedAt.toISOString(),
      startedAt: startedAt.toISOString(),
      endedAt: endedAt.toISOString(),
      durationMs: result.metrics.elapsedMs,
    },
    target: {
      url: redactUrl(result.config.url, options?.sensitiveQueryParams),
      method: result.config.method,
    },
    configuration: {
      users: result.config.users,
      rate: result.config.rate,
      concurrency: result.config.concurrency,
      durationMs: result.config.durationMs,
      rampUpMs: result.config.rampUpMs,
      maxRequests: result.config.maxRequests,
      timeoutMs: result.config.timeoutMs,
      headers: redactHeaders(result.config.headers),
      hasBody: result.config.body !== undefined,
    },
    summary: {
      totalRequests: result.metrics.totalRequests,
      successfulRequests: result.metrics.successfulRequests,
      failedRequests: result.metrics.failedRequests,
      errorRatePercent,
      requestsPerSecond: result.metrics.requestsPerSecond,
    },
    latency: { ...result.metrics.latency },
    statusCodes: { ...result.metrics.statusDistribution },
    errors: { ...result.metrics.errorCategories },
    insights: generateInsights(result),
    breakingPoint: analyzeBreakingPoint(result.timeBuckets ?? [], result),
    ...(options?.thresholdEvaluation ? { thresholdEvaluation: options.thresholdEvaluation } : {}),
    termination: {
      reason: result.terminationReason,
    },
  };
}
