import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildOpenApiTestPlan } from '../../src/openapi/planner.js';

describe('OpenAPI test planner', () => {
  let tempDir: string;

  beforeAll(async () => {
    tempDir = await mkdtemp(path.join(tmpdir(), 'crowdly-openapi-plan-'));
  });

  afterAll(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('throws when no server URL is available', async () => {
    const specPath = path.resolve('tests/fixtures/openapi-3.0.json');
    await expect(buildOpenApiTestPlan({ specPath })).rejects.toThrow(/No server URL found/);
  });

  it('skips operations missing required headers or request body without inventing values', async () => {
    const specPath = path.resolve('tests/fixtures/openapi-3.0.json');
    const plan = await buildOpenApiTestPlan({
      specPath,
      serverUrl: 'http://127.0.0.1:3000',
    });

    expect(plan.totalDiscovered).toBe(2);
    expect(plan.selected).toHaveLength(0);
    expect(plan.skipped).toHaveLength(2);
    expect(plan.skipped[0]?.reason).toContain('Missing required header parameter "X-Tenant-Id"');
  });

  it('builds executable requests with params, headers, body, and tag/include/exclude filters', async () => {
    const specPath = path.resolve('tests/fixtures/openapi-3.0.json');
    const plan = await buildOpenApiTestPlan({
      specPath,
      serverUrl: 'http://127.0.0.1:3000/',
      tags: ['users'],
      params: { 'X-Tenant-Id': 'tenant-1', limit: '5' },
      body: { name: 'Ada' },
      exclude: ['POST:/users'],
    });

    expect(plan.selected).toHaveLength(1);
    expect(plan.selected[0]?.method).toBe('GET');
    expect(plan.selected[0]?.url).toBe('http://127.0.0.1:3000/users?limit=5');
    expect(plan.selected[0]?.headers['X-Tenant-Id']).toBe('tenant-1');
    expect(plan.skipped).toHaveLength(1);
    expect(plan.skipped[0]?.reason).toContain('Excluded by --exclude');
  });

  it('substitutes path params and skips unsupported media types and HTTP methods', async () => {
    const specFile = path.join(tempDir, 'mixed.json');
    await writeFile(
      specFile,
      JSON.stringify({
        openapi: '3.0.3',
        info: { title: 'Mixed', version: '1.0' },
        servers: [{ url: 'http://127.0.0.1:4000' }],
        paths: {
          '/items/{id}': {
            get: {
              parameters: [{ name: 'id', in: 'path', required: true }],
              responses: { '200': { description: 'OK' } },
            },
            head: {
              parameters: [{ name: 'id', in: 'path', required: true }],
              responses: { '200': { description: 'OK' } },
            },
          },
          '/upload': {
            post: {
              requestBody: {
                required: true,
                content: { 'multipart/form-data': {} },
              },
              responses: { '200': { description: 'OK' } },
            },
          },
        },
      }),
      'utf8',
    );

    const plan = await buildOpenApiTestPlan({
      specPath: specFile,
      params: { id: 'a/b' },
      body: { ignored: true },
    });

    expect(plan.selected).toHaveLength(1);
    expect(plan.selected[0]?.url).toBe('http://127.0.0.1:4000/items/a%2Fb');
    expect(plan.skipped.some((s) => s.reason.includes('not supported'))).toBe(true);
    expect(plan.skipped.some((s) => s.reason.includes('Unsupported request body media type'))).toBe(
      true,
    );
  });
});
