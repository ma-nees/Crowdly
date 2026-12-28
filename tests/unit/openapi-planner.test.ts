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
      headers: { Authorization: 'Bearer test-tok' },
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
                content: { 'application/octet-stream': {} },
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

  it('substitutes server URL variables and resolves bearer, basic, apiKey, and cookie auth', async () => {
    const specFile = path.join(tempDir, 'auth-and-vars.json');
    await writeFile(
      specFile,
      JSON.stringify({
        openapi: '3.0.3',
        info: { title: 'AuthAPI', version: '1.0' },
        servers: [
          {
            url: 'http://{host}:{port}',
            variables: {
              host: { default: '127.0.0.1' },
              port: { default: '5000' },
            },
          },
        ],
        components: {
          securitySchemes: {
            bearerAuth: { type: 'http', scheme: 'bearer' },
            oauthAuth: { type: 'oauth2', flows: {} },
            queryKey: { type: 'apiKey', name: 'api_key', in: 'query' },
          },
        },
        paths: {
          '/bearer': {
            get: {
              security: [{ bearerAuth: [] }],
              parameters: [{ name: 'sid', in: 'cookie', required: true }],
              responses: { '200': { description: 'OK' } },
            },
          },
          '/oauth': {
            get: {
              security: [{ oauthAuth: [] }],
              responses: { '200': { description: 'OK' } },
            },
          },
          '/apikey': {
            get: {
              security: [{ queryKey: [] }],
              responses: { '200': { description: 'OK' } },
            },
          },
        },
      }),
      'utf8',
    );

    const plan = await buildOpenApiTestPlan({
      specPath: specFile,
      params: { sid: 'sess 1' },
      env: { CROWDLY_BEARER_TOKEN: 'tok-xyz', CROWDLY_API_KEY: 'key-abc' },
    });

    expect(plan.baseUrl).toBe('http://127.0.0.1:5000');
    expect(plan.selected).toHaveLength(2);
    expect(plan.selected[0]?.headers.Authorization).toBe('Bearer tok-xyz');
    expect(plan.selected[0]?.headers.Cookie).toBe('sid=sess%201');
    expect(plan.selected[1]?.url).toBe('http://127.0.0.1:5000/apikey?api_key=key-abc');
    expect(plan.skipped).toHaveLength(1);
    expect(plan.skipped[0]?.reason).toContain('Unsupported security scheme type "oauth2"');
  });

  it('enforces root < path < operation < --server precedence and OR/AND security requirements', async () => {
    const specFile = path.join(tempDir, 'precedence-and-or.json');
    await writeFile(
      specFile,
      JSON.stringify({
        openapi: '3.0.3',
        info: { title: 'PrecAPI', version: '1.0' },
        servers: [{ url: 'http://root.local' }],
        components: {
          securitySchemes: {
            bearerAuth: { type: 'http', scheme: 'bearer' },
            headerKey: { type: 'apiKey', name: 'X-Api-Key', in: 'header' },
          },
        },
        paths: {
          '/items': {
            servers: [{ url: 'http://path.local' }],
            get: {
              // Alternative 1: bearerAuth (missing) OR Alternative 2: headerKey (present)
              security: [{ bearerAuth: [] }, { headerKey: [] }],
              responses: { '200': { description: 'OK' } },
            },
            post: {
              servers: [{ url: 'http://op.local' }],
              responses: { '200': { description: 'OK' } },
            },
          },
        },
      }),
      'utf8',
    );

    const plan = await buildOpenApiTestPlan({
      specPath: specFile,
      env: { CROWDLY_API_KEY: 'my-key' },
    });

    expect(plan.selected).toHaveLength(2);
    expect(plan.selected[0]?.url).toBe('http://path.local/items');
    expect(plan.selected[0]?.headers['X-Api-Key']).toBe('my-key');
    expect(plan.selected[0]?.headers.Authorization).toBeUndefined();
    expect(plan.selected[1]?.url).toBe('http://op.local/items');

    const overridden = await buildOpenApiTestPlan({
      specPath: specFile,
      serverUrl: 'http://cli.local',
      env: { CROWDLY_API_KEY: 'my-key' },
    });
    expect(overridden.selected[0]?.url).toBe('http://cli.local/items');
    expect(overridden.selected[1]?.url).toBe('http://cli.local/items');
  });

  it('never bypasses security when components.securitySchemes is missing, empty, or lacks a scheme', async () => {
    const missingSchemesFile = path.join(tempDir, 'missing-schemes.json');
    await writeFile(
      missingSchemesFile,
      JSON.stringify({
        openapi: '3.0.3',
        info: { title: 'NoSchemes', version: '1.0' },
        servers: [{ url: 'http://127.0.0.1:3000' }],
        security: [{ missingAuth: [] }],
        paths: {
          '/protected': { get: { responses: { '200': { description: 'OK' } } } },
          '/public': { get: { security: [], responses: { '200': { description: 'OK' } } } },
          '/optional': {
            get: {
              security: [{}, { missingAuth: [] }],
              responses: { '200': { description: 'OK' } },
            },
          },
        },
      }),
      'utf8',
    );

    const plan1 = await buildOpenApiTestPlan({ specPath: missingSchemesFile });
    expect(plan1.selected.map((s) => s.path)).toEqual(['/public', '/optional']);
    expect(plan1.skipped).toHaveLength(1);
    expect(plan1.skipped[0]?.path).toBe('/protected');
    expect(plan1.skipped[0]?.reason).toContain('is not defined in components.securitySchemes');

    const emptySchemesFile = path.join(tempDir, 'empty-schemes.json');
    await writeFile(
      emptySchemesFile,
      JSON.stringify({
        openapi: '3.0.3',
        info: { title: 'EmptySchemes', version: '1.0' },
        servers: [{ url: 'http://127.0.0.1:3000' }],
        components: {
          securitySchemes: {},
        },
        paths: {
          '/empty-schemes': {
            get: {
              security: [{ missingInEmpty: [] }],
              responses: { '200': { description: 'OK' } },
            },
          },
        },
      }),
      'utf8',
    );

    const planEmpty = await buildOpenApiTestPlan({ specPath: emptySchemesFile });
    expect(planEmpty.selected).toHaveLength(0);
    expect(planEmpty.skipped[0]?.reason).toContain('missingInEmpty');

    const undefinedSchemeFile = path.join(tempDir, 'undefined-scheme.json');
    await writeFile(
      undefinedSchemeFile,
      JSON.stringify({
        openapi: '3.0.3',
        info: { title: 'UndefinedScheme', version: '1.0' },
        servers: [{ url: 'http://127.0.0.1:3000' }],
        components: {
          securitySchemes: {
            bearerAuth: { type: 'http', scheme: 'bearer' },
          },
        },
        paths: {
          '/and-missing': {
            get: {
              security: [{ bearerAuth: [], undefinedKey: [] }],
              responses: { '200': { description: 'OK' } },
            },
          },
        },
      }),
      'utf8',
    );

    const plan2 = await buildOpenApiTestPlan({
      specPath: undefinedSchemeFile,
      env: { CROWDLY_BEARER_TOKEN: 'tok' },
    });
    expect(plan2.selected).toHaveLength(0);
    expect(plan2.skipped[0]?.reason).toContain('undefinedKey');
  });
});
