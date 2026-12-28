import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createProgram } from '../../src/cli/program.js';
import { THRESHOLD_FAILED_EXIT_CODE } from '../../src/config/defaults.js';
import { LoadTestEngine } from '../../src/engine/engine.js';

describe('Phase 3 integration: workflows, retries, auth, delays, and CI thresholds', () => {
  let server: http.Server;
  let baseUrl: string;
  let tempDir: string;
  let prevHistoryEnv: string | undefined;
  let vuCounter = 0;
  let flakyGetHits = 0;
  let unsafePostHits = 0;
  const authHeadersSeen: string[] = [];

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        if (req.url === '/login' && req.method === 'POST') {
          vuCounter += 1;
          const id = vuCounter;
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'Set-Cookie': `sid=cookie-${id}; Path=/; HttpOnly`,
          });
          res.end(JSON.stringify({ data: { token: `tok-${id}`, userId: String(id) } }));
          return;
        }
        if (req.url?.startsWith('/profile/') && req.method === 'GET') {
          const id = req.url.split('/')[2]?.split('?')[0];
          const auth = req.headers.authorization;
          const cookie = req.headers.cookie;
          if (auth === `Bearer tok-${id}` && cookie?.includes(`sid=cookie-${id}`)) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: true, id }));
          } else {
            res.writeHead(403, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'VU state mismatch' }));
          }
          return;
        }
        if (req.url === '/flaky-get' && req.method === 'GET') {
          flakyGetHits += 1;
          if (flakyGetHits % 2 === 1) {
            res.writeHead(503, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'unavailable' }));
          } else {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ recovered: true }));
          }
          return;
        }
        if (req.url === '/unsafe-post' && req.method === 'POST') {
          unsafePostHits += 1;
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'fail' }));
          return;
        }
        if (req.url === '/auth-check') {
          authHeadersSeen.push(
            `${req.headers.authorization ?? ''}|${String(req.headers['x-api-key'] ?? '')}`,
          );
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        if (req.url === '/bad-json') {
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end('not-json');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    tempDir = await mkdtemp(path.join(tmpdir(), 'crowdly-p3-int-'));
    prevHistoryEnv = process.env.CROWDLY_HISTORY_PATH;
    process.env.CROWDLY_HISTORY_PATH = path.join(tempDir, 'history.json');
  });

  afterAll(async () => {
    if (prevHistoryEnv === undefined) {
      delete process.env.CROWDLY_HISTORY_PATH;
    } else {
      process.env.CROWDLY_HISTORY_PATH = prevHistoryEnv;
    }
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await rm(tempDir, { recursive: true, force: true });
  });

  it('executes multi-step workflows with isolated per-VU cookies/tokens and think-time', async () => {
    vuCounter = 0;
    const result = await new LoadTestEngine({
      url: `${baseUrl}/login`,
      users: 4,
      rate: 50,
      concurrency: 4,
      durationMs: 3_000,
      maxRequests: 4,
      workflow: [
        {
          name: 'login',
          url: `${baseUrl}/login`,
          method: 'POST',
          extract: [
            { from: 'json', path: 'data.token', as: 'token', required: true },
            { from: 'json', path: 'data.userId', as: 'userId', required: true },
          ],
          thinkTimeMs: 10,
        },
        {
          name: 'profile',
          url: `${baseUrl}/profile/{{userId}}`,
          method: 'GET',
          headers: { Authorization: 'Bearer {{token}}' },
        },
      ],
    }).run();

    // 4 workflow iterations * 2 steps = 8 requests, all 200 OK (no cross-VU state leakage)
    expect(result.metrics.totalRequests).toBe(8);
    expect(result.metrics.successfulRequests).toBe(8);
    expect(result.metrics.failedRequests).toBe(0);
  });

  it('aborts remaining workflow steps when required extraction fails', async () => {
    const result = await new LoadTestEngine({
      url: `${baseUrl}/bad-json`,
      users: 1,
      rate: 20,
      concurrency: 1,
      durationMs: 1_000,
      maxRequests: 1,
      workflow: [
        {
          name: 'step1',
          url: `${baseUrl}/bad-json`,
          method: 'GET',
          extract: [{ from: 'json', path: 'data.token', as: 'token', required: true }],
        },
        {
          name: 'step2-skipped',
          url: `${baseUrl}/ok`,
          method: 'GET',
        },
      ],
    }).run();

    expect(result.metrics.totalRequests).toBe(1);
    expect(result.metrics.failedRequests).toBe(1);
    expect(result.failures[0]?.errorMessage).toContain('Workflow extraction failed');
  });

  it('retries safe GET requests with backoff while blocking unsafe POST retries by default', async () => {
    flakyGetHits = 0;
    const getResult = await new LoadTestEngine({
      url: `${baseUrl}/flaky-get`,
      method: 'GET',
      users: 1,
      rate: 20,
      concurrency: 1,
      durationMs: 2_000,
      maxRequests: 1,
      retry: {
        maxRetries: 1,
        backoffMs: 10,
        maxBackoffMs: 50,
        jitter: false,
        retryOnStatuses: [503],
        retryOnNetworkError: true,
        allowUnsafeMethods: false,
      },
    }).run();

    expect(getResult.metrics.successfulRequests).toBe(1);
    expect(getResult.metrics.retriedRequests).toBe(1);
    expect(getResult.metrics.totalRetryAttempts).toBe(1);

    unsafePostHits = 0;
    const postResult = await new LoadTestEngine({
      url: `${baseUrl}/unsafe-post`,
      method: 'POST',
      users: 1,
      rate: 20,
      concurrency: 1,
      durationMs: 2_000,
      maxRequests: 1,
      retry: {
        maxRetries: 2,
        backoffMs: 10,
        maxBackoffMs: 50,
        jitter: false,
        retryOnStatuses: [503],
        retryOnNetworkError: true,
        allowUnsafeMethods: false,
      },
    }).run();

    expect(unsafePostHits).toBe(1);
    expect(postResult.metrics.failedRequests).toBe(1);
  });

  it('redacts --bearer/--api-key and exits with code 2 when CI threshold gates fail', async () => {
    authHeadersSeen.length = 0;
    const prevExitCode = process.exitCode;
    const logs: string[] = [];
    const logSpy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });

    try {
      process.exitCode = 0;
      const program = createProgram();
      await program.parseAsync([
        'node',
        'crowdly',
        'test',
        `${baseUrl}/auth-check`,
        '--bearer',
        'cli-secret-bearer',
        '--api-key',
        'cli-secret-apikey',
        '--max-requests',
        '2',
        '--duration',
        '2s',
        '--rate',
        '20',
        '--users',
        '1',
        '--min-rps',
        '99999',
        '--threshold-json',
        '--no-progress',
      ]);

      expect(process.exitCode).toBe(THRESHOLD_FAILED_EXIT_CODE);
      expect(authHeadersSeen[0]).toBe('Bearer cli-secret-bearer|cli-secret-apikey');

      const out = logs.join('\n');
      expect(out).not.toContain('cli-secret-bearer');
      expect(out).not.toContain('cli-secret-apikey');
      expect(out).toContain('"passed": false');

      const histRaw = await readFile(process.env.CROWDLY_HISTORY_PATH!, 'utf8');
      expect(histRaw).not.toContain('cli-secret-bearer');
      expect(histRaw).not.toContain('cli-secret-apikey');
    } finally {
      process.exitCode = prevExitCode;
      logSpy.mockRestore();
    }
  });
});
