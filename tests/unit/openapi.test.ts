import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inspectOpenApiSpec } from '../../src/openapi/inspector.js';

describe('OpenAPI inspector unit tests', () => {
  let tempDir: string;

  beforeAll(async () => {
    tempDir = await mkdtemp(path.join(tmpdir(), 'crowdly-openapi-unit-'));
  });

  afterAll(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  it('inspects OpenAPI 3.0.x JSON with shared params, local $ref, and security inheritance', async () => {
    const fixturePath = path.resolve('tests/fixtures/openapi-3.0.json');
    const result = await inspectOpenApiSpec(fixturePath);

    expect(result.title).toBe('Crowdly Sample API');
    expect(result.version).toBe('1.2.0');
    expect(result.openApiVersion).toBe('3.0.3');
    expect(result.totalEndpoints).toBe(2);
    expect(result.methodBreakdown).toEqual({ GET: 1, POST: 1 });

    const getUsers = result.endpoints.find((e) => e.method === 'GET');
    expect(getUsers?.parameters).toHaveLength(2);
    expect(getUsers?.parameters.some((p) => p.name === 'X-Tenant-Id' && p.required)).toBe(true);
    expect(getUsers?.parameters.some((p) => p.name === 'limit' && p.in === 'query')).toBe(true);
    expect(getUsers?.security).toEqual(['bearerAuth']);

    const postUsers = result.endpoints.find((e) => e.method === 'POST');
    expect(postUsers?.security).toEqual([]);
    expect(postUsers?.requestBody?.contentTypes).toEqual(['application/json']);
    expect(postUsers?.responses).toEqual(['201', '400']);
  });

  it('inspects OpenAPI 3.1.x YAML, reports webhooks as unsupported, and warns on missing metadata', async () => {
    const fixturePath = path.resolve('tests/fixtures/openapi-3.1.yaml');
    const result = await inspectOpenApiSpec(fixturePath);

    expect(result.openApiVersion).toBe('3.1.0');
    expect(result.totalEndpoints).toBe(2);
    expect(result.unsupportedFeatures.some((f) => f.includes('webhooks'))).toBe(true);
    expect(result.warnings.some((w) => w.includes('missing an operationId'))).toBe(true);
    expect(result.warnings.some((w) => w.includes('missing a summary'))).toBe(true);
  });

  it('rejects Swagger 2.0, remote specs, remote $ref, and path traversal', async () => {
    await expect(inspectOpenApiSpec('https://example.com/openapi.yaml')).rejects.toThrow(
      /Remote specification/,
    );

    const swaggerPath = path.join(tempDir, 'swagger2.json');
    await writeFile(
      swaggerPath,
      JSON.stringify({ swagger: '2.0', info: { title: 'Old', version: '1.0' }, paths: {} }),
      'utf8',
    );
    await expect(inspectOpenApiSpec(swaggerPath)).rejects.toThrow(/Unsupported Swagger/);

    const remoteRefPath = path.join(tempDir, 'remote-ref.json');
    await writeFile(
      remoteRefPath,
      JSON.stringify({
        openapi: '3.0.3',
        info: { title: 'RemoteRef', version: '1.0' },
        paths: { '/a': { $ref: 'https://evil.example.com/path.json' } },
      }),
      'utf8',
    );
    await expect(inspectOpenApiSpec(remoteRefPath)).rejects.toThrow(/Remote \$ref/);

    const traversalPath = path.join(tempDir, 'traversal.json');
    await writeFile(
      traversalPath,
      JSON.stringify({
        openapi: '3.0.3',
        info: { title: 'Traversal', version: '1.0' },
        paths: { '/a': { $ref: '../../etc/passwd' } },
      }),
      'utf8',
    );
    await expect(inspectOpenApiSpec(traversalPath)).rejects.toThrow(/path traversal/);
  });

  it('handles circular local $ref safely without infinite recursion', async () => {
    const circularPath = path.join(tempDir, 'circular.json');
    await writeFile(
      circularPath,
      JSON.stringify({
        openapi: '3.0.3',
        info: { title: 'Circular', version: '1.0' },
        components: {
          pathItems: {
            loop: { $ref: '#/components/pathItems/loop' },
          },
        },
        paths: {
          '/loop': { $ref: '#/components/pathItems/loop' },
        },
      }),
      'utf8',
    );

    const result = await inspectOpenApiSpec(circularPath);
    expect(result.warnings.some((w) => w.includes('Circular $ref'))).toBe(true);
    expect(result.totalEndpoints).toBe(0);
  });

  it('handles missing paths gracefully with warnings', async () => {
    const emptyPath = path.join(tempDir, 'empty.json');
    await writeFile(
      emptyPath,
      JSON.stringify({ openapi: '3.0.3', info: { title: 'Empty', version: '1.0' } }),
      'utf8',
    );

    const result = await inspectOpenApiSpec(emptyPath);
    expect(result.totalEndpoints).toBe(0);
    expect(result.warnings.some((w) => w.includes('no "paths"'))).toBe(true);
  });
});
