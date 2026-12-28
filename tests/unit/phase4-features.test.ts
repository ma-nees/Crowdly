import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isInteractiveTty, runInteractiveWizard } from '../../src/cli/wizard.js';
import { exportConfigFile } from '../../src/config/exporter.js';
import { DEFAULT_CONFIG_FILE } from '../../src/config/file-schema.js';
import { loadConfigFile } from '../../src/config/loader.js';
import {
  deleteProfile,
  listProfiles,
  loadProfile,
  saveProfile,
  validateProfileName,
} from '../../src/config/profiles.js';
import { buildCommandFromConfig, copyToClipboard } from '../../src/history/clipboard.js';
import { createZipArchive, exportReportBundle } from '../../src/reports/bundle.js';
import { REPORT_STYLES } from '../../src/reports/html/styles.js';
import {
  isPrivateOrMetadataIp,
  resolveAndValidateTargetSafety,
  revalidateRedirectLocation,
  validateTargetSafety,
} from '../../src/safety/validation.js';

describe('Phase 4 unit tests: wizard, profiles, clipboard, export, SSRF, and ZIP bundle', () => {
  let tempDir: string;

  beforeAll(async () => {
    tempDir = await mkdtemp(path.join(tmpdir(), 'crowdly-p4-unit-'));
  });

  afterAll(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('detects TTY/CI safely and builds custom/production configs in the interactive wizard', async () => {
    expect(isInteractiveTty({ isTTY: false }, { isTTY: true }, {})).toBe(false);
    expect(isInteractiveTty({ isTTY: true }, { isTTY: true }, { CI: 'true' })).toBe(false);
    expect(isInteractiveTty({ isTTY: true }, { isTTY: true }, {})).toBe(true);

    const answers = [
      'https://api.example.com/v1/items', // URL
      'POST', // method
      'custom', // mode
      '20', // users
      '40', // rps
      '10', // concurrency
      '20s', // duration
      '0s', // rampUp
      '0s', // rampDown
      '1', // custom stages count
      '20s', // stage 1 duration
      '40', // stage 1 rps
      '20', // stage 1 users
      'y', // multi endpoints
      '1', // extra endpoint count
      'https://api.example.com/v1/health', // ep 1 url
      'GET', // ep 1 method
      '2', // ep 1 weight
      'production', // env
      'y', // authorized
      'y', // confirm production
      'y', // proceed
    ];
    let idx = 0;
    const wiz = await runInteractiveWizard({
      askFn: async () => answers[idx++] ?? '',
    });

    expect(wiz.confirmed).toBe(true);
    expect(wiz.config.load.mode).toBe('custom');
    expect(wiz.config.load.stages).toHaveLength(1);
    expect(wiz.config.endpoints).toHaveLength(2);
    expect(wiz.config.target.environment).toBe('production');
    expect(wiz.config.target.confirmProduction).toBe(true);
    expect(wiz.config.target.authorized).toBe(true);
  });

  it('supports named profile CRUD, path-traversal prevention, and secret redaction', async () => {
    const profilesDir = path.join(tempDir, 'profiles');
    expect(() => validateProfileName('../escape')).toThrow(/Invalid profile name/);

    const cfgWithSecret = {
      ...DEFAULT_CONFIG_FILE,
      target: {
        ...DEFAULT_CONFIG_FILE.target,
        url: 'http://localhost:3000/items?token=super-secret',
        headers: { Authorization: 'Bearer top-secret', Accept: 'application/json' },
        body: { password: 'secret' },
      },
    };

    const saved = await saveProfile('smoke-api', cfgWithSecret, { profilesDir });
    expect(saved.config.target.headers.Authorization).toBe('[REDACTED]');
    expect(saved.config.target.url).not.toContain('super-secret');
    expect(saved.config.target.body).toBe('[REDACTED]');

    await expect(saveProfile('smoke-api', cfgWithSecret, { profilesDir })).rejects.toThrow(
      /already exists/,
    );

    const list = await listProfiles(profilesDir);
    expect(list.map((p) => p.name)).toEqual(['smoke-api']);

    const loaded = await loadProfile('smoke-api', profilesDir);
    expect(loaded.config.name).toBe(DEFAULT_CONFIG_FILE.name);

    await deleteProfile('smoke-api', profilesDir);
    expect(await listProfiles(profilesDir)).toEqual([]);
  });

  it('handles clipboard copy and unavailable fallback plus secret-free command generation', () => {
    const okWin = copyToClipboard('crowdly test http://localhost:3000', 'win32', (cmd) => {
      return cmd === 'clip';
    });
    expect(okWin).toEqual({ copied: true, tool: 'clip' });

    const unavailableLinux = copyToClipboard('crowdly test', 'linux', () => false);
    expect(unavailableLinux.copied).toBe(false);
    expect(unavailableLinux.reason).toContain('No clipboard utility found');

    const cmd = buildCommandFromConfig(
      {
        ...DEFAULT_CONFIG_FILE,
        target: {
          ...DEFAULT_CONFIG_FILE.target,
          url: 'https://api.example.com/items?token=raw-secret',
          headers: { Authorization: 'Bearer raw-tok', 'X-API-Key': 'raw-key' },
          authorized: true,
        },
      },
      'posix',
    );
    expect(cmd).not.toContain('raw-secret');
    expect(cmd).not.toContain('raw-tok');
    expect(cmd).not.toContain('raw-key');
    expect(cmd).toContain('$CROWDLY_BEARER_TOKEN');
    expect(cmd).toContain('$CROWDLY_API_KEY');
  });

  it('exports validated, secret-free configs and preserves round-trip importability', async () => {
    const exportPath = path.join(tempDir, 'exported.json');
    await exportConfigFile(
      {
        ...DEFAULT_CONFIG_FILE,
        target: {
          ...DEFAULT_CONFIG_FILE.target,
          headers: { Authorization: 'Bearer secret-val' },
        },
      },
      exportPath,
    );

    await expect(exportConfigFile(DEFAULT_CONFIG_FILE, exportPath)).rejects.toThrow(
      /already exists/,
    );
    const reloaded = await loadConfigFile(exportPath);
    expect(reloaded.config.target.headers.Authorization).toBe('[REDACTED]');
  });

  it('enforces production confirmation, private-IP blocking, DNS rebinding, and redirect SSRF rules', async () => {
    expect(isPrivateOrMetadataIp('169.254.169.254')).toEqual({
      restricted: true,
      isMetadata: true,
    });
    expect(isPrivateOrMetadataIp('::ffff:169.254.169.254')).toEqual({
      restricted: true,
      isMetadata: true,
    });
    expect(isPrivateOrMetadataIp('10.0.0.5')).toEqual({ restricted: true, isMetadata: false });

    expect(() =>
      validateTargetSafety('http://169.254.169.254/latest/meta-data', {
        authorized: true,
        allowPrivate: true,
      }),
    ).toThrow(/cloud metadata/i);

    expect(() =>
      validateTargetSafety('https://api.example.com', {
        authorized: true,
        environment: 'production',
        confirmProduction: false,
      }),
    ).toThrow(/--confirm-production/);

    // DNS rebinding / private IP resolution blocked by default
    await expect(
      resolveAndValidateTargetSafety(
        'https://internal.example.com/health',
        { authorized: true },
        async () => [{ address: '10.1.2.3', family: 4 }],
      ),
    ).rejects.toThrow(/--allow-private/);

    // Permitted when allowPrivate: true
    await expect(
      resolveAndValidateTargetSafety(
        'https://internal.example.com/health',
        { authorized: true, allowPrivate: true },
        async () => [{ address: '10.1.2.3', family: 4 }],
      ),
    ).resolves.toBeUndefined();

    // Redirect to metadata IP blocked
    await expect(
      revalidateRedirectLocation('http://169.254.169.254/latest', 'https://api.example.com', {
        authorized: true,
        allowPrivate: true,
      }),
    ).rejects.toThrow(/cloud metadata/i);
  });

  it('creates valid ZIP report bundles and includes print stylesheet rules', async () => {
    expect(REPORT_STYLES).toContain('@media print');
    expect(REPORT_STYLES).toContain('break-inside: avoid');

    const reportDir = path.join(tempDir, 'bundle-src');
    const { mkdir, writeFile } = await import('node:fs/promises');
    await mkdir(reportDir, { recursive: true });
    await writeFile(path.join(reportDir, 'index.html'), '<html>ok</html>', 'utf8');
    await writeFile(path.join(reportDir, 'report.json'), '{}', 'utf8');
    await writeFile(path.join(reportDir, 'failures.json'), '{}', 'utf8');
    await writeFile(path.join(reportDir, 'timeline.json'), '{}', 'utf8');

    const zipPath = await exportReportBundle(reportDir);
    expect(existsSync(zipPath)).toBe(true);
    const zipBytes = await readFile(zipPath);
    // PKZIP local file header signature (PK\x03\x04) and EOCD signature (PK\x05\x06)
    expect(zipBytes.readUInt32LE(0)).toBe(0x04034b50);
    expect(zipBytes.includes(Buffer.from([0x50, 0x4b, 0x05, 0x06]))).toBe(true);
    expect(zipBytes.includes(Buffer.from('index.html', 'utf8'))).toBe(true);

    const directZip = createZipArchive([{ name: 'a.txt', content: Buffer.from('hello', 'utf8') }]);
    expect(directZip.readUInt32LE(0)).toBe(0x04034b50);
  });
});
