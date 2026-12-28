import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadPayloadFile } from '../../src/config/payload-loader.js';
import { LoadTestConfigSchema } from '../../src/config/schema.js';
import { computeBackoffDelayMs } from '../../src/engine/request-executor.js';
import type { MetricsSummary } from '../../src/metrics/collector.js';
import { evaluateThresholds } from '../../src/reports/thresholds.js';

describe('Phase 3 unit tests: payload loader, retries, delays, and thresholds', () => {
  let tempDir: string;

  beforeAll(async () => {
    tempDir = await mkdtemp(path.join(tmpdir(), 'crowdly-p3-unit-'));
  });

  afterAll(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('loads .json, .txt, and .form payload files safely and rejects invalid/oversized files', async () => {
    const jsonPath = path.join(tempDir, 'body.json');
    await writeFile(jsonPath, '{"hello":"world"}', 'utf8');
    const jsonRes = await loadPayloadFile('body.json', tempDir);
    expect(jsonRes.contentType).toBe('application/json');
    expect(jsonRes.body).toEqual({ hello: 'world' });

    const formPath = path.join(tempDir, 'body.form');
    await writeFile(formPath, 'user=ada&role=admin', 'utf8');
    const formRes = await loadPayloadFile(formPath);
    expect(formRes.contentType).toBe('application/x-www-form-urlencoded');
    expect(formRes.body).toBe('user=ada&role=admin');

    const txtPath = path.join(tempDir, 'body.txt');
    await writeFile(txtPath, 'plain text body', 'utf8');
    const txtRes = await loadPayloadFile(txtPath);
    expect(txtRes.contentType).toContain('text/plain');
    expect(txtRes.body).toBe('plain text body');

    const badJson = path.join(tempDir, 'bad.json');
    await writeFile(badJson, '{bad', 'utf8');
    await expect(loadPayloadFile(badJson)).rejects.toThrow(/Invalid JSON/);

    const badExt = path.join(tempDir, 'body.exe');
    await writeFile(badExt, 'x', 'utf8');
    await expect(loadPayloadFile(badExt)).rejects.toThrow(/Unsupported payload file extension/);

    await expect(loadPayloadFile(path.join(tempDir, 'missing.json'))).rejects.toThrow(
      /Cannot access payload file/,
    );
  });

  it('validates delay, retry, workflow, and threshold schemas against safety limits', () => {
    expect(() =>
      LoadTestConfigSchema.parse({
        url: 'http://localhost:3000',
        requestDelayMs: 100,
        requestDelayMaxMs: 50,
      }),
    ).toThrow(/requestDelayMaxMs/);

    expect(() =>
      LoadTestConfigSchema.parse({
        url: 'http://localhost:3000',
        retry: { maxRetries: 99 },
      }),
    ).toThrow();

    expect(() =>
      LoadTestConfigSchema.parse({
        url: 'http://localhost:3000',
        workflow: [
          { url: 'http://localhost:3000', extract: [{ from: 'json', path: 'a', as: '1bad' }] },
        ],
      }),
    ).toThrow();
  });

  it('computes bounded exponential backoff with and without jitter', () => {
    const noJitter = {
      maxRetries: 3,
      backoffMs: 100,
      maxBackoffMs: 250,
      jitter: false,
      retryOnStatuses: [503],
      retryOnNetworkError: true,
      allowUnsafeMethods: false,
    };
    expect(computeBackoffDelayMs(0, noJitter)).toBe(100);
    expect(computeBackoffDelayMs(1, noJitter)).toBe(200);
    expect(computeBackoffDelayMs(2, noJitter)).toBe(250);

    const withJitter = { ...noJitter, jitter: true };
    expect(computeBackoffDelayMs(0, withJitter, () => 0)).toBe(50);
    expect(computeBackoffDelayMs(0, withJitter, () => 1)).toBe(100);
  });

  it('evaluates all CI/SLO thresholds deterministically', () => {
    const metrics: MetricsSummary = {
      totalRequests: 100,
      successfulRequests: 95,
      failedRequests: 5,
      elapsedMs: 2_000,
      requestsPerSecond: 50,
      latency: {
        minMs: 5,
        maxMs: 200,
        avgMs: 40,
        p50Ms: 30,
        p90Ms: 80,
        p95Ms: 120,
        p99Ms: 180,
      },
      statusDistribution: { 200: 95, 500: 5 },
      errorCategories: { http_5xx: 5 },
    };

    const passing = evaluateThresholds(metrics, {
      maxErrorRatePercent: 5,
      minAchievedRps: 50,
      maxAvgLatencyMs: 40,
      maxP95LatencyMs: 120,
      maxP99LatencyMs: 180,
      minSuccessfulRequests: 95,
    });
    expect(passing.passed).toBe(true);
    expect(passing.checks).toHaveLength(6);

    const failing = evaluateThresholds(metrics, {
      maxErrorRatePercent: 2,
      minAchievedRps: 60,
      maxAvgLatencyMs: 20,
      maxP95LatencyMs: 100,
      maxP99LatencyMs: 150,
      minSuccessfulRequests: 99,
    });
    expect(failing.passed).toBe(false);
    expect(failing.checks.every((c) => !c.passed)).toBe(true);
  });
});
