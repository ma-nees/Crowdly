import http from 'node:http';
import { describe, expect, it } from 'vitest';
import { partitionWorkload, signWorkerPayload } from '../../src/distributed/protocol.js';
import { startCoordinatorServer } from '../../src/distributed/server.js';

interface RecordedWorker {
  url: string;
  execRequests: number;
  cancelRequests: number;
  close: () => Promise<void>;
}

async function startRecordingWorker(
  statusOnExecute: number,
  bodyOnExecute?: unknown,
): Promise<RecordedWorker> {
  const rec: RecordedWorker = {
    url: '',
    execRequests: 0,
    cancelRequests: 0,
    close: async () => undefined,
  };
  const server = http.createServer(async (req, res) => {
    for await (const _chunk of req) {
      // drain request body
    }
    if (req.url === '/execute') {
      rec.execRequests += 1;
      res.writeHead(statusOnExecute, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(bodyOnExecute ?? { error: 'simulated worker failure' }));
      return;
    }
    if (req.url === '/cancel') {
      rec.cancelRequests += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, cancelled: true }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('recording worker failed to bind');
  rec.url = `http://127.0.0.1:${addr.port}`;
  rec.close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return rec;
}

async function registerWorker(
  coordUrl: string,
  secret: string,
  worker: {
    workerId: string;
    region: string;
    endpointUrl: string;
    maxUsers: number;
    maxRps: number;
    maxRequests?: number;
  },
): Promise<void> {
  const payload = JSON.stringify({
    ...worker,
    registeredAt: '2026-12-29T00:00:00Z',
  });
  const res = await fetch(`${coordUrl}/register`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Crowdly-Signature': signWorkerPayload(payload, secret),
    },
    body: payload,
  });
  expect(res.status).toBe(200);
}

describe('Distributed allocation hardening & failure cleanup', () => {
  it('conserves exact users, RPS, and maxRequests across mixed capacities', () => {
    const workers = [
      {
        workerId: 'tiny',
        region: 'r1',
        endpointUrl: 'http://127.0.0.1:8001',
        maxUsers: 2,
        maxRps: 15,
        maxRequests: 10,
        registeredAt: '2026-12-29T00:00:00Z',
      },
      {
        workerId: 'mid',
        region: 'r2',
        endpointUrl: 'http://127.0.0.1:8002',
        maxUsers: 5,
        maxRps: 40,
        maxRequests: 30,
        registeredAt: '2026-12-29T00:00:00Z',
      },
      {
        workerId: 'big',
        region: 'r3',
        endpointUrl: 'http://127.0.0.1:8003',
        maxUsers: 50,
        maxRps: 500,
        maxRequests: 200,
        registeredAt: '2026-12-29T00:00:00Z',
      },
    ];
    const slices = partitionWorkload(workers, 17, 100, 95);
    expect(slices.reduce((s, x) => s + x.assignedUsers, 0)).toBe(17);
    expect(Math.abs(slices.reduce((s, x) => s + x.assignedRps, 0) - 100)).toBeLessThanOrEqual(1e-6);
    expect(slices.reduce((s, x) => s + x.assignedMaxRequests, 0)).toBe(95);
    for (let i = 0; i < workers.length; i += 1) {
      expect(slices[i]!.assignedUsers).toBeLessThanOrEqual(workers[i]!.maxUsers);
      expect(slices[i]!.assignedRps).toBeLessThanOrEqual(workers[i]!.maxRps);
      expect(slices[i]!.assignedMaxRequests).toBeLessThanOrEqual(workers[i]!.maxRequests!);
    }
  });

  it('rejects zero-value partial slices before sending ANY /execute request', async () => {
    const secret = 'no-dispatch-secret';
    const coord = await startCoordinatorServer({ sharedSecret: secret });
    const w1 = await startRecordingWorker(200);
    const w2 = await startRecordingWorker(200);
    try {
      await registerWorker(coord.url, secret, {
        workerId: 'w1',
        region: 'r1',
        endpointUrl: w1.url,
        maxUsers: 10,
        maxRps: 100,
      });
      await registerWorker(coord.url, secret, {
        workerId: 'w2',
        region: 'r2',
        endpointUrl: w2.url,
        maxUsers: 10,
        maxRps: 100,
      });

      const payload = JSON.stringify({
        executionId: 'exec-zero-check',
        url: 'http://127.0.0.1:9999/never',
        users: 1,
        rate: 10,
        durationMs: 1_000,
        maxRequests: 4,
      });
      const res = await fetch(`${coord.url}/executions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Crowdly-Signature': signWorkerPayload(payload, secret),
        },
        body: payload,
      });
      expect(res.status).toBe(400);
      expect(w1.execRequests).toBe(0);
      expect(w2.execRequests).toBe(0);
    } finally {
      await w1.close();
      await w2.close();
      await coord.close();
    }
  });

  it('cleans up execution state and sends cancel to assigned workers on partial failure', async () => {
    const secret = 'partial-fail-secret';
    const coord = await startCoordinatorServer({ sharedSecret: secret });
    const wOk = await startRecordingWorker(200, {
      workerId: 'w-ok',
      region: 'r1',
      totalRequests: 5,
      successfulRequests: 5,
      failedRequests: 0,
      elapsedMs: 100,
      p95Ms: 20,
      avgMs: 10,
    });
    const wFail = await startRecordingWorker(500, { error: 'boom' });
    try {
      await registerWorker(coord.url, secret, {
        workerId: 'w-ok',
        region: 'r1',
        endpointUrl: wOk.url,
        maxUsers: 10,
        maxRps: 100,
      });
      await registerWorker(coord.url, secret, {
        workerId: 'w-fail',
        region: 'r2',
        endpointUrl: wFail.url,
        maxUsers: 10,
        maxRps: 100,
      });

      const payload = JSON.stringify({
        executionId: 'exec-partial-fail',
        url: 'http://127.0.0.1:9999/test',
        users: 4,
        rate: 20,
        durationMs: 1_000,
        maxRequests: 10,
      });
      const res = await fetch(`${coord.url}/executions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Crowdly-Signature': signWorkerPayload(payload, secret),
        },
        body: payload,
      });
      expect(res.status).toBe(502);
      expect(wOk.execRequests).toBe(1);
      expect(wFail.execRequests).toBe(1);
      expect(wOk.cancelRequests).toBe(1);
      expect(wFail.cancelRequests).toBe(1);

      // Reusing the same executionId must NOT return 409 — proving activeExecutions was cleaned up
      const retryRes = await fetch(`${coord.url}/executions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Crowdly-Signature': signWorkerPayload(payload, secret),
        },
        body: payload,
      });
      expect(retryRes.status).not.toBe(409);
      expect(retryRes.status).toBe(502);
      expect(wOk.execRequests).toBe(2);
      expect(wFail.execRequests).toBe(2);
      expect(wOk.cancelRequests).toBe(2);
      expect(wFail.cancelRequests).toBe(2);
    } finally {
      await wOk.close();
      await wFail.close();
      await coord.close();
    }
  });
});
