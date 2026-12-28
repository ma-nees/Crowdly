import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createProgram } from '../../src/cli/program.js';

describe('Phase 4 CLI integration: profiles, export, and report-zip', () => {
  let server: http.Server;
  let baseUrl: string;
  let tempDir: string;
  let prevProfilesEnv: string | undefined;
  let prevHistoryEnv: string | undefined;

  beforeAll(async () => {
    server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    tempDir = await mkdtemp(path.join(tmpdir(), 'crowdly-p4-cli-'));
    prevProfilesEnv = process.env.CROWDLY_PROFILES_DIR;
    prevHistoryEnv = process.env.CROWDLY_HISTORY_PATH;
    process.env.CROWDLY_PROFILES_DIR = path.join(tempDir, 'profiles');
    process.env.CROWDLY_HISTORY_PATH = path.join(tempDir, 'history.json');
  });

  afterAll(async () => {
    if (prevProfilesEnv === undefined) delete process.env.CROWDLY_PROFILES_DIR;
    else process.env.CROWDLY_PROFILES_DIR = prevProfilesEnv;
    if (prevHistoryEnv === undefined) delete process.env.CROWDLY_HISTORY_PATH;
    else process.env.CROWDLY_HISTORY_PATH = prevHistoryEnv;

    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await rm(tempDir, { recursive: true, force: true });
  });

  it('saves, lists, shows, exports, runs via --profile, generates --report-zip, and deletes profile', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const reportDir = path.join(tempDir, 'prof-report');
    const exportPath = path.join(tempDir, 'exported-profile.json');

    try {
      await createProgram().parseAsync([
        'node',
        'crowdly',
        'profile',
        'save',
        'local-smoke',
        '--url',
        baseUrl,
      ]);
      await createProgram().parseAsync(['node', 'crowdly', 'profile', 'list']);
      await createProgram().parseAsync(['node', 'crowdly', 'profile', 'show', 'local-smoke']);
      await createProgram().parseAsync([
        'node',
        'crowdly',
        'config',
        'export',
        exportPath,
        '--profile',
        'local-smoke',
      ]);
      expect(existsSync(exportPath)).toBe(true);
      const exportedJson = JSON.parse(await readFile(exportPath, 'utf8'));
      expect(exportedJson.target.url).toBe(`${baseUrl}/`);

      await createProgram().parseAsync([
        'node',
        'crowdly',
        'test',
        '--profile',
        'local-smoke',
        '--max-requests',
        '2',
        '--duration',
        '1s',
        '--ramp-up',
        '0s',
        '--no-progress',
        '--report',
        reportDir,
        '--report-zip',
      ]);

      expect(existsSync(path.join(reportDir, 'crowdly-report.zip'))).toBe(true);

      await createProgram().parseAsync(['node', 'crowdly', 'profile', 'delete', 'local-smoke']);
    } finally {
      logSpy.mockRestore();
    }
  });
});
