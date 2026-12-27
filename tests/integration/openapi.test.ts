import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createProgram } from '../../src/cli/program.js';

describe('CLI openapi inspect integration', () => {
  it('outputs readable summary and machine-readable JSON with --json', async () => {
    const specPath = path.resolve('tests/fixtures/openapi-3.0.json');
    const logs: string[] = [];
    const logSpy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });

    try {
      const program = createProgram();
      await program.parseAsync(['node', 'crowdly', 'openapi', 'inspect', specPath]);
      const readable = logs.join('\n');
      expect(readable).toContain('Crowdly Sample API (v1.2.0) — OpenAPI 3.0.3');
      expect(readable).toContain('Total Endpoints: 2');
      expect(readable).toContain('GET      /users — List users');

      logs.length = 0;
      const jsonProgram = createProgram();
      await jsonProgram.parseAsync(['node', 'crowdly', 'openapi', 'inspect', specPath, '--json']);
      const parsed = JSON.parse(logs.join('\n'));
      expect(parsed.totalEndpoints).toBe(2);
      expect(parsed.openApiVersion).toBe('3.0.3');
    } finally {
      logSpy.mockRestore();
    }
  });
});
