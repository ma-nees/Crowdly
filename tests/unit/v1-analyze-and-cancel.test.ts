import http from 'node:http';
import { describe, expect, it } from 'vitest';
import { ReportDataInputSchema } from '../../src/commands/analyze.js';
import { signWorkerPayload } from '../../src/distributed/protocol.js';
import { startWorkerServer } from '../../src/distributed/worker.js';

describe('Strict report validation for crowdly analyze (#103)', () => {
  it('accepts a well-formed report payload', () => {
    const res = ReportDataInputSchema.safeParse({
      target: { url: 'http://localhost:3000/api', method: 'GET' },
      summary: {
        totalRequests: 100,
        successfulRequests: 98,
        failedRequests: 2,
        errorRatePercent: 2,
        requestsPerSecond: 10,
      },
      latency: {
        count: 100,
        minMs: 5,
        maxMs: 120,
        avgMs: 25,
        p50Ms: 20,
        p90Ms: 50,
        p95Ms: 75,
        p99Ms: 110,
      },
    });
    expect(res.success).toBe(true);
  });

  it('rejects incomplete, negative, or wrong-typed report fields', () => {
    expect(ReportDataInputSchema.safeParse({ target: {} }).success).toBe(false);
    expect(
      ReportDataInputSchema.safeParse({
        target: { url: 'http://localhost:3000', method: 'GET' },
        summary: {
          totalRequests: -1,
          successfulRequests: 0,
          failedRequests: 0,
          errorRatePercent: 0,
          requestsPerSecond: 0,
        },
        latency: {
          count: 0,
          minMs: 0,
          maxMs: 0,
          avgMs: 0,
          p50Ms: 0,
          p90Ms: 0,
          p95Ms: 0,
          p99Ms: 0,
        },
      }).success,
    ).toBe(false);
  });
});

describe('Real worker cancellation via POST /cancel (#100)', () => {
  it('aborts an in-flight execution and returns the worker to idle', async () => {
    const secret = 'cancel-test-secret';
    const target = http.createServer((_req, res) => {
      setTimeout(() => {
        res.writeHead(200);
        res.end('ok');
      }, 20);
    });
    await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', resolve));
    const addr = target.address();
    if (!addr || typeof addr === 'string') throw new Error('target listen failed');

    const worker = await startWorkerServer({
      workerId: 'w-cancel',
      region: 'local',
      sharedSecret: secret,
    });

    try {
      const execPayload = JSON.stringify({
        executionId: 'exec-cancel-test',
        config: {
          url: `http://127.0.0.1:${addr.port}/slow`,
          method: 'GET',
          headers: {},
          body: null,
          users: 2,
          rate: 5,
          concurrency: 2,
          durationMs: 10_000,
          rampUpMs: 0,
          rampDownMs: 0,
          timeoutMs: 2_000,
          maxRequests: 500,
          authorized: false,
          allowPrivate: false,
          environment: 'development',
          mode: 'normal',
        },
      });

      const execPromise = fetch(`${worker.url}/execute`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Crowdly-Signature': signWorkerPayload(execPayload, secret),
        },
        body: execPayload,
      });

      await new Promise((r) => setTimeout(r, 80));

      const cancelPayload = JSON.stringify({ executionId: 'exec-cancel-test' });
      const cancelRes = await fetch(`${worker.url}/cancel`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Crowdly-Signature': signWorkerPayload(cancelPayload, secret),
        },
        body: cancelPayload,
      });
      expect(cancelRes.status).toBe(200);
      expect(await cancelRes.json()).toEqual({ ok: true, cancelled: true });

      const execRes = await execPromise;
      expect(execRes.status).toBe(200);
      const report = (await execRes.json()) as { totalRequests: number };
      expect(report.totalRequests).toBeLessThan(500);

      const healthRes = await fetch(`${worker.url}/health`);
      expect((await healthRes.json()) as { busy: boolean }).toMatchObject({ busy: false });
    } finally {
      await worker.close();
      await new Promise<void>((resolve) => target.close(() => resolve()));
    }
  });
});
