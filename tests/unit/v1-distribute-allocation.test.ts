import { describe, expect, it } from 'vitest';
import { createProgram } from '../../src/cli/program.js';
import { partitionWorkload } from '../../src/distributed/protocol.js';

describe('Capacity-aware maxRequests allocation', () => {
  it('allocates maxRequests respecting heterogeneous worker caps', () => {
    const workers = [
      {
        workerId: 'w-small',
        region: 'r1',
        endpointUrl: 'http://s.local:8080',
        maxUsers: 10,
        maxRps: 100,
        maxRequests: 20,
        registeredAt: '2026-12-28T00:00:00Z',
      },
      {
        workerId: 'w-large',
        region: 'r2',
        endpointUrl: 'http://l.local:8080',
        maxUsers: 50,
        maxRps: 500,
        maxRequests: 200,
        registeredAt: '2026-12-28T00:00:00Z',
      },
    ];
    const slices = partitionWorkload(workers, 10, 50, 100);
    expect(slices[0]?.assignedMaxRequests).toBe(20);
    expect(slices[1]?.assignedMaxRequests).toBe(80);
    expect(slices.reduce((s, x) => s + x.assignedMaxRequests, 0)).toBe(100);
  });

  it('rejects maxRequests exceeding aggregate declared capacity', () => {
    const workers = [
      {
        workerId: 'w1',
        region: 'r1',
        endpointUrl: 'http://w1.local:8080',
        maxUsers: 10,
        maxRps: 100,
        maxRequests: 30,
        registeredAt: '2026-12-28T00:00:00Z',
      },
      {
        workerId: 'w2',
        region: 'r2',
        endpointUrl: 'http://w2.local:8080',
        maxUsers: 10,
        maxRps: 100,
        maxRequests: 40,
        registeredAt: '2026-12-28T00:00:00Z',
      },
    ];
    expect(() => partitionWorkload(workers, 10, 50, 71)).toThrow(/maxRequests.*capacity/i);
  });
});

describe('crowdly distribute CLI registration', () => {
  it('registers distribute with coordinator, worker, and run subcommands', () => {
    const program = createProgram();
    const dist = program.commands.find((c) => c.name() === 'distribute');
    expect(dist).toBeDefined();
    const subNames = dist?.commands.map((c) => c.name()) ?? [];
    expect(subNames).toContain('coordinator');
    expect(subNames).toContain('worker');
    expect(subNames).toContain('run');
  });
});
