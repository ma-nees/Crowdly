import type { ThresholdConfig } from '../config/schema.js';
import type { MetricsSummary } from '../metrics/collector.js';

export interface ThresholdCheckResult {
  metric: string;
  operator: '<=' | '>=';
  threshold: number;
  actual: number;
  passed: boolean;
  message: string;
}

export interface ThresholdEvaluation {
  passed: boolean;
  checks: ThresholdCheckResult[];
}

/**
 * Evaluates configured CI/SLO thresholds deterministically against final metrics.
 */
export function evaluateThresholds(
  metrics: MetricsSummary,
  thresholds: ThresholdConfig,
): ThresholdEvaluation {
  const checks: ThresholdCheckResult[] = [];
  const errorRatePercent =
    metrics.totalRequests > 0 ? (metrics.failedRequests / metrics.totalRequests) * 100 : 0;

  if (thresholds.maxErrorRatePercent !== undefined) {
    const passed = errorRatePercent <= thresholds.maxErrorRatePercent;
    checks.push({
      metric: 'errorRatePercent',
      operator: '<=',
      threshold: thresholds.maxErrorRatePercent,
      actual: errorRatePercent,
      passed,
      message: `Error rate ${errorRatePercent.toFixed(2)}% <= ${thresholds.maxErrorRatePercent.toFixed(2)}%`,
    });
  }

  if (thresholds.minAchievedRps !== undefined) {
    const passed = metrics.requestsPerSecond >= thresholds.minAchievedRps;
    checks.push({
      metric: 'achievedRps',
      operator: '>=',
      threshold: thresholds.minAchievedRps,
      actual: metrics.requestsPerSecond,
      passed,
      message: `Achieved RPS ${metrics.requestsPerSecond.toFixed(2)} >= ${thresholds.minAchievedRps.toFixed(2)}`,
    });
  }

  if (thresholds.maxAvgLatencyMs !== undefined) {
    const passed = metrics.latency.avgMs <= thresholds.maxAvgLatencyMs;
    checks.push({
      metric: 'avgLatencyMs',
      operator: '<=',
      threshold: thresholds.maxAvgLatencyMs,
      actual: metrics.latency.avgMs,
      passed,
      message: `Avg latency ${metrics.latency.avgMs.toFixed(1)}ms <= ${thresholds.maxAvgLatencyMs.toFixed(1)}ms`,
    });
  }

  if (thresholds.maxP95LatencyMs !== undefined) {
    const passed = metrics.latency.p95Ms <= thresholds.maxP95LatencyMs;
    checks.push({
      metric: 'p95LatencyMs',
      operator: '<=',
      threshold: thresholds.maxP95LatencyMs,
      actual: metrics.latency.p95Ms,
      passed,
      message: `P95 latency ${metrics.latency.p95Ms.toFixed(1)}ms <= ${thresholds.maxP95LatencyMs.toFixed(1)}ms`,
    });
  }

  if (thresholds.maxP99LatencyMs !== undefined) {
    const passed = metrics.latency.p99Ms <= thresholds.maxP99LatencyMs;
    checks.push({
      metric: 'p99LatencyMs',
      operator: '<=',
      threshold: thresholds.maxP99LatencyMs,
      actual: metrics.latency.p99Ms,
      passed,
      message: `P99 latency ${metrics.latency.p99Ms.toFixed(1)}ms <= ${thresholds.maxP99LatencyMs.toFixed(1)}ms`,
    });
  }

  if (thresholds.minSuccessfulRequests !== undefined) {
    const passed = metrics.successfulRequests >= thresholds.minSuccessfulRequests;
    checks.push({
      metric: 'successfulRequests',
      operator: '>=',
      threshold: thresholds.minSuccessfulRequests,
      actual: metrics.successfulRequests,
      passed,
      message: `Successful requests ${metrics.successfulRequests} >= ${thresholds.minSuccessfulRequests}`,
    });
  }

  return {
    passed: checks.every((c) => c.passed),
    checks,
  };
}
