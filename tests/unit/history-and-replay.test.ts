import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  formatReplayCommand,
  quoteShellArg,
  UnsupportedCmdArgumentError,
  UnsupportedPowerShellArgumentError,
} from '../../src/history/replay.js';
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

  it('quotes shell-sensitive characters including POSIX glob chars and supports reportDirOverride', () => {
    const cmd = formatReplayCommand(
      makeEntry('xyz99999', {
        targetUrl: 'http://localhost:3000/api?a=1&b=$HOME',
      }),
      'C:\\my reports\\run & 1',
      'posix',
    );
    expect(cmd).toContain("'http://localhost:3000/api?a=1&b=$HOME'");
    expect(cmd).toContain("'C:\\my reports\\run & 1'");
    expect(quoteShellArg('', 'posix')).toBe("''");
    expect(quoteShellArg('*.txt?[a]~#', 'posix')).toBe("'*.txt?[a]~#'");
  });

  it('quotes arguments for powershell and refuses PowerShell 5.1 and CMD unsafe characters explicitly', () => {
    expect(quoteShellArg("C:\\my dir\\it's $HOME `tick`", 'powershell')).toBe(
      "'C:\\my dir\\it''s $HOME `tick`'",
    );
    expect(() => quoteShellArg('', 'powershell')).toThrow(UnsupportedPowerShellArgumentError);
    expect(() => quoteShellArg('has "quote"', 'powershell')).toThrow(
      UnsupportedPowerShellArgumentError,
    );
    expect(() => quoteShellArg('C:\\reports\\folder with spaces\\', 'powershell')).toThrow(
      UnsupportedPowerShellArgumentError,
    );
    expect(() => quoteShellArg('C:\\reports\\folder with spaces\\\\', 'powershell')).toThrow(
      UnsupportedPowerShellArgumentError,
    );
    expect(() => quoteShellArg("C:\\reports\\it's a test\\", 'powershell')).toThrow(
      UnsupportedPowerShellArgumentError,
    );

    expect(quoteShellArg('', 'cmd')).toBe('""');
    expect(quoteShellArg('C:\\my reports\\', 'cmd')).toBe('"C:\\my reports\\\\"');

    expect(() => quoteShellArg('100%PATH%', 'cmd')).toThrow(UnsupportedCmdArgumentError);
    expect(() => quoteShellArg('bang!var!', 'cmd')).toThrow(UnsupportedCmdArgumentError);
    expect(() => quoteShellArg('has "quote"', 'cmd')).toThrow(UnsupportedCmdArgumentError);
    expect(() => quoteShellArg('line1\nline2', 'cmd')).toThrow(UnsupportedCmdArgumentError);
  });

  it('round-trips arguments accurately through available real shells', () => {
    const echoScript = path.join(tempDir, 'echo-args.cjs');
    const scriptBody = 'console.log(JSON.stringify(process.argv.slice(2)));\n';

    const writeAndRun = async () => {
      await writeFile(echoScript, scriptBody, 'utf8');

      if (process.platform === 'win32') {
        const psArgs = [
          'http://localhost:3000/api?a=1&b=2',
          'C:\\reports\\run\\',
          'C:\\reports\\100% complete',
          'C:\\reports\\special & characters',
          "C:\\my reports\\it's $HOME `tick`",
          '*.json?[0]~#',
        ];
        const psCommand = `${quoteShellArg(process.execPath, 'powershell')} ${quoteShellArg(echoScript, 'powershell')} ${psArgs.map((a) => quoteShellArg(a, 'powershell')).join(' ')}`;
        const psOut = execFileSync(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command', `& ${psCommand}`],
          { encoding: 'utf8' },
        );
        expect(JSON.parse(psOut.trim())).toEqual(psArgs);

        const cmdArgs = [
          'http://localhost:3000/api?a=1&b=2',
          'C:\\my reports\\run & 1\\',
          'simple-arg',
        ];
        const cmdLine = `${quoteShellArg(process.execPath, 'cmd')} ${quoteShellArg(echoScript, 'cmd')} ${cmdArgs.map((a) => quoteShellArg(a, 'cmd')).join(' ')}`;
        const cmdOut = execFileSync('cmd.exe', ['/d', '/s', '/c', `"${cmdLine}"`], {
          encoding: 'utf8',
          windowsVerbatimArguments: true,
        });
        expect(JSON.parse(cmdOut.trim())).toEqual(cmdArgs);
      } else {
        const posixArgs = [
          '',
          'http://localhost:3000/api?a=1&b=$HOME',
          'it\'s a "test" *.txt?[a]~#;()|<>\t\\end',
        ];
        const posixLine = `${quoteShellArg(process.execPath, 'posix')} ${quoteShellArg(echoScript, 'posix')} ${posixArgs.map((a) => quoteShellArg(a, 'posix')).join(' ')}`;
        const posixOut = execFileSync('/bin/sh', ['-c', posixLine], { encoding: 'utf8' });
        expect(JSON.parse(posixOut.trim())).toEqual(posixArgs);
      }
    };

    return writeAndRun();
  }, 30_000);
});
