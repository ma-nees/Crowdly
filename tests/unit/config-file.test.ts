import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG_FILE } from '../../src/config/file-schema.js';
import { loadConfigFile, redactConfigFile } from '../../src/config/loader.js';

describe('Config file loader & validation', () => {
  let tempDir: string;

  beforeAll(async () => {
    tempDir = await mkdtemp(path.join(tmpdir(), 'crowdly-cfg-unit-'));
  });

  afterAll(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('loads valid config and resolves relative report.output from config directory', async () => {
    const cfgPath = path.join(tempDir, 'crowdly.config.json');
    await writeFile(cfgPath, JSON.stringify(DEFAULT_CONFIG_FILE, null, 2), 'utf8');

    const loaded = await loadConfigFile(cfgPath);
    expect(loaded.config.version).toBe(1);
    expect(loaded.config.report.output).toBe(path.resolve(tempDir, './crowdly-reports'));
  });

  it('rejects unsupported configuration versions and unknown fields', async () => {
    const badVersionPath = path.join(tempDir, 'bad-version.json');
    await writeFile(
      badVersionPath,
      JSON.stringify({ ...DEFAULT_CONFIG_FILE, version: 99 }),
      'utf8',
    );
    await expect(loadConfigFile(badVersionPath)).rejects.toThrow(
      /Unsupported configuration version/,
    );

    const unknownFieldPath = path.join(tempDir, 'unknown-field.json');
    await writeFile(
      unknownFieldPath,
      JSON.stringify({ ...DEFAULT_CONFIG_FILE, extraField: true }),
      'utf8',
    );
    await expect(loadConfigFile(unknownFieldPath)).rejects.toThrow(
      /Configuration validation failed/,
    );
  });

  it('redacts sensitive headers, URL credentials, and body in redactConfigFile', () => {
    const redacted = redactConfigFile({
      ...DEFAULT_CONFIG_FILE,
      target: {
        url: 'https://user:pass@api.example.com?token=secret',
        method: 'POST',
        headers: {
          Authorization: 'Bearer secret-token',
          'X-API-Key': 'key-123',
          'Content-Type': 'application/json',
        },
        body: { password: '123' },
        authorized: true,
      },
    });

    expect(redacted.target.url).not.toContain('pass');
    expect(redacted.target.url).not.toContain('secret');
    expect(redacted.target.headers.Authorization).toBe('[REDACTED]');
    expect(redacted.target.headers['X-API-Key']).toBe('[REDACTED]');
    expect(redacted.target.headers['Content-Type']).toBe('application/json');
    expect(redacted.target.body).toBe('[REDACTED]');
  });

  it('enforces engine safety limits on duration, rampUp, and timeout', async () => {
    const cases: Array<{ name: string; patch: Record<string, unknown> }> = [
      {
        name: 'duration-below-min',
        patch: { load: { ...DEFAULT_CONFIG_FILE.load, duration: '50ms' } },
      },
      {
        name: 'duration-above-max',
        patch: { load: { ...DEFAULT_CONFIG_FILE.load, duration: '2h' } },
      },
      {
        name: 'timeout-below-min',
        patch: { limits: { ...DEFAULT_CONFIG_FILE.limits, timeout: '50ms' } },
      },
      {
        name: 'timeout-above-max',
        patch: { limits: { ...DEFAULT_CONFIG_FILE.limits, timeout: '5m' } },
      },
      {
        name: 'rampup-exceeds-duration',
        patch: { load: { ...DEFAULT_CONFIG_FILE.load, duration: '5s', rampUp: '10s' } },
      },
      { name: 'rampup-above-max', patch: { load: { ...DEFAULT_CONFIG_FILE.load, rampUp: '2h' } } },
      {
        name: 'invalid-duration',
        patch: { load: { ...DEFAULT_CONFIG_FILE.load, duration: 'abc' } },
      },
    ];

    for (const c of cases) {
      const p = path.join(tempDir, `${c.name}.json`);
      await writeFile(p, JSON.stringify({ ...DEFAULT_CONFIG_FILE, ...c.patch }), 'utf8');
      await expect(loadConfigFile(p)).rejects.toThrow();
    }

    // Valid boundary values
    const validPath = path.join(tempDir, 'valid-boundary.json');
    await writeFile(
      validPath,
      JSON.stringify({
        ...DEFAULT_CONFIG_FILE,
        load: { ...DEFAULT_CONFIG_FILE.load, duration: '100ms', rampUp: '100ms' },
        limits: { ...DEFAULT_CONFIG_FILE.limits, timeout: '100ms' },
      }),
      'utf8',
    );
    await expect(loadConfigFile(validPath)).resolves.toBeDefined();
  });
});
