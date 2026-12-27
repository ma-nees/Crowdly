import { describe, expect, it } from 'vitest';
import type { LoadTestResult } from '../../src/engine/engine.js';
import type { OpenApiTestPlan, PlannedOperation } from '../../src/openapi/planner.js';
import { combineOpenApiResults } from '../../src/reports/combined.js';

function makeOpResult(
  op: PlannedOperation,
  latenciesMs: number[],
  failed = 0,
  cancelled = false,
): LoadTestResult {
  const total = latenciesMs.length;
  const minMs = total > 0 ? Math.min(...latenciesMs) : 0;
  const maxMs = total > 0 ? Math.max(...latenciesMs) : 0;
  const avgMs = total > 0 ? latenciesMs.reduce((a, b) => a + b, 0) / total : 0;
  return {
    config: {
      url: op.url,
      method: op.method,
      headers: {},
      users: 2,
      rate: 10,
      concurrency: 2,
      durationMs: 1_000,
      rampUpMs: 0,
      maxRequests: 10,
      timeoutMs: 1_000,
      authorized: false,
    },
    terminationReason: cancelled ? 'cancelled' : 'max_requests_reached',
    metrics: {
      totalRequests: total,
      successfulRequests: total - failed,
      failedRequests: failed,
      elapsedMs: 1_000,
      requestsPerSecond: total,
      latency: {
        minMs,
        maxMs,
        avgMs,
        p50Ms: minMs,
        p90Ms: maxMs,
        p95Ms: maxMs,
        p99Ms: maxMs,
      },
      statusDistribution: { 200: total - failed, ...(failed > 0 ? { 500: failed } : {}) },
      errorCategories: failed > 0 ? { http_5xx: failed } : {},
    },
    failures: [],
    timeline: [],
    latenciesMs,
  };
}

describe('combineOpenApiResults', () => {
  it('computes exact aggregate average and percentiles from merged latency observations', () => {
    const op1: PlannedOperation = {
      method: 'GET',
      path: '/fast',
      url: 'http://127.0.0.1:3000/fast?token=secret1',
      tags: [],
      headers: {},
    };
    const op2: PlannedOperation = {
      method: 'POST',
      path: '/slow',
      url: 'http://127.0.0.1:3000/slow',
      tags: [],
      headers: {},
    };
    const plan: OpenApiTestPlan = {
      specTitle: 'TestAPI',
      specVersion: '1.0',
      baseUrl: 'http://127.0.0.1:3000',
      totalDiscovered: 3,
      selected: [op1, op2],
      skipped: [{ method: 'DELETE', path: '/admin', reason: 'Excluded' }],
    };

    // Unbalanced sample counts: 9 fast (10ms) + 1 slow (100ms) -> true avg = 19ms (NOT (10+100)/2 = 55ms!)
    const combined = combineOpenApiResults(plan, [
      { operation: op1, result: makeOpResult(op1, [10, 10, 10, 10, 10, 10, 10, 10, 10]) },
      { operation: op2, result: makeOpResult(op2, [100], 1, true) },
    ]);

    expect(combined.executionMode).toBe('sequential');
    expect(combined.combined.metrics.totalRequests).toBe(10);
    expect(combined.combined.metrics.successfulRequests).toBe(9);
    expect(combined.combined.metrics.failedRequests).toBe(1);
    expect(combined.combined.metrics.latency.avgMs).toBe(19);
    expect(combined.combined.metrics.latency.p50Ms).toBe(10);
    expect(combined.combined.metrics.latency.p99Ms).toBe(100);
    expect(combined.combined.terminationReason).toBe('cancelled');
    expect(combined.operations[0]?.url).not.toContain('secret1');
    expect(combined.skipped).toHaveLength(1);
  });
});
