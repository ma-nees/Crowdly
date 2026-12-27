import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LoadTestEngine } from '../../src/engine/engine.js';

describe('Dashboard & Engine progress integration', () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  it('emits live progress snapshots without interrupting the engine even if callback throws', async () => {
    let callCount = 0;
    const engine = new LoadTestEngine({
      url: baseUrl,
      users: 2,
      rate: 20,
      concurrency: 2,
      durationMs: 600,
      maxRequests: 10,
    });

    const result = await engine.run({
      progressIntervalMs: 50,
      onProgress: () => {
        callCount += 1;
        throw new Error('Dashboard render failure');
      },
    });

    expect(callCount).toBeGreaterThanOrEqual(1);
    expect(result.metrics.successfulRequests).toBeGreaterThan(0);
  });

  it('clamps invalid progress intervals (0, negative, NaN) safely', async () => {
    for (const badInterval of [0, -100, Number.NaN]) {
      const engine = new LoadTestEngine({
        url: baseUrl,
        users: 2,
        rate: 20,
        concurrency: 2,
        durationMs: 250,
        maxRequests: 5,
      });

      const result = await engine.run({
        progressIntervalMs: badInterval,
        onProgress: () => {},
      });

      expect(result.metrics.totalRequests).toBeGreaterThan(0);
    }
  });
});
