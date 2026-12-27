import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { formatReplayCommand, quoteShellArg } from '../../src/history/replay.js';
import { appendHistoryEntry, readHistory } from '../../src/history/storage.js';
import { MAX_HISTORY_ENTRIES, type HistoryEntry } from '../../src/history/types.js';

function makeEntry(id: string, overrides?: Partial<HistoryEntry>): HistoryEntry {
  return {
    id,
    timestamp: '2026-12-27T00:00:00.000Z',
    targetUrl: 'http://localhost:3000/api',
    method: 'GET',
    users: 10,
    rate: 10,
    concurrency: 10,
    durationMs: 5_000,
    rampUpMs: 0,
    maxRequests: 100,
    timeoutMs: 10_000,
    authorized: false,
    totalRequests: 50,
    successfulRequests: 50,
    failedRequests: 0,
    elapsedMs: 5_000,
    terminationReason: 'duration_reached',
    hadSensitiveHeaders: false,
    ...overrides,
  };
}

describe('History storage & replay', () => {
  let tempDir: string;

  beforeAll(async () => {
    tempDir = await mkdtemp(path.join(tmpdir(), 'crowdly-hist-unit-'));
  });

  afterAll(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('throws on corrupted, unsupported, or invalid history files and refuses to overwrite', async () => {
    const missingPath = path.join(tempDir, 'missing.json');
    expect((await readHistory(missingPath)).entries).toEqual([]);

    const corruptPath = path.join(tempDir, 'corrupt.json');
    await writeFile(corruptPath, '{not-valid-json', 'utf8');
    await expect(readHistory(corruptPath)).rejects.toThrow(/corrupted JSON/);
    await expect(appendHistoryEntry(makeEntry('new-1'), corruptPath)).rejects.toThrow(
      /corrupted JSON/,
    );
    const { readFile } = await import('node:fs/promises');
    expect(await readFile(corruptPath, 'utf8')).toBe('{not-valid-json');

    const badVersionPath = path.join(tempDir, 'bad-version.json');
    await writeFile(badVersionPath, JSON.stringify({ version: 99, entries: [] }), 'utf8');
    await expect(readHistory(badVersionPath)).rejects.toThrow(/unsupported version/);

    const badEntryPath = path.join(tempDir, 'bad-entry.json');
    await writeFile(badEntryPath, JSON.stringify({ version: 1, entries: [{ id: 123 }] }), 'utf8');
    await expect(readHistory(badEntryPath)).rejects.toThrow(/invalid structure/);
  });

  it('bounds history size to MAX_HISTORY_ENTRIES', async () => {
    const histPath = path.join(tempDir, 'bounded.json');
    for (let i = 0; i < MAX_HISTORY_ENTRIES + 5; i += 1) {
      await appendHistoryEntry(makeEntry(`id-${i}`), histPath);
    }
    const loaded = await readHistory(histPath);
    expect(loaded.entries).toHaveLength(MAX_HISTORY_ENTRIES);
    expect(loaded.entries[0]?.id).toBe(`id-${MAX_HISTORY_ENTRIES + 4}`);
  });

  it('reconstructs safe replay command without --authorized and preserves quoted report path', () => {
    const cmd = formatReplayCommand(
      makeEntry('abc12345', {
        authorized: true,
        hadSensitiveHeaders: true,
        reportPath: '/tmp/my reports/run 1/index.html',
      }),
    );
    expect(cmd).toContain('crowdly test http://localhost:3000/api');
    expect(cmd).not.toContain('--authorized');
    expect(cmd).not.toContain('Authorization');
    expect(cmd).not.toContain('--header');
    expect(cmd).not.toContain('--body');
    expect(cmd).toContain('--report');
    expect(cmd).toContain('my reports');
  });

  it('quotes shell-sensitive characters and supports custom reportDirOverride', () => {
    const cmd = formatReplayCommand(
      makeEntry('xyz99999', {
        targetUrl: 'http://localhost:3000/api?a=1&b=$HOME',
      }),
      'C:\\my reports\\run & 1',
    );
    expect(cmd).toContain("'http://localhost:3000/api?a=1&b=$HOME'");
    expect(cmd).toContain("'C:\\my reports\\run & 1'");
  });

  it('quotes difficult arguments for posix, powershell, and cmd shells', () => {
    const tricky = 'C:\\my reports\\it\'s 100% $PATH & "test"!';
    expect(quoteShellArg(tricky, 'posix')).toBe(`'C:\\my reports\\it'\\''s 100% $PATH & "test"!'`);
    expect(quoteShellArg(tricky, 'powershell')).toBe(
      `'C:\\my reports\\it''s 100% $PATH & "test"!'`,
    );
    expect(quoteShellArg(tricky, 'cmd')).toBe(`"C:\\my reports\\it's 100%% $PATH & ""test""!"`);
  });

  it('quotes difficult arguments for posix, powershell, and cmd shells', () => {
    const tricky = 'C:\\my reports\\it\'s 100% $PATH & "test"!';
    expect(quoteShellArg(tricky, 'posix')).toBe(`'C:\\my reports\\it'\\''s 100% $PATH & "test"!'`);
    expect(quoteShellArg(tricky, 'powershell')).toBe(
      `'C:\\my reports\\it''s 100% $PATH & "test"!'`,
    );
    expect(quoteShellArg(tricky, 'cmd')).toBe(`"C:\\my reports\\it's 100%% $PATH & ""test""!"`);
  });
});
