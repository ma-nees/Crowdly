import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createProgram } from '../../src/cli/program.js';

describe('CLI test --spec integration', () => {
  let server: http.Server;
  let baseUrl: string;
  let tempDir: string;
  let prevHistoryEnv: string | undefined;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ method: req.method, url: req.url }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;

    tempDir = await mkdtemp(path.join(tmpdir(), 'crowdly-openapi-test-'));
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

  it('executes selected OpenAPI operations against a local server and redacts secrets', async () => {
    const specPath = path.resolve('tests/fixtures/openapi-3.0.json');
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
        '--spec',
        specPath,
        '--server',
        baseUrl,
        '--tag',
        'users',
        '--param',
        'X-Tenant-Id=tenant-1',
        'limit=2',
        '--header',
        'Authorization: Bearer super-secret-jwt',
        '--body',
        '{"name":"Ada"}',
        '--max-requests',
        '2',
        '--duration',
        '1s',
        '--rate',
        '20',
        '--users',
        '2',
        '--no-progress',
      ]);

      const output = logs.join('\n');
      expect(output).toContain('OpenAPI Plan: Crowdly Sample API');
      expect(output).toContain('2 discovered, 2 selected, 0 skipped');
      expect(output).toContain(`GET ${baseUrl}/users?limit=2`);
      expect(output).toContain(`POST ${baseUrl}/users`);
      expect(output).toContain('Execution mode: sequential');
      expect(output).toContain('--- Combined OpenAPI Summary (sequential) ---');
      expect(output).not.toContain('super-secret-jwt');
    } finally {
      logSpy.mockRestore();
    }
  });

  it('generates one combined HTML and JSON report for multi-operation OpenAPI runs without leaking secrets', async () => {
    const specPath = path.resolve('tests/fixtures/openapi-3.0.json');
    const reportDir = path.join(tempDir, 'combined-report');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    try {
      const program = createProgram();
      await program.parseAsync([
        'node',
        'crowdly',
        'test',
        '--spec',
        specPath,
        '--server',
        baseUrl,
        '--tag',
        'users',
        '--param',
        'X-Tenant-Id=tenant-1',
        '--header',
        'Authorization: Bearer combined-secret-token',
        '--body',
        '{"name":"Ada"}',
        '--max-requests',
        '2',
        '--duration',
        '1s',
        '--rate',
        '20',
        '--users',
        '2',
        '--no-progress',
        '--report',
        reportDir,
      ]);

      expect(existsSync(path.join(reportDir, 'index.html'))).toBe(true);
      const reportRaw = await readFile(path.join(reportDir, 'report.json'), 'utf8');
      const htmlRaw = await readFile(path.join(reportDir, 'index.html'), 'utf8');
      expect(reportRaw).not.toContain('combined-secret-token');
      expect(htmlRaw).not.toContain('combined-secret-token');
      expect(htmlRaw).toContain('Execution Mode: <strong>Sequential</strong>');
      expect(htmlRaw).toContain('<h2>Operations Breakdown</h2>');
      expect(htmlRaw).toContain('<h2>Skipped Operations</h2>');
      expect(htmlRaw).toContain('listUsers');
      expect(htmlRaw).toContain('createUser');

      const reportJson = JSON.parse(reportRaw);
      expect(reportJson.executionMode).toBe('sequential');
      expect(reportJson.operations).toHaveLength(2);
      expect(reportJson.summary.totalRequests).toBe(4);
    } finally {
      logSpy.mockRestore();
    }
  });

  it('rejects non-localhost server without --authorized and exits 1 when no operations match', async () => {
    const specPath = path.resolve('tests/fixtures/openapi-3.0.json');
    const prevExitCode = process.exitCode;
    const errors: string[] = [];
    const errSpy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(' '));
    });
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    try {
      process.exitCode = 0;
      const prog1 = createProgram();
      await prog1.parseAsync([
        'node',
        'crowdly',
        'test',
        '--spec',
        specPath,
        '--server',
        'https://api.example.com',
        '--param',
        'X-Tenant-Id=tenant-1',
        '--body',
        '{"name":"Ada"}',
        '--no-progress',
      ]);
      expect(process.exitCode).toBe(1);
      expect(errors.join('\n')).toContain('--authorized');

      errors.length = 0;
      process.exitCode = 0;
      const prog2 = createProgram();
      await prog2.parseAsync([
        'node',
        'crowdly',
        'test',
        '--spec',
        specPath,
        '--server',
        baseUrl,
        '--tag',
        'nonexistent-tag',
        '--no-progress',
      ]);
      expect(process.exitCode).toBe(1);
      expect(errors.join('\n')).toContain('No OpenAPI operations matched');
    } finally {
      process.exitCode = prevExitCode;
      errSpy.mockRestore();
      logSpy.mockRestore();
    }
  });

  it('redacts custom non-standard API-key query param from timeline.json, index.html, report.json, logs, and history', async () => {
    const { writeFile } = await import('node:fs/promises');
    const customSpecPath = path.join(tempDir, 'custom-apikey.json');
    await writeFile(
      customSpecPath,
      JSON.stringify({
        openapi: '3.0.3',
        info: { title: 'CustomKeyAPI', version: '1.0' },
        servers: [{ url: baseUrl }],
        components: {
          securitySchemes: {
            customQueryKey: { type: 'apiKey', name: 'InternalAccessKey', in: 'query' },
          },
        },
        paths: {
          '/items': {
            get: {
              security: [{ customQueryKey: [] }],
              parameters: [{ name: 'page', in: 'query', required: false }],
              responses: { '200': { description: 'OK' } },
            },
          },
        },
      }),
      'utf8',
    );

    const reportDir = path.join(tempDir, 'custom-key-report');
    const logs: string[] = [];
    const logSpy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    const prevApiKey = process.env.CROWDLY_API_KEY;
    process.env.CROWDLY_API_KEY = 'super-secret-value';

    try {
      const program = createProgram();
      await program.parseAsync([
        'node',
        'crowdly',
        'test',
        '--spec',
        customSpecPath,
        '--param',
        'page=3',
        '--max-requests',
        '1',
        '--duration',
        '1s',
        '--rate',
        '10',
        '--users',
        '1',
        '--no-progress',
        '--report',
        reportDir,
      ]);

      const output = logs.join('\n');
      expect(output).not.toContain('super-secret-value');
      expect(output).toContain('page=3');

      const [timelineRaw, reportRaw, htmlRaw, historyRaw] = await Promise.all([
        readFile(path.join(reportDir, 'timeline.json'), 'utf8'),
        readFile(path.join(reportDir, 'report.json'), 'utf8'),
        readFile(path.join(reportDir, 'index.html'), 'utf8'),
        readFile(process.env.CROWDLY_HISTORY_PATH!, 'utf8'),
      ]);

      for (const artifact of [timelineRaw, reportRaw, htmlRaw, historyRaw]) {
        expect(artifact).not.toContain('super-secret-value');
      }
      expect(timelineRaw).toContain('page=3');
    } finally {
      if (prevApiKey === undefined) {
        delete process.env.CROWDLY_API_KEY;
      } else {
        process.env.CROWDLY_API_KEY = prevApiKey;
      }
      logSpy.mockRestore();
    }
  });

  it('redacts multiple custom API-key query params across HTTP 500, network errors, dashboard, and failures.json', async () => {
    const { writeFile } = await import('node:fs/promises');
    // Dedicated server returning HTTP 500 so failures.json is populated
    const failServer = http.createServer((_req, res) => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'boom' }));
    });
    await new Promise<void>((resolve) => failServer.listen(0, '127.0.0.1', () => resolve()));
    const failPort = (failServer.address() as AddressInfo).port;
    const failBaseUrl = `http://127.0.0.1:${failPort}`;

    // Closed port for network error (ECONNREFUSED)
    const closedServer = http.createServer();
    await new Promise<void>((resolve) => closedServer.listen(0, '127.0.0.1', () => resolve()));
    const closedPort = (closedServer.address() as AddressInfo).port;
    await new Promise<void>((resolve, reject) =>
      closedServer.close((err) => (err ? reject(err) : resolve())),
    );
    const closedBaseUrl = `http://127.0.0.1:${closedPort}`;

    const multiSpecPath = path.join(tempDir, 'multi-custom-keys.json');
    await writeFile(
      multiSpecPath,
      JSON.stringify({
        openapi: '3.0.3',
        info: { title: 'MultiKeyAPI', version: '1.0' },
        servers: [{ url: failBaseUrl }],
        components: {
          securitySchemes: {
            keyOne: { type: 'apiKey', name: 'InternalAccessKey', in: 'query' },
            keyTwo: { type: 'apiKey', name: 'PartnerSecretToken', in: 'query' },
          },
        },
        paths: {
          '/fail-500': {
            get: {
              security: [{ keyOne: [] }],
              parameters: [{ name: 'page', in: 'query', required: false }],
              responses: { '200': { description: 'OK' } },
            },
          },
          '/fail-net': {
            servers: [{ url: closedBaseUrl }],
            get: {
              security: [{ keyTwo: [] }],
              parameters: [{ name: 'page', in: 'query', required: false }],
              responses: { '200': { description: 'OK' } },
            },
          },
        },
      }),
      'utf8',
    );

    const reportDir = path.join(tempDir, 'multi-key-report');
    const logs: string[] = [];
    const stdoutWrites: string[] = [];
    const logSpy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    const stdoutSpy = vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
      stdoutWrites.push(String(chunk));
      return true;
    });
    const prevApiKey = process.env.CROWDLY_API_KEY;
    process.env.CROWDLY_API_KEY = 'super-secret-value';

    try {
      const program = createProgram();
      await program.parseAsync([
        'node',
        'crowdly',
        'test',
        '--spec',
        multiSpecPath,
        '--param',
        'page=3',
        '--max-requests',
        '1',
        '--duration',
        '1s',
        '--rate',
        '10',
        '--users',
        '1',
        '--report',
        reportDir,
      ]);

      const combinedLogs = logs.join('\n') + '\n' + stdoutWrites.join('');
      expect(combinedLogs).not.toContain('super-secret-value');

      const [timelineRaw, reportRaw, failuresRaw, htmlRaw, historyRaw] = await Promise.all([
        readFile(path.join(reportDir, 'timeline.json'), 'utf8'),
        readFile(path.join(reportDir, 'report.json'), 'utf8'),
        readFile(path.join(reportDir, 'failures.json'), 'utf8'),
        readFile(path.join(reportDir, 'index.html'), 'utf8'),
        readFile(process.env.CROWDLY_HISTORY_PATH!, 'utf8'),
      ]);

      for (const artifact of [timelineRaw, reportRaw, failuresRaw, htmlRaw, historyRaw]) {
        expect(artifact).not.toContain('super-secret-value');
      }

      const failuresJson = JSON.parse(failuresRaw);
      expect(failuresJson.failures.length).toBeGreaterThanOrEqual(2);
      expect(timelineRaw).toContain('page=3');
    } finally {
      if (prevApiKey === undefined) {
        delete process.env.CROWDLY_API_KEY;
      } else {
        process.env.CROWDLY_API_KEY = prevApiKey;
      }
      logSpy.mockRestore();
      stdoutSpy.mockRestore();
      await new Promise<void>((resolve, reject) => {
        failServer.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });
});
