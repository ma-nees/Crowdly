import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createProgram } from '../../src/cli/program.js';

describe('CLI init, config, test --config, history, and replay integration', () => {
  let server: http.Server;
  let baseUrl: string;
  let tempDir: string;
  let prevHistoryEnv: string | undefined;

  beforeAll(async () => {
    server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    tempDir = await mkdtemp(path.join(tmpdir(), 'crowdly-cli-cfg-'));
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

  it('supports init, refuses overwrite without --force, and allows --force', async () => {
    const cfgPath = path.join(tempDir, 'crowdly.config.json');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const prevExitCode = process.exitCode;

    try {
      const program = createProgram();
      await program.parseAsync(['node', 'crowdly', 'init', '--output', cfgPath]);
      expect(existsSync(cfgPath)).toBe(true);

      await program.parseAsync(['node', 'crowdly', 'init', '--output', cfgPath]);
      expect(process.exitCode).toBe(1);
      process.exitCode = 0;

      await program.parseAsync(['node', 'crowdly', 'init', '--output', cfgPath, '--force']);
      expect(process.exitCode).toBe(0);
    } finally {
      process.exitCode = prevExitCode;
      errSpy.mockRestore();
      logSpy.mockRestore();
    }
  });

  it('runs test --config with CLI overrides, records history, and supports replay --dry-run', async () => {
    const cfgPath = path.join(tempDir, 'run.config.json');
    const { writeFile } = await import('node:fs/promises');
    await writeFile(
      cfgPath,
      JSON.stringify({
        version: 1,
        name: 'Integration Config',
        target: { url: baseUrl, method: 'GET', headers: {}, body: null, authorized: false },
        load: { users: 2, rps: 20, concurrency: 2, duration: '1s', rampUp: '0s' },
        limits: { maxRequests: 100, timeout: '5s' },
        report: { enabled: false },
      }),
      'utf8',
    );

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
        '--config',
        cfgPath,
        '--max-requests',
        '3',
        '--no-progress',
      ]);

      expect(logs.join('\n')).toContain('Total Requests:     3');

      logs.length = 0;
      await program.parseAsync(['node', 'crowdly', 'history', '--limit', '5']);
      expect(logs.join('\n')).toContain(baseUrl);

      logs.length = 0;
      await program.parseAsync(['node', 'crowdly', 'replay', '--dry-run']);
      expect(logs.join('\n')).toContain(`crowdly test ${baseUrl}`);

      const histContent = JSON.parse(await readFile(process.env.CROWDLY_HISTORY_PATH!, 'utf8'));
      expect(histContent.entries).toHaveLength(1);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('validates --shell option on replay and rejects unsupported values', async () => {
    const logs: string[] = [];
    const errors: string[] = [];
    const logSpy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    const errSpy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(' '));
    });
    const prevExitCode = process.exitCode;

    try {
      for (const shell of ['posix', 'powershell', 'cmd']) {
        logs.length = 0;
        process.exitCode = 0;
        const program = createProgram();
        await program.parseAsync(['node', 'crowdly', 'replay', '--dry-run', '--shell', shell]);
        expect(process.exitCode).toBe(0);
        expect(logs.join('\n')).toContain(`Reconstructed command (${shell}):`);
      }

      errors.length = 0;
      process.exitCode = 0;
      const badProgram = createProgram();
      await badProgram.parseAsync(['node', 'crowdly', 'replay', '--dry-run', '--shell', 'fish']);
      expect(process.exitCode).toBe(1);
      expect(errors.join('\n')).toContain('Unsupported shell');
    } finally {
      process.exitCode = prevExitCode;
      logSpy.mockRestore();
      errSpy.mockRestore();
    }
  });
});
