import type { LoadTestResult, TerminationReason } from '../engine/engine.js';
import type { ErrorCategory } from '../metrics/collector.js';
import { computeLatencyStats, type LatencyStats } from '../metrics/statistics.js';
import type { OpenApiTestPlan, PlannedOperation, SkippedOperation } from '../openapi/planner.js';
import { redactUrl, sanitizeErrorMessage } from './serializers.js';
import type { FailureRecord, TimelineBucket, TimelineEvent } from './types.js';

const MAX_COMBINED_FAILURES = 1_000;
const MAX_COMBINED_TIMELINE = 500;
const MAX_COMBINED_BUCKETS = 3_600;

export interface OperationResultSummary {
  method: string;
  path: string;
  operationId?: string;
  url: string;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  elapsedMs: number;
  requestsPerSecond: number;
  latency: LatencyStats;
  statusDistribution: Record<number, number>;
  errorCategories: Partial<Record<ErrorCategory, number>>;
  terminationReason: TerminationReason;
}

export interface CombinedOpenApiResult {
  specTitle: string;
  specVersion: string;
  executionMode: 'sequential';
  totalDiscovered: number;
  selectedCount: number;
  skipped: SkippedOperation[];
  operations: OperationResultSummary[];
  combined: LoadTestResult;
}

/**
 * Combines sequential per-operation LoadTestResults into one accurate aggregate result.
 * Percentiles and averages are computed from the actual combined latency observations.
 */
export function combineOpenApiResults(
  plan: OpenApiTestPlan,
  executed: Array<{ operation: PlannedOperation; result: LoadTestResult }>,
): CombinedOpenApiResult {
  let totalRequests = 0;
  let successfulRequests = 0;
  let failedRequests = 0;
  let elapsedMs = 0;
  let wasCancelled = false;

  const statusDistribution: Record<number, number> = {};
  const errorCategories: Partial<Record<ErrorCategory, number>> = {};
  const allLatencies: number[] = [];
  const failures: FailureRecord[] = [];
  const timeline: TimelineEvent[] = [];
  const timeBuckets: TimelineBucket[] = [];
  const operations: OperationResultSummary[] = [];

  for (const { operation, result } of executed) {
    const m = result.metrics;
    const offsetMs = elapsedMs;
    totalRequests += m.totalRequests;
    successfulRequests += m.successfulRequests;
    failedRequests += m.failedRequests;
    elapsedMs += m.elapsedMs;

    if (result.terminationReason === 'cancelled') {
      wasCancelled = true;
    }

    for (const [codeStr, count] of Object.entries(m.statusDistribution)) {
      const code = Number(codeStr);
      statusDistribution[code] = (statusDistribution[code] ?? 0) + count;
    }
    for (const [cat, count] of Object.entries(m.errorCategories)) {
      const key = cat as ErrorCategory;
      errorCategories[key] = (errorCategories[key] ?? 0) + (count ?? 0);
    }

    if (result.latenciesMs) {
      for (const lat of result.latenciesMs) {
        allLatencies.push(lat);
      }
    }

    for (const failure of result.failures) {
      if (failures.length >= MAX_COMBINED_FAILURES) break;
      failures.push({
        ...failure,
        endpoint: `${operation.method} ${operation.path}`,
        errorMessage: sanitizeErrorMessage(failure.errorMessage, operation.sensitiveQueryParams),
      });
    }

    for (const ev of result.timeline) {
      if (timeline.length >= MAX_COMBINED_TIMELINE) break;
      timeline.push({
        ...ev,
        event: `[${operation.method} ${operation.path}] ${ev.event}`,
        details: ev.details
          ? sanitizeErrorMessage(ev.details, operation.sensitiveQueryParams)
          : undefined,
      });
    }

    if (result.timeBuckets) {
      for (const bucket of result.timeBuckets) {
        if (timeBuckets.length >= MAX_COMBINED_BUCKETS) break;
        timeBuckets.push({
          ...bucket,
          elapsedMs: offsetMs + bucket.elapsedMs,
        });
      }
    }

    operations.push({
      method: operation.method,
      path: operation.path,
      operationId: operation.operationId,
      url: redactUrl(operation.url, operation.sensitiveQueryParams),
      totalRequests: m.totalRequests,
      successfulRequests: m.successfulRequests,
      failedRequests: m.failedRequests,
      elapsedMs: m.elapsedMs,
      requestsPerSecond: m.requestsPerSecond,
      latency: { ...m.latency },
      statusDistribution: { ...m.statusDistribution },
      errorCategories: { ...m.errorCategories },
      terminationReason: result.terminationReason,
    });
  }

  const safeElapsedMs = Math.max(1, elapsedMs);
  const firstResult = executed[0]?.result;
  const combinedTermination: TerminationReason = wasCancelled
    ? 'cancelled'
    : (firstResult?.terminationReason ?? 'duration_reached');

  const combined: LoadTestResult = {
    config: firstResult
      ? {
          ...firstResult.config,
          url: redactUrl(plan.baseUrl),
        }
      : {
          url: redactUrl(plan.baseUrl),
          method: 'GET',
          headers: {},
          users: 1,
          rate: 1,
          concurrency: 1,
          durationMs: 1_000,
          rampUpMs: 0,
          rampDownMs: 0,
          mode: 'normal',
          requestDelayMs: 0,
          maxRequests: 1,
          timeoutMs: 1_000,
          authorized: false,
          allowPrivate: false,
          environment: 'development',
          confirmProduction: false,
        },
    terminationReason: combinedTermination,
    metrics: {
      totalRequests,
      successfulRequests,
      failedRequests,
      elapsedMs,
      requestsPerSecond: totalRequests / (safeElapsedMs / 1_000),
      latency: computeLatencyStats(allLatencies),
      statusDistribution,
      errorCategories,
    },
    failures,
    timeline,
    timeBuckets,
    sampleIntervalMs: firstResult?.sampleIntervalMs,
    latenciesMs: allLatencies,
  };

  return {
    specTitle: plan.specTitle,
    specVersion: plan.specVersion,
    executionMode: 'sequential',
    totalDiscovered: plan.totalDiscovered,
    selectedCount: plan.selected.length,
    skipped: plan.skipped,
    operations,
    combined,
  };
}
