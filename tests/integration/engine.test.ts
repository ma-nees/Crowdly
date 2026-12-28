import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LoadTestEngine } from '../../src/engine/engine.js';

describe('LoadTestEngine integration', () => {
  let server: http.Server;
  let baseUrl: string;
  let activeConnections = 0;
  let maxObservedConcurrency = 0;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      activeConnections += 1;
      if (activeConnections > maxObservedConcurrency) {
        maxObservedConcurrency = activeConnections;
      }

      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const finish = (status: number, body: string) => {
          activeConnections = Math.max(0, activeConnections - 1);
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(body);
        };

        if (req.url === '/ok') {
          finish(200, JSON.stringify({ ok: true, method: req.method }));
          return;
        }
        if (req.url === '/echo') {
          const raw = Buffer.concat(chunks).toString('utf8');
          finish(201, JSON.stringify({ method: req.method, body: raw ? JSON.parse(raw) : null }));
          return;
        }
        if (req.url === '/not-found') {
          finish(404, JSON.stringify({ error: 'Not Found' }));
          return;
        }
        if (req.url === '/error') {
          finish(500, JSON.stringify({ error: 'Internal Server Error' }));
          return;
        }
        if (req.url?.startsWith('/redirect/')) {
          const code = Number(req.url.split('/')[2]) || 302;
          activeConnections = Math.max(0, activeConnections - 1);
          res.writeHead(code, { Location: '/ok' });
          res.end();
          return;
        }
        if (req.url === '/slow') {
          const timer = setTimeout(() => {
            finish(200, JSON.stringify({ slow: true }));
          }, 300);
          res.on('close', () => {
            clearTimeout(timer);
            activeConnections = Math.max(0, activeConnections - 1);
          });
          return;
        }
        finish(200, JSON.stringify({ default: true }));
      });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('executes successful GET requests and tracks metrics accurately', async () => {
    const engine = new LoadTestEngine({
      url: `${baseUrl}/ok`,
      method: 'GET',
      users: 5,
      rate: 50,
      concurrency: 5,
      durationMs: 2_000,
      maxRequests: 5,
    });

    const result = await engine.run();
    expect(result.terminationReason).toBe('max_requests_reached');
    expect(result.metrics.totalRequests).toBe(5);
    expect(result.metrics.successfulRequests).toBe(5);
    expect(result.metrics.failedRequests).toBe(0);
    expect(result.metrics.statusDistribution[200]).toBe(5);
    expect(result.metrics.latency.minMs).toBeGreaterThan(0);
    expect(result.metrics.latency.maxMs).toBeGreaterThanOrEqual(result.metrics.latency.minMs);
  });

  it('supports POST with JSON payload and PUT/PATCH/DELETE methods', async () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'] as const) {
      const engine = new LoadTestEngine({
        url: `${baseUrl}/echo`,
        method,
        body: { hello: 'world' },
        users: 2,
        rate: 20,
        concurrency: 2,
        durationMs: 1_000,
        maxRequests: 2,
      });
      const result = await engine.run();
      expect(result.metrics.successfulRequests).toBe(2);
      expect(result.metrics.statusDistribution[201]).toBe(2);
    }
  });

  it('tracks HTTP 404 and HTTP 500 failures', async () => {
    const res404 = await new LoadTestEngine({
      url: `${baseUrl}/not-found`,
      users: 2,
      rate: 20,
      concurrency: 2,
      durationMs: 1_000,
      maxRequests: 2,
    }).run();

    expect(res404.metrics.failedRequests).toBe(2);
    expect(res404.metrics.statusDistribution[404]).toBe(2);
    expect(res404.metrics.errorCategories.http_4xx).toBe(2);

    const res500 = await new LoadTestEngine({
      url: `${baseUrl}/error`,
      users: 2,
      rate: 20,
      concurrency: 2,
      durationMs: 1_000,
      maxRequests: 2,
    }).run();

    expect(res500.metrics.failedRequests).toBe(2);
    expect(res500.metrics.statusDistribution[500]).toBe(2);
    expect(res500.metrics.errorCategories.http_5xx).toBe(2);
  });

  it('handles connection refused and cleans up', async () => {
    // Bind and immediately close a port to get an unused port
    const tempServer = http.createServer();
    await new Promise<void>((resolve) => tempServer.listen(0, '127.0.0.1', () => resolve()));
    const closedPort = (tempServer.address() as AddressInfo).port;
    await new Promise<void>((resolve) => tempServer.close(() => resolve()));

    const result = await new LoadTestEngine({
      url: `http://127.0.0.1:${closedPort}/`,
      users: 2,
      rate: 20,
      concurrency: 2,
      durationMs: 1_000,
      maxRequests: 2,
    }).run();

    expect(result.metrics.totalRequests).toBe(2);
    expect(result.metrics.failedRequests).toBe(2);
    expect(result.metrics.errorCategories.connection_refused).toBe(2);
  });

  it('handles request timeouts', async () => {
    const result = await new LoadTestEngine({
      url: `${baseUrl}/slow`,
      users: 2,
      rate: 20,
      concurrency: 2,
      durationMs: 2_000,
      maxRequests: 2,
      timeoutMs: 100,
    }).run();

    expect(result.metrics.totalRequests).toBe(2);
    expect(result.metrics.failedRequests).toBe(2);
    expect(result.metrics.errorCategories.timeout).toBe(2);
  });

  it('enforces concurrency limits and RPS pacing', async () => {
    maxObservedConcurrency = 0;
    const result = await new LoadTestEngine({
      url: `${baseUrl}/ok`,
      users: 10,
      rate: 10,
      concurrency: 2,
      durationMs: 400,
      maxRequests: 50,
    }).run();

    expect(result.terminationReason).toBe('duration_reached');
    expect(maxObservedConcurrency).toBeLessThanOrEqual(2);
    expect(result.metrics.totalRequests).toBeGreaterThanOrEqual(2);
    expect(result.metrics.totalRequests).toBeLessThanOrEqual(8);
  });

  it('does not follow redirects automatically and classifies 301, 302, 307, 308 explicitly', async () => {
    for (const statusCode of [301, 302, 307, 308]) {
      const result = await new LoadTestEngine({
        url: `${baseUrl}/redirect/${statusCode}`,
        users: 2,
        rate: 20,
        concurrency: 2,
        durationMs: 1_000,
        maxRequests: 2,
      }).run();

      expect(result.metrics.totalRequests).toBe(2);
      expect(result.metrics.successfulRequests).toBe(0);
      expect(result.metrics.failedRequests).toBe(2);
      expect(result.metrics.statusDistribution[statusCode]).toBe(2);
      expect(result.metrics.errorCategories.http_3xx).toBe(2);
    }
  });

  it('bounds dispatch rate under slow responses and concurrency saturation', async () => {
    maxObservedConcurrency = 0;
    const result = await new LoadTestEngine({
      url: `${baseUrl}/slow`,
      users: 2,
      rate: 50,
      concurrency: 2,
      durationMs: 650,
      maxRequests: 50,
      timeoutMs: 1_000,
    }).run();

    expect(maxObservedConcurrency).toBeLessThanOrEqual(2);
    // Each /slow response takes ~300ms; with concurrency=2 over 650ms, at most ~4 requests can complete
    expect(result.metrics.totalRequests).toBeGreaterThanOrEqual(2);
    expect(result.metrics.totalRequests).toBeLessThanOrEqual(6);
  });

  it('supports graceful cancellation', async () => {
    const engine = new LoadTestEngine({
      url: `${baseUrl}/ok`,
      users: 2,
      rate: 10,
      concurrency: 2,
      durationMs: 5_000,
      maxRequests: 1_000,
    });

    setTimeout(() => engine.stop(), 150);
    const result = await engine.run();

    expect(result.terminationReason).toBe('cancelled');
    expect(result.metrics.elapsedMs).toBeLessThan(1_000);
  });

  it('executes weighted endpoints concurrently according to configured distribution', async () => {
    const result = await new LoadTestEngine({
      url: `${baseUrl}/ok`,
      users: 4,
      rate: 200,
      concurrency: 4,
      durationMs: 2_000,
      maxRequests: 8,
      endpoints: [
        { url: `${baseUrl}/ok`, method: 'GET', headers: {}, weight: 3 },
        { url: `${baseUrl}/not-found`, method: 'GET', headers: {}, weight: 1 },
      ],
    }).run();

    expect(result.metrics.totalRequests).toBe(8);
    expect(result.metrics.statusDistribution[200]).toBe(6);
    expect(result.metrics.statusDistribution[404]).toBe(2);
  });

  it('rejects non-localhost weighted endpoints without authorized=true', () => {
    expect(
      () =>
        new LoadTestEngine({
          url: `${baseUrl}/ok`,
          endpoints: [{ url: 'https://api.example.com/health', method: 'GET', weight: 1 }],
        }),
    ).toThrow(/--authorized/);
  });

  it('runs custom mode stages, records stage transitions, and supports cancellation during transitions', async () => {
    const engine = new LoadTestEngine({
      url: `${baseUrl}/ok`,
      mode: 'custom',
      users: 4,
      rate: 40,
      concurrency: 4,
      maxRequests: 500,
      stages: [
        { durationMs: 120, targetRps: 30, targetUsers: 2 },
        { durationMs: 2_000, targetRps: 60, targetUsers: 4 },
      ],
    });

    setTimeout(() => engine.stop(), 260);
    const result = await engine.run();

    expect(result.terminationReason).toBe('cancelled');
    expect(result.timeline.some((ev) => ev.event === 'Stage 2 started')).toBe(true);
    expect(result.metrics.totalRequests).toBeGreaterThanOrEqual(2);
  });

  it('executes stress and spike modes cleanly', async () => {
    const stressResult = await new LoadTestEngine({
      url: `${baseUrl}/ok`,
      mode: 'stress',
      users: 4,
      rate: 100,
      concurrency: 4,
      durationMs: 250,
      maxRequests: 12,
    }).run();
    expect(stressResult.metrics.totalRequests).toBeGreaterThanOrEqual(1);

    const spikeResult = await new LoadTestEngine({
      url: `${baseUrl}/ok`,
      mode: 'spike',
      users: 4,
      rate: 100,
      concurrency: 4,
      durationMs: 250,
      maxRequests: 12,
    }).run();
    expect(spikeResult.metrics.totalRequests).toBeGreaterThanOrEqual(1);
  });

  it('collects periodic time-series buckets and flushes on short or cancelled runs', async () => {
    const result = await new LoadTestEngine({
      url: `${baseUrl}/ok`,
      users: 2,
      rate: 30,
      concurrency: 2,
      durationMs: 450,
      maxRequests: 100,
    }).run({ sampleIntervalMs: 120 });

    expect(result.timeBuckets).toBeDefined();
    expect(result.timeBuckets!.length).toBeGreaterThanOrEqual(2);
    const totalInBuckets = result.timeBuckets!.reduce((sum, b) => sum + b.totalRequests, 0);
    expect(totalInBuckets).toBe(result.metrics.totalRequests);
  });
});
