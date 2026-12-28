import http from 'node:http';
import { describe, expect, it } from 'vitest';
import { signWorkerPayload } from '../../src/distributed/protocol.js';
import { startCoordinatorServer } from '../../src/distributed/server.js';
import { startWorkerServer } from '../../src/distributed/worker.js';

describe('Coordinator execution lifecycle integration', () => {
  it('orchestrates POST /executions across two workers and rejects mismatched cancel executionId', async () => {
    const secret = 'lifecycle-secret';
    let hits = 0;
    const target = http.createServer((_req, res) => {
      hits += 1;
      res.writeHead(200);
      res.end('ok');
    });
    await new Promise<void>((r) => target.listen(0, '127.0.0.1', r));
    const tAddr = target.address();
    if (!tAddr || typeof tAddr === 'string') throw new Error('target listen failed');

    const coord = await startCoordinatorServer({ sharedSecret: secret });
    const w1 = await startWorkerServer({
      workerId: 'w1',
      region: 'us-east-1',
      sharedSecret: secret,
    });
    const w2 = await startWorkerServer({
      workerId: 'w2',
      region: 'eu-west-1',
      sharedSecret: secret,
    });

    try {
      await w1.registerWith(coord.url);
      await w2.registerWith(coord.url);

      const execPayload = JSON.stringify({
        executionId: 'exec-lc-1',
        url: `http://127.0.0.1:${tAddr.port}/ok`,
        users: 4,
        rate: 100,
        durationMs: 5_000,
        maxRequests: 10,
      });
      const res = await fetch(`${coord.url}/executions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Crowdly-Signature': signWorkerPayload(execPayload, secret),
        },
        body: execPayload,
      });
      expect(res.status).toBe(200);
      const summary = (await res.json()) as {
        executionId: string;
        status: string;
        workers: number;
        regions: Array<{ totalRequests: number }>;
      };
      expect(summary.executionId).toBe('exec-lc-1');
      expect(summary.status).toBe('completed');
      expect(summary.workers).toBe(2);
      expect(summary.regions.reduce((s, r) => s + r.totalRequests, 0)).toBe(10);
      expect(hits).toBe(10);
    } finally {
      await w1.close();
      await w2.close();
      await coord.close();
      await new Promise<void>((r) => target.close(() => r()));
    }
  });

  it('prevents cancelling an unrelated active execution when executionId mismatches', async () => {
    const secret = 'mismatch-secret';
    const target = http.createServer((_req, res) => {
      setTimeout(() => {
        res.writeHead(200);
        res.end('ok');
      }, 20);
    });
    await new Promise<void>((r) => target.listen(0, '127.0.0.1', r));
    const tAddr = target.address();
    if (!tAddr || typeof tAddr === 'string') throw new Error('target listen failed');

    const worker = await startWorkerServer({
      workerId: 'w-iso',
      region: 'local',
      sharedSecret: secret,
    });

    try {
      const execPayload = JSON.stringify({
        executionId: 'exec-A',
        config: {
          url: `http://127.0.0.1:${tAddr.port}/slow`,
          method: 'GET',
          headers: {},
          body: null,
          users: 1,
          rate: 5,
          concurrency: 1,
          durationMs: 10_000,
          rampUpMs: 0,
          rampDownMs: 0,
          timeoutMs: 2_000,
          maxRequests: 100,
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

      await new Promise((r) => setTimeout(r, 60));

      const wrongCancel = JSON.stringify({ executionId: 'exec-B' });
      const wrongRes = await fetch(`${worker.url}/cancel`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Crowdly-Signature': signWorkerPayload(wrongCancel, secret),
        },
        body: wrongCancel,
      });
      expect(wrongRes.status).toBe(409);

      const rightCancel = JSON.stringify({ executionId: 'exec-A' });
      const rightRes = await fetch(`${worker.url}/cancel`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Crowdly-Signature': signWorkerPayload(rightCancel, secret),
        },
        body: rightCancel,
      });
      expect(rightRes.status).toBe(200);
      await execPromise;
    } finally {
      await worker.close();
      await new Promise<void>((r) => target.close(() => r()));
    }
  });

  it('handles cancel-before-start race via pending cancellation (202) and skips dispatch', async () => {
    const secret = 'race-secret';
    const coord = await startCoordinatorServer({ sharedSecret: secret });
    const w1 = await startWorkerServer({
      workerId: 'w-race',
      region: 'local',
      sharedSecret: secret,
    });

    try {
      await w1.registerWith(coord.url);

      // Cancel arrives BEFORE POST /executions
      const cancelPayload = JSON.stringify({ executionId: 'exec-race-1' });
      const cancelRes = await fetch(`${coord.url}/executions/exec-race-1/cancel`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Crowdly-Signature': signWorkerPayload(cancelPayload, secret),
        },
        body: cancelPayload,
      });
      expect(cancelRes.status).toBe(202);
      expect(await cancelRes.json()).toEqual({
        ok: true,
        executionId: 'exec-race-1',
        status: 'cancellation_pending',
      });

      // Subsequent start for the same executionId must immediately return cancelled without dispatching
      const execPayload = JSON.stringify({
        executionId: 'exec-race-1',
        url: 'http://127.0.0.1:9999/never-called',
        users: 2,
        rate: 10,
        durationMs: 5_000,
        maxRequests: 5,
      });
      const execRes = await fetch(`${coord.url}/executions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Crowdly-Signature': signWorkerPayload(execPayload, secret),
        },
        body: execPayload,
      });
      expect(execRes.status).toBe(200);
      expect(await execRes.json()).toEqual({
        executionId: 'exec-race-1',
        status: 'cancelled',
        workers: 0,
        regions: [],
      });
    } finally {
      await w1.close();
      await coord.close();
    }
  });

  it('rejects missing/empty/malformed executionId on worker /cancel even when idle', async () => {
    const secret = 'idle-validate-secret';
    const worker = await startWorkerServer({
      workerId: 'w-idle',
      region: 'local',
      sharedSecret: secret,
    });
    try {
      for (const body of ['{}', '{"executionId":""}', 'not-json']) {
        const res = await fetch(`${worker.url}/cancel`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Crowdly-Signature': signWorkerPayload(body, secret),
          },
          body,
        });
        expect(res.status).toBe(400);
      }

      const valid = JSON.stringify({ executionId: 'exec-valid-idle' });
      const okRes = await fetch(`${worker.url}/cancel`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Crowdly-Signature': signWorkerPayload(valid, secret),
        },
        body: valid,
      });
      expect(okRes.status).toBe(200);
      expect(await okRes.json()).toEqual({ ok: true, cancelled: false });
    } finally {
      await worker.close();
    }
  });

  it('expires pending cancellations after TTL using injectable clock', async () => {
    let fakeNow = 1_000_000;
    const secret = 'ttl-secret';
    const coord = await startCoordinatorServer({
      sharedSecret: secret,
      pendingCancelTtlMs: 30_000,
      now: () => fakeNow,
    });

    try {
      const cancelPayload = JSON.stringify({ executionId: 'exec-ttl-1' });
      const cancelRes = await fetch(`${coord.url}/executions/exec-ttl-1/cancel`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Crowdly-Signature': signWorkerPayload(cancelPayload, secret),
        },
        body: cancelPayload,
      });
      expect(cancelRes.status).toBe(202);

      // Advance past TTL: pending cancellation must be expired and NOT return cancelled
      fakeNow += 30_001;
      const execPayload = JSON.stringify({
        executionId: 'exec-ttl-1',
        url: 'http://127.0.0.1:9999/test',
        users: 1,
        rate: 10,
        durationMs: 1_000,
        maxRequests: 1,
      });
      const execRes = await fetch(`${coord.url}/executions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Crowdly-Signature': signWorkerPayload(execPayload, secret),
        },
        body: execPayload,
      });
      // No workers registered -> 409 (not 200 cancelled!) proving expired entry was pruned
      expect(execRes.status).toBe(409);
    } finally {
      await coord.close();
    }
  });
});
