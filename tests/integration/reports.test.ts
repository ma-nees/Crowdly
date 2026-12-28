import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createProgram } from '../../src/cli/program.js';
import { LoadTestEngine } from '../../src/engine/engine.js';
import { generateReport } from '../../src/reports/report-generator.js';

describe('HTML Report Generator integration', () => {
  let server: http.Server;
  let baseUrl: string;
  let tempRoot: string;

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url === '/fail') {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'fail' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    tempRoot = await mkdtemp(path.join(tmpdir(), 'crowdly-report-test-'));
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('generates all 4 report files matching engine results', async () => {
    const outDir = path.join(tempRoot, 'run-1');
    const engine = new LoadTestEngine({
      url: baseUrl,
      users: 2,
      rate: 20,
      concurrency: 2,
      durationMs: 1_000,
      maxRequests: 4,
    });

    const result = await engine.run();
    const paths = await generateReport(result, { outputDir: outDir });

    expect(existsSync(paths.indexHtmlPath)).toBe(true);
    expect(existsSync(paths.reportJsonPath)).toBe(true);
    expect(existsSync(paths.failuresJsonPath)).toBe(true);
    expect(existsSync(paths.timelineJsonPath)).toBe(true);

    const reportJson = JSON.parse(await readFile(paths.reportJsonPath, 'utf8'));
    expect(reportJson.schemaVersion).toBe('1.0');
    expect(reportJson.summary.totalRequests).toBe(result.metrics.totalRequests);
    expect(reportJson.summary.successfulRequests).toBe(result.metrics.successfulRequests);

    const timelineJson = JSON.parse(await readFile(paths.timelineJsonPath, 'utf8'));
    expect(timelineJson.timeline.length).toBeGreaterThanOrEqual(2);
    expect(timelineJson.timeline[0].event).toBe('Load test started');
  });

  it('captures actual HTTP failures from engine into failures.json', async () => {
    const outDir = path.join(tempRoot, 'failures-run');
    const engine = new LoadTestEngine({
      url: `${baseUrl}/fail`,
      users: 2,
      rate: 20,
      concurrency: 2,
      durationMs: 1_000,
      maxRequests: 3,
    });

    const result = await engine.run();
    const paths = await generateReport(result, { outputDir: outDir });

    const failuresJson = JSON.parse(await readFile(paths.failuresJsonPath, 'utf8'));
    expect(failuresJson.failures).toHaveLength(3);
    expect(failuresJson.failures[0].statusCode).toBe(500);
    expect(failuresJson.failures[0].errorCategory).toBe('http_5xx');
  });

  it('does not silently overwrite existing non-empty report directories', async () => {
    const outDir = path.join(tempRoot, 'existing');
    const engine = new LoadTestEngine({
      url: baseUrl,
      users: 1,
      rate: 10,
      concurrency: 1,
      durationMs: 500,
      maxRequests: 1,
    });
    const result = await engine.run();
    await generateReport(result, { outputDir: outDir });

    await expect(generateReport(result, { outputDir: outDir })).rejects.toThrow(
      /already exists and is not empty/,
    );
  });

  it('fails safely when output path is an existing file', async () => {
    const filePath = path.join(tempRoot, 'not-a-dir.txt');
    await writeFile(filePath, 'hello', 'utf8');

    const result = await new LoadTestEngine({
      url: baseUrl,
      users: 1,
      rate: 10,
      concurrency: 1,
      durationMs: 500,
      maxRequests: 1,
    }).run();

    await expect(generateReport(result, { outputDir: filePath })).rejects.toThrow(
      /not a directory/,
    );
  });

  it('generates report via CLI --report with --no-progress and on SIGINT cancellation', async () => {
    const outDir = path.join(tempRoot, 'cli-cancel');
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
        '--report',
        outDir,
      ]);

      setTimeout(() => {
        process.emit('SIGINT', 'SIGINT');
      }, 150);

      await runPromise;

      expect(existsSync(path.join(outDir, 'index.html'))).toBe(true);
      expect(logs.join('\n')).toContain('Report generated:');
    } finally {
      logSpy.mockRestore();
    }
  });

  it('sets exitCode=1 when CLI --report fails due to invalid output path', async () => {
    const filePath = path.join(tempRoot, 'cli-bad-path.txt');
    await writeFile(filePath, 'not-a-dir', 'utf8');
    const prevExitCode = process.exitCode;
    const errors: string[] = [];
    const errSpy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(' '));
    });
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});

    try {
      const program = createProgram();
      await program.parseAsync([
        'node',
        'crowdly',
        'test',
        baseUrl,
        '--users',
        '1',
        '--rate',
        '10',
        '--duration',
        '1s',
        '--max-requests',
        '1',
        '--no-progress',
        '--report',
        filePath,
      ]);

      expect(process.exitCode).toBe(1);
      expect(errors.join('\n')).toContain('Failed to generate report:');
    } finally {
      process.exitCode = prevExitCode;
      errSpy.mockRestore();
      logSpy.mockRestore();
    }
  });

  it('preserves previous valid report when overwrite fails during write or rename', async () => {
    const outDir = path.join(tempRoot, 'transactional-overwrite');
    const engine = new LoadTestEngine({
      url: baseUrl,
      users: 1,
      rate: 10,
      concurrency: 1,
      durationMs: 500,
      maxRequests: 1,
    });
    const result = await engine.run();
    await generateReport(result, { outputDir: outDir });
    const originalHtml = await readFile(path.join(outDir, 'index.html'), 'utf8');

    // Simulate write failure during overwrite
    await expect(
      generateReport(result, {
        outputDir: outDir,
        overwrite: true,
        fsHooks: {
          writeFile: async () => {
            throw new Error('Disk full');
          },
        },
      }),
    ).rejects.toThrow('Disk full');

    expect(await readFile(path.join(outDir, 'index.html'), 'utf8')).toBe(originalHtml);

    // Simulate rename failure when replacing targetDir (after backup rename succeeds)
    let renameCalls = 0;
    await expect(
      generateReport(result, {
        outputDir: outDir,
        overwrite: true,
        fsHooks: {
          rename: async (src, dest) => {
            renameCalls += 1;
            if (renameCalls === 2) {
              throw new Error('Rename failed');
            }
            const { rename } = await import('node:fs/promises');
            return rename(src, dest);
          },
        },
      }),
    ).rejects.toThrow('Rename failed');

    expect(await readFile(path.join(outDir, 'index.html'), 'utf8')).toBe(originalHtml);
  });

  it('waits for all pending writes to settle before cleaning up temp directory', async () => {
    const { readdir } = await import('node:fs/promises');
    const outDir = path.join(tempRoot, 'pending-writes-deterministic');
    const result = await new LoadTestEngine({
      url: baseUrl,
      users: 1,
      rate: 10,
      concurrency: 1,
      durationMs: 500,
      maxRequests: 1,
    }).run();

    let resolvePending!: () => void;
    const pendingWrite = new Promise<void>((resolve) => {
      resolvePending = resolve;
    });
    let resolveWriteStarted!: () => void;
    const writeStarted = new Promise<void>((resolve) => {
      resolveWriteStarted = resolve;
    });
    let writeCount = 0;
    let settled = false;

    const genPromise = generateReport(result, {
      outputDir: outDir,
      fsHooks: {
        writeFile: async () => {
          writeCount += 1;
          if (writeCount === 1) {
            throw new Error('First write failed');
          }
          if (writeCount === 2) {
            resolveWriteStarted();
            await pendingWrite;
          }
        },
      },
    });
    genPromise.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );

    try {
      await writeStarted;

      expect(settled).toBe(false);
      const entriesWhilePending = await readdir(tempRoot);
      expect(
        entriesWhilePending.some((e) => e.startsWith('pending-writes-deterministic.tmp-')),
      ).toBe(true);

      resolvePending();
      await expect(genPromise).rejects.toThrow('First write failed');
      expect(writeCount).toBe(4);

      const entriesAfterSettle = await readdir(tempRoot);
      expect(
        entriesAfterSettle.some((e) => e.startsWith('pending-writes-deterministic.tmp-')),
      ).toBe(false);
    } finally {
      resolvePending?.();
    }
  });

  it('cleans up temp directory if report data building throws', async () => {
    const { readdir } = await import('node:fs/promises');
    const reportBuilder = await import('../../src/reports/report-builder.js');
    const spy = vi.spyOn(reportBuilder, 'buildReportData').mockImplementationOnce(() => {
      throw new Error('Builder failure');
    });

    const outDir = path.join(tempRoot, 'builder-throws');
    const result = await new LoadTestEngine({
      url: baseUrl,
      users: 1,
      rate: 10,
      concurrency: 1,
      durationMs: 500,
      maxRequests: 1,
    }).run();

    try {
      await expect(generateReport(result, { outputDir: outDir })).rejects.toThrow(
        'Builder failure',
      );
      const entries = await readdir(tempRoot);
      expect(entries.some((e) => e.startsWith('builder-throws.tmp-'))).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  it('preserves backup and includes both errors and backup path when restore fails', async () => {
    const outDir = path.join(tempRoot, 'restore-fails');
    const result = await new LoadTestEngine({
      url: baseUrl,
      users: 1,
      rate: 10,
      concurrency: 1,
      durationMs: 500,
      maxRequests: 1,
    }).run();

    await generateReport(result, { outputDir: outDir });
    const originalHtml = await readFile(path.join(outDir, 'index.html'), 'utf8');

    let renameCalls = 0;
    let capturedBackupPath = '';

    await expect(
      generateReport(result, {
        outputDir: outDir,
        overwrite: true,
        fsHooks: {
          rename: async (src, dest) => {
            renameCalls += 1;
            if (renameCalls === 1) {
              capturedBackupPath = String(dest);
              const { rename } = await import('node:fs/promises');
              return rename(src, dest);
            }
            if (renameCalls === 2) {
              throw new Error('Simulated replace failure');
            }
            throw new Error('Simulated restore failure');
          },
        },
      }),
    ).rejects.toThrow(/Simulated replace failure.*Simulated restore failure/);

    expect(existsSync(capturedBackupPath)).toBe(true);
    expect(await readFile(path.join(capturedBackupPath, 'index.html'), 'utf8')).toBe(originalHtml);
  });

  it('succeeds on overwrite: true and replaces all 4 files', async () => {
    const outDir = path.join(tempRoot, 'overwrite-ok');
    const result = await new LoadTestEngine({
      url: baseUrl,
      users: 1,
      rate: 10,
      concurrency: 1,
      durationMs: 500,
      maxRequests: 1,
    }).run();

    await generateReport(result, { outputDir: outDir });
    const paths = await generateReport(result, { outputDir: outDir, overwrite: true });

    expect(existsSync(paths.indexHtmlPath)).toBe(true);
    expect(existsSync(paths.reportJsonPath)).toBe(true);
    expect(existsSync(paths.failuresJsonPath)).toBe(true);
    expect(existsSync(paths.timelineJsonPath)).toBe(true);

    const timelineJson = JSON.parse(await readFile(paths.timelineJsonPath, 'utf8'));
    expect(timelineJson.timelineKind).toBe('time_series');
    expect(Array.isArray(timelineJson.buckets)).toBe(true);
    expect(timelineJson.buckets.length).toBeGreaterThanOrEqual(1);
  });
});
