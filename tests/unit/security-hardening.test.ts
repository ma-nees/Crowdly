import { describe, expect, it } from 'vitest';
import {
  signWorkerPayload,
  verifyWorkerSignature,
  WorkerRegistrationSchema,
} from '../../src/distributed/protocol.js';

describe('Security hardening regressions', () => {
  it('rejects malformed, short, and non-hex HMAC signatures', () => {
    const secret = 'test-secret';
    const payload = '{"ok":true}';
    const valid = signWorkerPayload(payload, secret);

    expect(verifyWorkerSignature(payload, valid, secret)).toBe(true);
    expect(verifyWorkerSignature(payload, '', secret)).toBe(false);
    expect(verifyWorkerSignature(payload, valid.slice(0, 32), secret)).toBe(false);
    expect(verifyWorkerSignature(payload, 'z'.repeat(64), secret)).toBe(false);
    expect(verifyWorkerSignature(payload, `${valid}aa`, secret)).toBe(false);
  });

  it('rejects non-HTTP(S) worker endpoint URLs', () => {
    for (const badUrl of ['file:///etc/passwd', 'ftp://example.com/w', 'javascript:alert(1)']) {
      const res = WorkerRegistrationSchema.safeParse({
        workerId: 'w-bad',
        region: 'local',
        endpointUrl: badUrl,
        maxUsers: 10,
        maxRps: 50,
        registeredAt: '2026-12-29T00:00:00Z',
      });
      expect(res.success).toBe(false);
    }

    const ok = WorkerRegistrationSchema.safeParse({
      workerId: 'w-ok',
      region: 'local',
      endpointUrl: 'https://worker.example.com:8443',
      maxUsers: 10,
      maxRps: 50,
      registeredAt: '2026-12-29T00:00:00Z',
    });
    expect(ok.success).toBe(true);
  });
});
