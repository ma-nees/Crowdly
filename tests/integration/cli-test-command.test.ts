import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createProgram } from '../../src/cli/program.js';

describe('CLI test command integration', () => {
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

  it('runs with --no-progress, prints final summary, and cleans up SIGINT listeners', async () => {
    const initialSigintCount = process.listenerCount('SIGINT');
    const logs: string[] = [];
    const logSpy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });

    try {
      const program = createProgram();
      await program.parseAsync([
        'node',
        'crowdly',
        'test',
        baseUrl,
        '--users',
        '2',
        '--rate',
        '20',
        '--duration',
        '1s',
        '--max-requests',
        '3',
        '--no-progress',
      ]);

      const output = logs.join('\n');
      expect(output).toContain('Starting Crowdly load test');
      expect(output).toContain('--- Crowdly Load Test Summary ---');
      expect(output).toContain('Termination:        max_requests_reached');
      expect(process.listenerCount('SIGINT')).toBe(initialSigintCount);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('handles SIGINT cancellation, prints final summary, and cleans up listeners', async () => {
    const initialSigintCount = process.listenerCount('SIGINT');
    const logs: string[] = [];
    const logSpy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });

    try {
      const program = createProgram();
      const runPromise = program.parseAsync([
        'node',
        'crowdly',
        'test',
        baseUrl,
        '--users',
        '2',
        '--rate',
        '10',
        '--duration',
        '5s',
        '--max-requests',
        '1000',
        '--no-progress',
      ]);

      setTimeout(() => {
        process.emit('SIGINT', 'SIGINT');
      }, 150);

      await runPromise;

      const output = logs.join('\n');
      expect(output).toContain('Stopping load test gracefully...');
      expect(output).toContain('--- Crowdly Load Test Summary ---');
      expect(output).toContain('Termination:        cancelled');
      expect(process.listenerCount('SIGINT')).toBe(initialSigintCount);
    } finally {
      logSpy.mockRestore();
    }
  });
});
