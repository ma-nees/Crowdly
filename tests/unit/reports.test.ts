import { describe, expect, it } from 'vitest';
import type { LoadTestResult } from '../../src/engine/engine.js';
import { renderHtmlReport } from '../../src/reports/html/template.js';
import { buildReportData } from '../../src/reports/report-builder.js';
import {
  escapeHtml,
  redactMalformedUrl,
  redactUrl,
  safeJsonForHtml,
  sanitizeErrorMessage,
} from '../../src/reports/serializers.js';
import { REPORT_SCHEMA_VERSION } from '../../src/reports/types.js';

function createSampleResult(overrides?: Partial<LoadTestResult>): LoadTestResult {
  return {
    config: {
      url: 'https://api.example.com/v1/items?token=secret123&page=1',
      method: 'POST',
      headers: {
        Authorization: 'Bearer super-secret',
        'X-API-Key': 'key-123',
        'Content-Type': 'application/json',
      },
      body: { a: 1 },
      users: 10,
      rate: 20,
      concurrency: 10,
      durationMs: 5_000,
      rampUpMs: 0,
      maxRequests: 100,
      timeoutMs: 2_000,
      authorized: true,
    },
    terminationReason: 'max_requests_reached',
    failures: [],
    timeline: [],
    metrics: {
      totalRequests: 100,
      successfulRequests: 95,
      failedRequests: 5,
      elapsedMs: 5_000,
      requestsPerSecond: 20,
      latency: {
        minMs: 10,
        maxMs: 250,
        avgMs: 45,
        p50Ms: 40,
        p90Ms: 100,
        p95Ms: 150,
        p99Ms: 220,
      },
      statusDistribution: { 200: 95, 500: 5 },
      errorCategories: { http_5xx: 5 },
    },
    ...overrides,
  };
}

