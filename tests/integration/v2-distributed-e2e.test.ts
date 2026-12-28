import http from 'node:http';
import { describe, expect, it } from 'vitest';
import {
  partitionWorkload,
  signWorkerPayload,
  type WorkerResultReport,
} from '../../src/distributed/protocol.js';
import { startCoordinatorServer } from '../../src/distributed/server.js';
import { startWorkerServer } from '../../src/distributed/worker.js';

describe('Genuine multi-worker distributed execution E2E (#100)', () => {
  it('executes real HTTP requests across two workers and aggregates real results', async () => {
    const secret = 'e2e-distributed-secret';
    let targetHits = 0;

    const target = http.createServer((_req, res) => {
      targetHits += 1;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
    await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', resolve));
    const targetAddr = target.address();
    if (!targetAddr || typeof targetAddr === 'string') {
      throw new Error('Failed to start target server');
    }
    const targetUrl = `http://127.0.0.1:${targetAddr.port}/ping`;

    const coordinator = await startCoordinatorServer({ sharedSecret: secret });
    const worker1 = await startWorkerServer({
      workerId: 'w-local-1',
      region: 'region-a',
      sharedSecret: secret,
    });
    const worker2 = await startWorkerServer({
      workerId: 'w-local-2',
      region: 'region-b',
      sharedSecret: secret,
    });

    try {
      await worker1.registerWith(coordinator.url);
      await worker2.registerWith(coordinator.url);
      expect(coordinator.getWorkers()).toHaveLength(2);

      const slices = partitionWorkload(coordinator.getWorkers(), 4, 200, 10);
      const workers = [worker1, worker2];

      const reports = await Promise.all(
        slices.map(async (slice, idx) => {
          const worker = workers[idx]!;
          const payload = JSON.stringify({
            executionId: 'exec-e2e-test',
            config: {
              url: targetUrl,
              method: 'GET',
              headers: {},
              body: null,
              users: slice.assignedUsers,
              rate: Math.max(1, Math.floor(slice.assignedRps)),
              concurrency: slice.assignedUsers,
              durationMs: 5_000,
              rampUpMs: 0,
              rampDownMs: 0,
              timeoutMs: 2_000,
              maxRequests: slice.assignedMaxRequests,
              authorized: false,
              allowPrivate: false,
              environment: 'development',
              mode: 'normal',
            },
          });
          const res = await fetch(`${worker.url}/execute`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Crowdly-Signature': signWorkerPayload(payload, secret),
            },
            body: payload,
          });
          expect(res.status).toBe(200);
          return (await res.json()) as WorkerResultReport;
        }),
      );

      // Target server genuinely received all 10 HTTP requests from the 2 workers
      expect(targetHits).toBe(10);
      expect(reports[0]?.totalRequests).toBe(5);
      expect(reports[1]?.totalRequests).toBe(5);

      const aggPayload = JSON.stringify({ reports });
      const aggRes = await fetch(`${coordinator.url}/aggregate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Crowdly-Signature': signWorkerPayload(aggPayload, secret),
        },
        body: aggPayload,
      });
      expect(aggRes.status).toBe(200);
      const agg = (await aggRes.json()) as {
        regions: Array<{ region: string; totalRequests: number; successfulRequests: number }>;
      };
      expect(agg.regions).toHaveLength(2);
      const totalAgg = agg.regions.reduce((s, r) => s + r.totalRequests, 0);
      expect(totalAgg).toBe(10);
    } finally {
      await worker1.close();
      await worker2.close();
      await coordinator.close();
      await new Promise<void>((resolve) => target.close(() => resolve()));
    }
  });
});
