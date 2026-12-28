import { describe, expect, it } from 'vitest';
import { createProgram } from '../../src/cli/program.js';
import { listDocTopics, resolveDocsDir } from '../../src/commands/docs.js';
import type { LoadTestResult } from '../../src/engine/engine.js';
import { generateInsights } from '../../src/reports/report-builder.js';

function makeResult(overrides?: Partial<LoadTestResult>): LoadTestResult {
  return {
    config: {
      url: 'http://localhost:3000/api',
      method: 'GET',
      headers: {},
      body: null,
      users: 10,
      rps: 10,
      concurrency: 10,
      durationMs: 10_000,
      rampUpMs: 0,
      rampDownMs: 0,
      timeoutMs: 5_000,
      maxRequests: 100,
      authorized: false,
      allowPrivate: false,
      environment: 'local',
      mode: 'normal',
      ...overrides?.config,
    },
    metrics: {
      totalRequests: 100,
      successfulRequests: 100,
      failedRequests: 0,
      elapsedMs: 10_000,
      requestsPerSecond: 10,
      latency: {
        count: 100,
        minMs: 10,
        maxMs: 100,
        avgMs: 25,
        p50Ms: 20,
        p90Ms: 50,
        p95Ms: 60,
        p99Ms: 90,
      },
      statusDistribution: { 200: 100 },
      errorCategories: {},
      ...overrides?.metrics,
    },
    terminationReason: overrides?.terminationReason ?? 'duration',
    failures: overrides?.failures ?? [],
    totalFailures: overrides?.totalFailures ?? 0,
    failuresTruncated: overrides?.failuresTruncated ?? false,
    timeline: overrides?.timeline ?? [],
  };
}

describe('Phase 1: crowdly docs command (#8)', () => {
  it('lists bundled documentation topics', () => {
    const dir = resolveDocsDir();
    const topics = listDocTopics(dir);
    expect(topics.length).toBeGreaterThan(0);
    expect(topics.some((t) => t.topic === 'cli-reference')).toBe(true);
  });

  it('registers the docs subcommand on the root CLI', () => {
    const program = createProgram();
    const docsCmd = program.commands.find((c) => c.name() === 'docs');
    expect(docsCmd).toBeDefined();
  });
});

describe('Phase 1: failure classification & bottleneck insights (#61, #62, #65, #70, #79)', () => {
  it('reports rate limiting when rate_limited category is present', () => {
    const result = makeResult({
      metrics: {
        totalRequests: 100,
        successfulRequests: 90,
        failedRequests: 10,
        elapsedMs: 10_000,
        requestsPerSecond: 10,
        latency: {
          count: 100,
          minMs: 10,
          maxMs: 100,
          avgMs: 25,
          p50Ms: 20,
          p90Ms: 50,
          p95Ms: 60,
          p99Ms: 90,
        },
        statusDistribution: { 200: 90, 429: 10 },
        errorCategories: { rate_limited: 10 },
      },
    });
    const insights = generateInsights(result);
    const rl = insights.find((i) => i.title.includes('Rate limiting'));
    expect(rl).toBeDefined();
    expect(rl?.observation).toContain('10 requests received HTTP 429');
    expect(rl?.hypothesis).toBeDefined();
  });

  it('reports socket, DNS, and TLS errors separately', () => {
    const result = makeResult({
      metrics: {
        totalRequests: 100,
        successfulRequests: 94,
        failedRequests: 6,
        elapsedMs: 10_000,
        requestsPerSecond: 10,
        latency: {
          count: 100,
          minMs: 10,
          maxMs: 100,
          avgMs: 25,
          p50Ms: 20,
          p90Ms: 50,
          p95Ms: 60,
          p99Ms: 90,
        },
        statusDistribution: { 200: 94 },
        errorCategories: { socket_error: 2, dns_error: 2, tls_error: 2 },
      },
    });
    const insights = generateInsights(result);
    expect(insights.some((i) => i.title.includes('Socket errors'))).toBe(true);
    expect(insights.some((i) => i.title.includes('DNS resolution errors'))).toBe(true);
    expect(insights.some((i) => i.title.includes('TLS/certificate errors'))).toBe(true);
  });
});