describe('Report serializers & security', () => {
  it('escapes HTML special characters', () => {
    expect(escapeHtml('<script>alert("xss")</script> & \'test\'')).toBe(
      '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &#39;test&#39;',
    );
  });

  it('prevents </script> breakout in embedded JSON', () => {
    const serialized = safeJsonForHtml({ msg: '</script><script>alert(1)</script>' });
    expect(serialized).not.toContain('</script>');
    expect(serialized).toContain('\\u003c/script\\u003e');
  });

  it('redacts sensitive query parameters and userinfo credentials in URLs', () => {
    const redacted = redactUrl(
      'https://admin:s3cr3t@api.example.com/data?token=abc&client_secret=cs&signature=sig1&page=2',
    );
    expect(redacted).not.toContain('admin');
    expect(redacted).not.toContain('s3cr3t');
    expect(redacted).not.toContain('cs');
    expect(redacted).not.toContain('sig1');
    expect(redacted).toContain('token=%5BREDACTED%5D');
    expect(redacted).toContain('client_secret=%5BREDACTED%5D');
    expect(redacted).toContain('signature=%5BREDACTED%5D');
    expect(redacted).toContain('page=2');
  });

  it('sanitizes network error messages while preserving error codes', () => {
    const msg =
      'connect ECONNREFUSED https://user:pass@api.example.com/v1?token=secret123 Bearer abc.def.ghi';
    const sanitized = sanitizeErrorMessage(msg);
    expect(sanitized).toContain('ECONNREFUSED');
    expect(sanitized).not.toContain('pass');
    expect(sanitized).not.toContain('secret123');
    expect(sanitized).not.toContain('abc.def.ghi');
    expect(sanitized).toContain('Bearer [REDACTED]');
  });

  it('never returns raw credentials when redactUrl receives an invalid URL', () => {
    const malformed = 'not a valid url https://user:secretpass@host/path?token=tok999';
    const redacted = redactUrl(malformed);
    expect(redacted).not.toContain('secretpass');
    expect(redacted).not.toContain('tok999');
    expect(redacted).toContain('[REDACTED]');
  });

  it('handles malformed URLs and embedded errors without recursion or stack overflow', () => {
    const cases = [
      'https://[::1',
      'https://user:SECRET@example.com/path',
      'https://example.com?token=SECRET',
      'https://example.com?access_token=SECRET',
      'https://example.com?api_key=SECRET',
      'https://example.com?client_secret=SECRET',
      'https://example.com?password=SECRET',
      'https://example.com?signature=SECRET',
      'https://[::1]:badport/path?token=SECRET',
      'https://user:SECRET@[::1/path?api_key=SECRET\t\n',
      'Error connecting to https://[::1 and https://u:SECRET@host:99999/a?client_secret=SECRET',
    ];

    for (const input of cases) {
      expect(() => redactUrl(input)).not.toThrow();
      expect(() => redactMalformedUrl(input)).not.toThrow();
      expect(() => sanitizeErrorMessage(input)).not.toThrow();

      expect(redactUrl(input)).not.toContain('SECRET');
      expect(sanitizeErrorMessage(input)).not.toContain('SECRET');
    }

    // Exact recursion regression: calling repeatedly on invalid IPv6 URL must return immediately
    expect(redactUrl('https://[::1')).toBe('https://[::1');
    expect(sanitizeErrorMessage('failed: https://[::1')).toBe('failed: https://[::1');
  });

  it('redacts custom non-standard API-key query parameter names case-insensitively', () => {
    const customNames = ['private-token', 'internalAccessKey'];
    const url =
      'https://api.example.com/v1/data?private-token=priv99&InternalAccessKey=int88&page=3';
    const redacted = redactUrl(url, customNames);
    expect(redacted).not.toContain('priv99');
    expect(redacted).not.toContain('int88');
    expect(redacted).toContain('private-token=%5BREDACTED%5D');
    expect(redacted).toContain('InternalAccessKey=%5BREDACTED%5D');
    expect(redacted).toContain('page=3');

    const errMsg = sanitizeErrorMessage(`GET ${url} failed`, customNames);
    expect(errMsg).not.toContain('priv99');
    expect(errMsg).not.toContain('int88');
  });

  it('redacts X-Auth-Token and X-Access-Token headers', () => {
    const report = buildReportData(
      createSampleResult({
        config: {
          ...createSampleResult().config,
          headers: {
            'X-Auth-Token': 'tok-1',
            'X-Access-Token': 'tok-2',
            Accept: 'application/json',
          },
        },
      }),
    );
    expect(report.configuration.headers['X-Auth-Token']).toBe('[REDACTED]');
    expect(report.configuration.headers['X-Access-Token']).toBe('[REDACTED]');
    expect(report.configuration.headers.Accept).toBe('application/json');
  });
});

describe('Report builder', () => {
  it('builds deterministic schema v1.0 report with redacted secrets', () => {
    const report = buildReportData(createSampleResult(), {
      startedAt: new Date('2026-01-01T00:00:00.000Z'),
      endedAt: new Date('2026-01-01T00:00:05.000Z'),
      generatedAt: new Date('2026-01-01T00:00:06.000Z'),
    });

    expect(report.schemaVersion).toBe(REPORT_SCHEMA_VERSION);
    expect(report.configuration.headers.Authorization).toBe('[REDACTED]');
    expect(report.configuration.headers['X-API-Key']).toBe('[REDACTED]');
    expect(report.configuration.headers['Content-Type']).toBe('application/json');
    expect(report.target.url).not.toContain('secret123');
    expect(report.summary.errorRatePercent).toBe(5);
    expect(report.insights.length).toBeGreaterThan(0);
  });

  it('handles zero-request results safely', () => {
    const report = buildReportData(
      createSampleResult({
        metrics: {
          totalRequests: 0,
          successfulRequests: 0,
          failedRequests: 0,
          elapsedMs: 1_000,
          requestsPerSecond: 0,
          latency: { minMs: 0, maxMs: 0, avgMs: 0, p50Ms: 0, p90Ms: 0, p95Ms: 0, p99Ms: 0 },
          statusDistribution: {},
          errorCategories: {},
        },
      }),
    );

    expect(report.summary.errorRatePercent).toBe(0);
    expect(report.insights[0]?.title).toBe('No requests completed');
  });
});

