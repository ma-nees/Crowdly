import { describe, expect, it } from 'vitest';
import { signWorkerPayload } from '../../src/distributed/protocol.js';
import { startCoordinatorServer } from '../../src/distributed/server.js';

describe('Distributed coordinator server integration (#100, #102)', () => {
  it('registers HMAC-authenticated workers, rejects bad signatures, and aggregates regions', async () => {
    const secret = 'integration-test-secret';
    const coordinator = await startCoordinatorServer({ sharedSecret: secret });

    try {
      const healthRes = await fetch(`${coordinator.url}/health`);
      expect(healthRes.status).toBe(200);
      expect(await healthRes.json()).toEqual({ status: 'ok', workerCount: 0 });

      // Unauthorized registration must be rejected
      const badPayload = JSON.stringify({
        workerId: 'w-bad',
        region: 'us-east-1',
        endpointUrl: 'http://bad.local:8080',
        maxUsers: 10,
        maxRps: 50,
        registeredAt: '2026-12-28T00:00:00Z',
      });
      const badRes = await fetch(`${coordinator.url}/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Crowdly-Signature': '00'.repeat(32) },
        body: badPayload,
      });
      expect(badRes.status).toBe(401);

      // Register valid worker
      const w1Payload = JSON.stringify({
        workerId: 'w1',
        region: 'us-east-1',
        endpointUrl: 'http://w1.local:8080',
        maxUsers: 100,
        maxRps: 500,
        registeredAt: '2026-12-28T00:00:00Z',
      });
      const w1Res = await fetch(`${coordinator.url}/register`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Crowdly-Signature': signWorkerPayload(w1Payload, secret),
        },
        body: w1Payload,
      });
      expect(w1Res.status).toBe(200);
      expect(coordinator.getWorkers()).toHaveLength(1);

      // Aggregate regional results
      const aggPayload = JSON.stringify({
        reports: [
          {
            workerId: 'w1',
            region: 'us-east-1',
            totalRequests: 40,
            successfulRequests: 39,
            failedRequests: 1,
            elapsedMs: 1000,
            p95Ms: 75,
            avgMs: 25,
          },
          {
            workerId: 'w2',
            region: 'ap-south-1',
            totalRequests: 60,
            successfulRequests: 60,
            failedRequests: 0,
            elapsedMs: 1000,
            p95Ms: 110,
            avgMs: 40,
          },
        ],
      });
      const aggRes = await fetch(`${coordinator.url}/aggregate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Crowdly-Signature': signWorkerPayload(aggPayload, secret),
        },
        body: aggPayload,
      });
      expect(aggRes.status).toBe(200);
      const aggJson = (await aggRes.json()) as {
        regions: Array<{ region: string; totalRequests: number }>;
      };
      expect(aggJson.regions).toHaveLength(2);
      expect(aggJson.regions[0]?.region).toBe('ap-south-1');
      expect(aggJson.regions[1]?.region).toBe('us-east-1');
    } finally {
      await coordinator.close();
    }
  });
});
