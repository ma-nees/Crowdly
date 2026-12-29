import { describe, expect, it } from 'vitest';
import {
  signWorkerPayload,
  verifyWorkerSignature,
  WorkerRegistrationSchema,
} from '../../src/distributed/protocol.js';
import { startCoordinatorServer } from '../../src/distributed/server.js';
import { startWorkerServer } from '../../src/distributed/worker.js';

describe('Security hardening regressions', () => {
  it('rejects malformed, short, and non-hex HMAC signatures', () => {
    const secret = 'test-secret';
    const payload = '{"ok":true}';
    const valid = signWorkerPayload(payload, secret);

    expect(verifyWorkerSignature(payload, valid, secret)).toBe(true);
    expect(verifyWorkerSignature(payload, '', secret)).toBe(false);
    expect(verifyWorkerSignature(payload, valid.slice(0, 32), secret)).toBe(false);
    expect(verifyWorkerSignature(payload, 'z'.repeat(64), secret)).toBe(false);
    expect(verifyWorkerSignature(payload, `${valid}aa`, secret)).toBe(false);
  });

  it('rejects non-HTTP(S) worker endpoint URLs', () => {
    for (const badUrl of ['file:///etc/passwd', 'ftp://example.com/w', 'javascript:alert(1)']) {
      const res = WorkerRegistrationSchema.safeParse({
        workerId: 'w-bad',
        region: 'local',
        endpointUrl: badUrl,
        maxUsers: 10,
        maxRps: 50,
        registeredAt: '2026-12-29T00:00:00Z',
      });
      expect(res.success).toBe(false);
    }

    const ok = WorkerRegistrationSchema.safeParse({
      workerId: 'w-ok',
      region: 'local',
      endpointUrl: 'https://worker.example.com:8443',
      maxUsers: 10,
      maxRps: 50,
      registeredAt: '2026-12-29T00:00:00Z',
    });
    expect(ok.success).toBe(true);
  });

  it('rejects malformed HMAC signatures on coordinator HTTP endpoints', async () => {
    const coord = await startCoordinatorServer({ sharedSecret: 'coord-sec' });
    try {
      for (const sig of ['', 'not-hex', 'a'.repeat(32)]) {
        const res = await fetch(`${coord.url}/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Crowdly-Signature': sig },
          body: '{}',
        });
        expect(res.status).toBe(401);
      }
    } finally {
      await coord.close();
    }
  });

  it('rejects executions producing partial zero-value slices before dispatching', async () => {
    const secret = 'slice-sec';
    const coord = await startCoordinatorServer({ sharedSecret: secret });
    const w1 = await startWorkerServer({
      workerId: 'w1',
      region: 'r1',
      sharedSecret: secret,
    });
    const w2 = await startWorkerServer({
      workerId: 'w2',
      region: 'r2',
      sharedSecret: secret,
    });
    try {
      await w1.registerWith(coord.url);
      await w2.registerWith(coord.url);

      // 2 workers registered, only 1 user requested -> w2 would get 0 users with non-zero RPS
      const execPayload = JSON.stringify({
        executionId: 'exec-zero-slice',
        url: 'http://127.0.0.1:9999/never-called',
        users: 1,
        rate: 10,
        durationMs: 1_000,
        maxRequests: 4,
      });
      const res = await fetch(`${coord.url}/executions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Crowdly-Signature': signWorkerPayload(execPayload, secret),
        },
        body: execPayload,
      });
      expect(res.status).toBe(400);
    } finally {
      await w1.close();
      await w2.close();
      await coord.close();
    }
  });

  it('rejects malformed HMAC signatures on worker HTTP endpoints', async () => {
    const worker = await startWorkerServer({
      workerId: 'w-sig',
      region: 'local',
      sharedSecret: 'worker-sec',
    });
    try {
      for (const path of ['/execute', '/cancel']) {
        for (const sig of ['', 'not-hex', 'b'.repeat(32)]) {
          const res = await fetch(`${worker.url}${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-Crowdly-Signature': sig },
            body: '{}',
          });
          expect(res.status).toBe(401);
        }
      }
    } finally {
      await worker.close();
    }
  });

  it('enforces 1,000-worker cap and allows re-registering an existing worker at capacity', async () => {
    const secret = 'cap-sec';
    const coord = await startCoordinatorServer({ sharedSecret: secret });
    try {
      const registerOne = async (workerId: string, maxUsers = 10) => {
        const body = JSON.stringify({
          workerId,
          region: 'local',
          endpointUrl: 'http://127.0.0.1:8080',
          maxUsers,
          maxRps: 50,
          registeredAt: '2026-12-29T00:00:00Z',
        });
        return fetch(`${coord.url}/register`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Crowdly-Signature': signWorkerPayload(body, secret),
          },
          body,
        });
      };

      for (let i = 0; i < 1_000; i += 1) {
        const res = await registerOne(`w-${i}`);
        expect(res.status).toBe(200);
      }
      expect(coord.getWorkers()).toHaveLength(1_000);

      // New worker #1001 must be rejected with 429
      const overflowRes = await registerOne('w-overflow');
      expect(overflowRes.status).toBe(429);
      expect(coord.getWorkers()).toHaveLength(1_000);

      // Re-registering an existing worker ID must still succeed
      const updateRes = await registerOne('w-0', 25);
      expect(updateRes.status).toBe(200);
      expect(coord.getWorkers()).toHaveLength(1_000);
    } finally {
      await coord.close();
    }
  });
});