describe('HTML report template', () => {
  it('renders self-contained offline HTML without external URLs or XSS', () => {
    const report = buildReportData(
      createSampleResult({
        config: {
          ...createSampleResult().config,
          url: 'http://localhost:3000/<img src=x onerror=alert(1)>',
        },
      }),
    );
    const html = renderHtmlReport(
      report,
      [
        {
          timestamp: '2026-01-01T00:00:01.000Z',
          endpoint: '/</script><script>alert(1)</script>',
          method: 'GET',
          statusCode: 500,
          errorCategory: 'http_5xx',
          errorMessage: '<b>boom</b>',
          latencyMs: 12.3,
        },
      ],
      [],
    );

    expect(html).toContain('<!DOCTYPE html>');
    expect(html).not.toContain('<img src=x onerror=alert(1)>');
    expect(html).not.toContain('</script><script>alert(1)</script>');
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link[^>]+href=/i);
    expect(html).toContain('data-theme="dark"');
    expect(html).toContain('[data-theme="light"]');
    expect(html).not.toContain('linear-gradient');
    expect(html).not.toContain('backdrop-filter');
  });

  it('redacts unusual and regex-metacharacter params in valid URLs ($access, client.secret, internal+key, internal%2Bkey, partner[key], token(name))', () => {
    const extra = [
      '$access',
      'client.secret',
      'internal+key',
      'partner[key]',
      'token(name)',
      'InternalAccessKey',
    ];

    const validUrl =
      'https://127.0.0.1:3000/items?$access=super-secret-value&$ACCESS=super-secret-value&client.secret=super-secret-value&internal+key=super-secret-value&internal%2Bkey=super-secret-value&partner[key]=super-secret-value&token(name)=super-secret-value&token=std-secret&page=3';
    const redactedValid = redactUrl(validUrl, extra);
    expect(redactedValid).not.toContain('super-secret-value');
    expect(redactedValid).not.toContain('std-secret');
    expect(redactedValid).toContain('page=3');

    const unrelatedUrl =
      'https://127.0.0.1:3000/items?clientXsecret=keep-me&internalkey=keep-me2&foo.client.secret=keep-me3&page=3';
    const redactedUnrelated = redactUrl(unrelatedUrl, extra);
    expect(redactedUnrelated).toContain('clientXsecret=keep-me');
    expect(redactedUnrelated).toContain('internalkey=keep-me2');
    expect(redactedUnrelated).toContain('foo.client.secret=keep-me3');
    expect(redactedUnrelated).toContain('page=3');
  });

  it('redacts unusual and regex-metacharacter params in malformed URL fallback', () => {
    const extra = ['$access', 'client.secret', 'internal+key', 'partner[key]', 'token(name)'];

    const malformed =
      'https://[::1/items?$access=super-secret-value&$ACCESS=super-secret-value&CLIENT.SECRET=super-secret-value&internal+key=super-secret-value&internal%2Bkey=super-secret-value&partner[key]=super-secret-value&token(name)=super-secret-value&api_key=std-secret&page=3';
    const redactedMalformed = redactMalformedUrl(malformed, extra);
    expect(redactedMalformed).not.toContain('super-secret-value');
    expect(redactedMalformed).not.toContain('std-secret');
    expect(redactedMalformed).toContain('page=3');

    const malformedUnrelated =
      'https://[::1/items?clientXsecret=keep-me&internalkey=keep-me2&foo.client.secret=keep-me3&page=3';
    const redactedMalformedUnrelated = redactMalformedUrl(malformedUnrelated, extra);
    expect(redactedMalformedUnrelated).toContain('clientXsecret=keep-me');
    expect(redactedMalformedUnrelated).toContain('internalkey=keep-me2');
    expect(redactedMalformedUnrelated).toContain('foo.client.secret=keep-me3');
    expect(redactedMalformedUnrelated).toContain('page=3');
  });

  it('sanitizes embedded valid and malformed URLs in error messages for literal and URL-encoded params', () => {
    const extra = ['$access', 'client.secret', 'internal+key', 'partner[key]', 'token(name)'];
    const msg =
      'connect ECONNREFUSED https://127.0.0.1:3000/items?internal+key=super-secret-value&internal%2Bkey=super-secret-value&partner%5Bkey%5D=super-secret-value&page=3 and https://[::1/items?%24access=super-secret-value&token%28name%29=super-secret-value&client.secret=super-secret-value&page=3';
    const sanitized = sanitizeErrorMessage(msg, extra);
    expect(sanitized).not.toContain('super-secret-value');
    expect(sanitized).toContain('page=3');
  });

  it('redacts custom sensitiveQueryParams in direct generateReport() calls without combinedOpenApi', async () => {
    const { mkdtemp, readFile, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const path = await import('node:path');
    const { generateReport } = await import('../../src/reports/report-generator.js');

    const dir = await mkdtemp(path.join(tmpdir(), 'crowdly-direct-report-'));
    try {
      const result = createSampleResult({
        config: {
          ...createSampleResult().config,
          url: 'http://127.0.0.1:3000/items?InternalAccessKey=super-secret-value&page=3',
        },
        failures: [
          {
            timestamp: '2026-01-01T00:00:00.000Z',
            endpoint: 'http://127.0.0.1:3000/items?InternalAccessKey=%5BREDACTED%5D&page=3',
            method: 'GET',
            statusCode: 500,
            errorCategory: 'http_5xx',
            errorMessage:
              'Request failed for http://127.0.0.1:3000/items?internalaccesskey=super-secret-value&page=3',
            latencyMs: 12,
          },
        ],
        timeline: [
          {
            timestamp: '2026-01-01T00:00:00.000Z',
            elapsedMs: 0,
            event: 'Load test started',
            details: 'GET http://127.0.0.1:3000/items?InternalAccessKey=super-secret-value&page=3',
          },
        ],
      });

      const paths = await generateReport(result, {
        outputDir: path.join(dir, 'out'),
        sensitiveQueryParams: ['InternalAccessKey'],
      });

      const [reportRaw, failuresRaw, timelineRaw, htmlRaw] = await Promise.all([
        readFile(paths.reportJsonPath, 'utf8'),
        readFile(paths.failuresJsonPath, 'utf8'),
        readFile(paths.timelineJsonPath, 'utf8'),
        readFile(paths.indexHtmlPath, 'utf8'),
      ]);

      for (const content of [reportRaw, failuresRaw, timelineRaw, htmlRaw]) {
        expect(content).not.toContain('super-secret-value');
      }
      expect(reportRaw).toContain('page=3');
      expect(failuresRaw).toContain('page=3');
      expect(timelineRaw).toContain('page=3');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('renders offline SVG performance charts, handles empty buckets, and escapes XSS in charts', async () => {
    const { renderPerformanceCharts } = await import('../../src/reports/html/charts.js');
    const emptyHtml = renderPerformanceCharts([]);
    expect(emptyHtml).toContain('Requires at least 2 time buckets');

    const buckets = [
      {
        timestamp: '2026-01-01T00:00:01.000Z',
        elapsedMs: 1_000,
        durationMs: 1_000,
        totalRequests: 20,
        successfulRequests: 20,
        failedRequests: 0,
        targetRps: 20,
        achievedRps: 20,
        activeUsers: 5,
        inFlightRequests: 1,
        errorRatePercent: 0,
        latency: { minMs: 5, maxMs: 25, avgMs: 12, p50Ms: 10, p90Ms: 20, p95Ms: 22, p99Ms: 24 },
        statusDistribution: { 200: 20 },
      },
      {
        timestamp: '2026-01-01T00:00:02.000Z',
        elapsedMs: 2_000,
        durationMs: 1_000,
        totalRequests: 20,
        successfulRequests: 16,
        failedRequests: 4,
        targetRps: 40,
        achievedRps: 20,
        activeUsers: 10,
        inFlightRequests: 4,
        errorRatePercent: 20,
        latency: { minMs: 10, maxMs: 120, avgMs: 45, p50Ms: 35, p90Ms: 90, p95Ms: 110, p99Ms: 118 },
        statusDistribution: { 200: 16, 500: 4 },
      },
    ];

    const chartsHtml = renderPerformanceCharts(buckets, [
      {
        method: 'GET',
        path: '/<script>alert(1)</script>',
        url: 'http://127.0.0.1:3000/a',
        totalRequests: 20,
        successfulRequests: 20,
        failedRequests: 0,
        elapsedMs: 1_000,
        requestsPerSecond: 20,
        latency: { minMs: 5, maxMs: 25, avgMs: 12, p50Ms: 10, p90Ms: 20, p95Ms: 22, p99Ms: 24 },
        statusDistribution: { 200: 20 },
        errorCategories: {},
        terminationReason: 'max_requests_reached',
      },
      {
        method: 'POST',
        path: '/items',
        url: 'http://127.0.0.1:3000/b',
        totalRequests: 20,
        successfulRequests: 16,
        failedRequests: 4,
        elapsedMs: 1_000,
        requestsPerSecond: 20,
        latency: { minMs: 10, maxMs: 120, avgMs: 45, p50Ms: 35, p90Ms: 90, p95Ms: 110, p99Ms: 118 },
        statusDistribution: { 200: 16, 500: 4 },
        errorCategories: { http_5xx: 4 },
        terminationReason: 'max_requests_reached',
      },
    ]);

    expect(chartsHtml).toContain('<svg');
    expect(chartsHtml).toContain('Throughput (Target vs Achieved RPS)');
    expect(chartsHtml).toContain('Latency Trends (Avg / P95 / P99)');
    expect(chartsHtml).toContain('Endpoint Comparison');
    expect(chartsHtml).not.toContain('<script>alert(1)</script>');
    expect(chartsHtml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('detects breaking points accurately and resists false positives on short/healthy runs', async () => {
    const { analyzeBreakingPoint } = await import('../../src/reports/breaking-point.js');
    const sample = createSampleResult();

    // Insufficient data (< 3 buckets)
    expect(analyzeBreakingPoint([], sample).status).toBe('insufficient_data');

    const makeBucket = (
      elapsedMs: number,
      targetRps: number,
      achievedRps: number,
      p95Ms: number,
      failedRequests: number,
    ) => ({
      timestamp: '2026-01-01T00:00:00.000Z',
      elapsedMs,
      durationMs: 1_000,
      totalRequests: 20,
      successfulRequests: 20 - failedRequests,
      failedRequests,
      targetRps,
      achievedRps,
      activeUsers: 10,
      inFlightRequests: 1,
      errorRatePercent: (failedRequests / 20) * 100,
      latency: {
        minMs: 5,
        maxMs: p95Ms + 10,
        avgMs: p95Ms * 0.6,
        p50Ms: p95Ms * 0.5,
        p90Ms: p95Ms * 0.9,
        p95Ms,
        p99Ms: p95Ms + 5,
      },
      statusDistribution: { 200: 20 - failedRequests },
    });

    // Healthy run -> not_detected
    const healthy = [
      makeBucket(1_000, 20, 20, 15, 0),
      makeBucket(2_000, 20, 20, 18, 0),
      makeBucket(3_000, 20, 20, 17, 0),
    ];
    expect(analyzeBreakingPoint(healthy, sample).status).toBe('not_detected');

    // Sustained latency + error spike + throughput collapse -> detected
    const degraded = [
      makeBucket(1_000, 20, 20, 15, 0),
      makeBucket(2_000, 40, 38, 22, 0),
      makeBucket(3_000, 60, 18, 120, 6),
      makeBucket(4_000, 60, 15, 160, 8),
    ];
    const analysis = analyzeBreakingPoint(degraded, sample);
    expect(analysis.status).toBe('detected');
    expect(analysis.signals.some((s) => s.kind === 'latency_deterioration')).toBe(true);
    expect(analysis.signals.some((s) => s.kind === 'error_rate_spike')).toBe(true);
    expect(analysis.signals.some((s) => s.kind === 'throughput_collapse')).toBe(true);
    expect(analysis.candidateInterval?.elapsedEndMs).toBe(3_000);
  });
});
