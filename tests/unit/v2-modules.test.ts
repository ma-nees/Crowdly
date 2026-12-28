import { describe, expect, it } from 'vitest';
import { analyzeReportWithAi, buildSafeAiPayload } from '../../src/ai/analyzer.js';
import { redactRecordedJourney, runBrowserJourney } from '../../src/browser/journey.js';
import {
  analyzeDbInstrumentation,
  parseDbObservations,
  redactSqlQuery,
} from '../../src/db/instrumentation.js';
import {
  aggregateRegionalResults,
  partitionWorkload,
  signWorkerPayload,
  verifyWorkerSignature,
} from '../../src/distributed/protocol.js';
import {
  analyzeEndpointFailures,
  buildLatencyHistogram,
  detectSlowEndpoints,
  renderLatencyHistogramSvg,
} from '../../src/reports/endpoint-analysis.js';
import { REPORT_SCHEMA_VERSION, type ReportData } from '../../src/reports/types.js';

const sampleReport: ReportData = {
  schemaVersion: REPORT_SCHEMA_VERSION,
  metadata: {
    tool: 'crowdly',
    generatedAt: '2026-12-28T00:00:00Z',
    startedAt: '2026-12-28T00:00:00Z',
    endedAt: '2026-12-28T00:00:10Z',
    durationMs: 10_000,
  },
  target: { url: 'http://localhost:3000/api?token=secret-value', method: 'GET' },
  configuration: {
    users: 10,
    rate: 10,
    concurrency: 10,
    durationMs: 10_000,
    rampUpMs: 0,
    maxRequests: 100,
    timeoutMs: 5_000,
    headers: {},
    hasBody: false,
  },
  summary: {
    totalRequests: 100,
    successfulRequests: 95,
    failedRequests: 5,
    errorRatePercent: 5,
    requestsPerSecond: 10,
  },
  latency: {
    count: 100,
    minMs: 5,
    maxMs: 250,
    avgMs: 40,
    p50Ms: 30,
    p90Ms: 100,
    p95Ms: 150,
    p99Ms: 220,
  },
  statusCodes: { 200: 95, 500: 5 },
  errors: { http_5xx: 5 },
  insights: [],
  termination: { reason: 'duration' },
};

describe('Endpoint analysis & histogram (#63, #69, #75)', () => {
  it('aggregates failures per endpoint', () => {
    const summary = analyzeEndpointFailures([
      {
        timestamp: '2026-12-28T00:00:01Z',
        endpoint: '/a',
        method: 'GET',
        statusCode: 500,
        errorCategory: 'http_5xx',
        errorMessage: 'HTTP 500',
        latencyMs: 120,
      },
      {
        timestamp: '2026-12-28T00:00:02Z',
        endpoint: '/a',
        method: 'GET',
        statusCode: 500,
        errorCategory: 'http_5xx',
        errorMessage: 'HTTP 500',
        latencyMs: 80,
      },
      {
        timestamp: '2026-12-28T00:00:03Z',
        endpoint: '/b',
        method: 'POST',
        statusCode: 429,
        errorCategory: 'rate_limited',
        errorMessage: 'HTTP 429',
        latencyMs: 20,
      },
    ]);
    expect(summary).toHaveLength(2);
    expect(summary[0]?.endpoint).toBe('/a');
    expect(summary[0]?.totalFailures).toBe(2);
    expect(summary[1]?.topErrorCategory).toBe('rate_limited');
  });

  it('detects slow endpoints by threshold and relative average', () => {
    const findings = detectSlowEndpoints(
      [
        { endpoint: '/fast', p95Ms: 50, avgMs: 20 },
        { endpoint: '/slow-rel', p95Ms: 200, avgMs: 80 },
        { endpoint: '/slow-abs', p95Ms: 1_500, avgMs: 900 },
      ],
      1_000,
    );
    expect(findings.some((f) => f.endpoint === '/slow-abs')).toBe(true);
    expect(findings.some((f) => f.endpoint === '/slow-rel')).toBe(true);
    expect(findings.some((f) => f.endpoint === '/fast')).toBe(false);
  });

  it('builds latency histogram buckets and inline SVG', () => {
    const buckets = buildLatencyHistogram([10, 20, 30, 40, 50, 100], 4);
    expect(buckets.length).toBe(4);
    expect(buckets.reduce((s, b) => s + b.count, 0)).toBe(6);
    const svg = renderLatencyHistogramSvg(buckets);
    expect(svg).toContain('<svg');
    expect(svg).toContain('<rect');
  });
});

