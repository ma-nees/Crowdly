import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import {
  attachCoordinatorSigintHandler,
  requestCoordinatorCancellation,
} from '../../src/commands/distribute.js';
import { verifyWorkerSignature } from '../../src/distributed/protocol.js';

describe('distribute run Ctrl+C cancellation via coordinator', () => {
  it('does not send cancellation during normal execution and removes SIGINT listener on dispose', () => {
    const emitter = new EventEmitter();
    const fetchMock = vi.fn<typeof fetch>();
    const handler = attachCoordinatorSigintHandler({
      coordinatorUrl: 'http://127.0.0.1:8080',
      executionId: 'exec-normal',
      secret: 'secret',
      signalTarget: emitter,
      fetchFn: fetchMock,
    });

    expect(emitter.listenerCount('SIGINT')).toBe(1);
    handler.dispose();
    expect(emitter.listenerCount('SIGINT')).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(handler.wasCancelled()).toBe(false);
  });

  it('sends one HMAC-signed POST /executions/:id/cancel on repeated SIGINT', async () => {
    const emitter = new EventEmitter();
    const secret = 'hmac-cancel-secret';
    const logs: string[] = [];
    const fetchMock = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));

    const handler = attachCoordinatorSigintHandler({
      coordinatorUrl: 'http://127.0.0.1:8080/',
      executionId: 'exec-123',
      secret,
      signalTarget: emitter,
      fetchFn: fetchMock,
      log: (m) => logs.push(m),
    });

    emitter.emit('SIGINT');
    emitter.emit('SIGINT');
    emitter.emit('SIGINT');
    await new Promise((r) => setTimeout(r, 20));
    handler.dispose();

    expect(handler.wasCancelled()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('http://127.0.0.1:8080/executions/exec-123/cancel');
    expect(init?.method).toBe('POST');
    const headers = init?.headers as Record<string, string>;
    const body = String(init?.body ?? '');
    expect(verifyWorkerSignature(body, headers['X-Crowdly-Signature'] ?? '', secret)).toBe(true);
    expect(logs.some((l) => l.includes('Cancellation requested for execution exec-123'))).toBe(
      true,
    );
  });

  it('handles cancellation request failure without unhandled rejection', async () => {
    const logs: string[] = [];
    const fetchMock = vi.fn<typeof fetch>(async () => {
      throw new Error('network down');
    });

    const ok = await requestCoordinatorCancellation({
      coordinatorUrl: 'http://127.0.0.1:8080',
      executionId: 'exec-fail',
      secret: 'secret',
      fetchFn: fetchMock,
      log: (m) => logs.push(m),
    });

    expect(ok).toBe(false);
    expect(logs.some((l) => l.includes('network down'))).toBe(true);
  });
});
