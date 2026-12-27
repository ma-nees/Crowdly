import { describe, expect, it } from 'vitest';
import { LoadTestConfigSchema, parseDurationMs } from '../../src/config/schema.js';
import {
  isLocalhostTarget,
  redactHeaders,
  validateTargetSafety,
} from '../../src/safety/validation.js';

describe('parseDurationMs', () => {
  it('parses ms, s, m, h, and numeric values', () => {
    expect(parseDurationMs(500)).toBe(500);
    expect(parseDurationMs('250ms')).toBe(250);
    expect(parseDurationMs('30s')).toBe(30_000);
    expect(parseDurationMs('2m')).toBe(120_000);
    expect(parseDurationMs('1h')).toBe(3_600_000);
  });

  it('throws on invalid duration strings', () => {
    expect(() => parseDurationMs('abc')).toThrow();
    expect(() => parseDurationMs(-10)).toThrow();
  });
});

describe('LoadTestConfigSchema', () => {
  it('validates and applies defaults', () => {
    const parsed = LoadTestConfigSchema.parse({ url: 'http://localhost:3000' });
    expect(parsed.users).toBe(10);
    expect(parsed.rate).toBe(10);
    expect(parsed.concurrency).toBe(10);
    expect(parsed.method).toBe('GET');
  });

  it('rejects rampUpMs greater than durationMs', () => {
    expect(() =>
      LoadTestConfigSchema.parse({
        url: 'http://localhost:3000',
        durationMs: 1_000,
        rampUpMs: 2_000,
      }),
    ).toThrow();
  });
});

describe('Safety validation and redaction', () => {
  it('identifies localhost targets and requires authorization for 0.0.0.0', () => {
    expect(isLocalhostTarget('http://localhost:3000')).toBe(true);
    expect(isLocalhostTarget('http://127.0.0.1:8080')).toBe(true);
    expect(isLocalhostTarget('http://0.0.0.0:3000')).toBe(false);
    expect(isLocalhostTarget('https://api.example.com')).toBe(false);
  });

  it('requires authorization for non-localhost targets', () => {
    expect(() => validateTargetSafety('http://localhost:3000', false)).not.toThrow();
    expect(() => validateTargetSafety('https://api.example.com', false)).toThrow();
    expect(() => validateTargetSafety('https://api.example.com', true)).not.toThrow();
  });

  it('redacts credentials in malformed URL validation errors', () => {
    const malformed = 'not a url https://admin:s3cr3t@api.example.com?token=tok1&api_key=key2';
    let thrownMessage = '';
    try {
      validateTargetSafety(malformed, false);
    } catch (err) {
      thrownMessage = err instanceof Error ? err.message : String(err);
    }
    expect(thrownMessage).toContain('Invalid target URL');
    expect(thrownMessage).not.toContain('s3cr3t');
    expect(thrownMessage).not.toContain('tok1');
    expect(thrownMessage).not.toContain('key2');
  });

  it('redacts sensitive headers', () => {
    const redacted = redactHeaders({
      Authorization: 'Bearer secret-token',
      'X-API-Key': 'my-key',
      'Content-Type': 'application/json',
    });
    expect(redacted.Authorization).toBe('[REDACTED]');
    expect(redacted['X-API-Key']).toBe('[REDACTED]');
    expect(redacted['Content-Type']).toBe('application/json');
  });

  it('validates mode, rampDownMs, stages, and safety limits in LoadTestConfigSchema', () => {
    expect(() =>
      LoadTestConfigSchema.parse({
        url: 'http://localhost:3000',
        durationMs: 1_000,
        rampUpMs: 600,
        rampDownMs: 600,
      }),
    ).toThrow(/Ramp-up \+ ramp-down/);

    expect(() =>
      LoadTestConfigSchema.parse({
        url: 'http://localhost:3000',
        mode: 'custom',
      }),
    ).toThrow(/Custom mode requires at least one traffic stage/);

    expect(() =>
      LoadTestConfigSchema.parse({
        url: 'http://localhost:3000',
        mode: 'custom',
        stages: [{ durationMs: 500, targetRps: 99_999 }],
      }),
    ).toThrow();

    const validCustom = LoadTestConfigSchema.parse({
      url: 'http://localhost:3000',
      mode: 'custom',
      stages: [
        { durationMs: 500, targetRps: 10, targetUsers: 2 },
        { durationMs: 500, targetRps: 20, targetUsers: 4 },
      ],
    });
    expect(validCustom.mode).toBe('custom');
    expect(validCustom.stages).toHaveLength(2);
  });
});