describe('Database instrumentation (#66)', () => {
  it('redacts SQL literals and correlates slow queries', () => {
    expect(redactSqlQuery("SELECT * FROM users WHERE email='a@b.com'")).toBe(
      "SELECT * FROM users WHERE email='[REDACTED]'",
    );
    const obs = parseDbObservations(
      JSON.stringify([
        {
          timestamp: '2026-12-28T00:00:01Z',
          query: "SELECT * FROM orders WHERE token='abc'",
          durationMs: 250,
          poolActive: 8,
          poolWaiting: 2,
        },
        {
          timestamp: '2026-12-28T00:00:02Z',
          query: 'SELECT 1',
          durationMs: 5,
        },
      ]),
    );
    const summary = analyzeDbInstrumentation(obs, { slowQueryThresholdMs: 100, httpP95Ms: 300 });
    expect(summary.totalQueries).toBe(2);
    expect(summary.slowQueries).toHaveLength(1);
    expect(summary.slowQueries[0]?.query).not.toContain('abc');
    expect(summary.peakPoolActive).toBe(8);
  });
});

describe('AI report analysis (#103)', () => {
  it('redacts URL secrets and falls back cleanly without API key', async () => {
    const payload = buildSafeAiPayload(sampleReport);
    expect(JSON.stringify(payload)).not.toContain('secret-value');
    const result = await analyzeReportWithAi(sampleReport, { apiKey: '' });
    expect(result.enabled).toBe(false);
    expect(result.evidence.length).toBeGreaterThan(0);
  });
});

describe('Browser journey & redaction (#97, #98)', () => {
  it('redacts sensitive fill steps', () => {
    const redacted = redactRecordedJourney({
      name: 'login',
      steps: [
        { action: 'goto', url: 'http://localhost:3000/login' },
        { action: 'fill', selector: '#password', value: 'hunter2' },
        { action: 'click', selector: 'button[type=submit]' },
      ],
    });
    expect(JSON.stringify(redacted)).not.toContain('hunter2');
    expect(JSON.stringify(redacted)).toContain('[REDACTED]');
  });

  it('throws actionable error if playwright is unavailable', async () => {
    await expect(
      runBrowserJourney({
        name: 'smoke',
        steps: [{ action: 'goto', url: 'http://localhost:3000' }],
      }),
    ).rejects.toThrow(/Playwright/i);
  });
});

describe('Distributed, cloud & regional protocol (#100, #101, #102)', () => {
  it('signs and verifies HMAC worker payloads', () => {
    const sig = signWorkerPayload('hello', 'top-secret');
    expect(verifyWorkerSignature('hello', sig, 'top-secret')).toBe(true);
    expect(verifyWorkerSignature('tampered', sig, 'top-secret')).toBe(false);
  });

  it('partitions workload without duplicating requests and aggregates regions', () => {
    const workers = [
      {
        workerId: 'w1',
        region: 'us-east-1',
        endpointUrl: 'http://w1.local:8080',
        maxUsers: 100,
        maxRps: 500,
        registeredAt: '2026-12-28T00:00:00Z',
      },
      {
        workerId: 'w2',
        region: 'eu-west-1',
        endpointUrl: 'http://w2.local:8080',
        maxUsers: 100,
        maxRps: 500,
        registeredAt: '2026-12-28T00:00:00Z',
      },
    ];
    const slices = partitionWorkload(workers, 15, 100, 101);
    expect(slices.reduce((s, x) => s + x.assignedMaxRequests, 0)).toBe(101);

    const regions = aggregateRegionalResults([
      {
        workerId: 'w1',
        region: 'us-east-1',
        totalRequests: 50,
        successfulRequests: 49,
        failedRequests: 1,
        elapsedMs: 1000,
        p95Ms: 80,
        avgMs: 30,
      },
      {
        workerId: 'w2',
        region: 'eu-west-1',
        totalRequests: 50,
        successfulRequests: 50,
        failedRequests: 0,
        elapsedMs: 1000,
        p95Ms: 120,
        avgMs: 50,
      },
    ]);
    expect(regions).toHaveLength(2);
    expect(regions[0]?.region).toBe('eu-west-1');
    expect(regions[1]?.region).toBe('us-east-1');
  });

  it('allocates heterogeneous worker capacities without losing load and rejects excess', () => {
    const workers = [
      {
        workerId: 'small',
        region: 'r1',
        endpointUrl: 'http://s.local:8080',
        maxUsers: 2,
        maxRps: 20,
        registeredAt: '2026-12-28T00:00:00Z',
      },
      {
        workerId: 'large',
        region: 'r2',
        endpointUrl: 'http://l.local:8080',
        maxUsers: 100,
        maxRps: 500,
        registeredAt: '2026-12-28T00:00:00Z',
      },
    ];
    const slices = partitionWorkload(workers, 10, 100, 50);
    expect(slices[0]?.assignedUsers).toBe(2);
    expect(slices[1]?.assignedUsers).toBe(8);
    expect(slices[0]?.assignedRps).toBe(20);
    expect(slices[1]?.assignedRps).toBe(80);
    expect(slices.reduce((s, x) => s + x.assignedUsers, 0)).toBe(10);
    expect(slices.reduce((s, x) => s + x.assignedRps, 0)).toBe(100);
    expect(() => partitionWorkload(workers, 103, 100, 50)).toThrow(/capacity/i);
  });
});
