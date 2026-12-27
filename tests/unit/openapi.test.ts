import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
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
    await expect(inspectOpenApiSpec(remoteRefPath)).rejects.toThrow(/Remote or unsupported URI/);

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

  it('resolves external local JSON/YAML refs including nested cross-file refs', async () => {
    const subDir = path.join(tempDir, 'external-refs');
    await mkdir(path.join(subDir, 'nested'), { recursive: true });

    await writeFile(
      path.join(subDir, 'nested', 'params.yaml'),
      'limit:\n  name: limit\n  in: query\n  required: false\n',
      'utf8',
    );
    await writeFile(
      path.join(subDir, 'items.json'),
      JSON.stringify({
        get: {
          operationId: 'listItems',
          summary: 'List items',
          parameters: [{ $ref: './nested/params.yaml#/limit' }],
          responses: { '200': { description: 'OK' } },
        },
      }),
      'utf8',
    );
    const rootPath = path.join(subDir, 'root.yaml');
    await writeFile(
      rootPath,
      'openapi: 3.1.0\ninfo:\n  title: ExternalRefAPI\n  version: 1.0.0\npaths:\n  /items:\n    $ref: ./items.json\n',
      'utf8',
    );

    const result = await inspectOpenApiSpec(rootPath);
    expect(result.totalEndpoints).toBe(1);
    expect(result.endpoints[0]?.parameters[0]?.name).toBe('limit');
  });

  it('rejects arbitrary URI schemes, protocol-relative refs, absolute outside paths, and malformed external files', async () => {
    const badRefs = [
      'data:application/json,{}',
      'ftp://example.com/spec.yaml',
      'file:///etc/passwd',
      's3://bucket/spec.json',
      '//evil.example.com/path.yaml',
    ];
    for (let i = 0; i < badRefs.length; i += 1) {
      const p = path.join(tempDir, `uri-ref-${i}.json`);
      await writeFile(
        p,
        JSON.stringify({
          openapi: '3.0.3',
          info: { title: 'BadUri', version: '1.0' },
          paths: { '/a': { $ref: badRefs[i] } },
        }),
        'utf8',
      );
      await expect(inspectOpenApiSpec(p)).rejects.toThrow(/Remote or unsupported URI/);
    }

    const outsideFile = path.join(tmpdir(), 'crowdly-outside-secret.json');
    await writeFile(outsideFile, '{}', 'utf8');
    try {
      const absRefPath = path.join(tempDir, 'abs-outside.json');
      await writeFile(
        absRefPath,
        JSON.stringify({
          openapi: '3.0.3',
          info: { title: 'AbsOutside', version: '1.0' },
          paths: { '/a': { $ref: outsideFile } },
        }),
        'utf8',
      );
      await expect(inspectOpenApiSpec(absRefPath)).rejects.toThrow(/path traversal/);
    } finally {
      await rm(outsideFile, { force: true });
    }

    const malformedExtDir = path.join(tempDir, 'malformed-ext');
    await mkdir(malformedExtDir, { recursive: true });
    await writeFile(path.join(malformedExtDir, 'broken.json'), '{bad-json', 'utf8');
    const rootBadExt = path.join(malformedExtDir, 'root.json');
    await writeFile(
      rootBadExt,
      JSON.stringify({
        openapi: '3.0.3',
        info: { title: 'BadExt', version: '1.0' },
        paths: { '/a': { $ref: './broken.json' } },
      }),
      'utf8',
    );
    await expect(inspectOpenApiSpec(rootBadExt)).rejects.toThrow(/Failed to parse referenced/);
  });

  it('prevents symlink escapes outside the spec directory when symlinks are supported', async () => {
    const outsideDir = await mkdtemp(path.join(tmpdir(), 'crowdly-symlink-outside-'));
    const specDir = await mkdtemp(path.join(tmpdir(), 'crowdly-symlink-spec-'));
    const outsideTarget = path.join(outsideDir, 'secret.json');
    const linkPath = path.join(specDir, 'escape.json');
    await writeFile(outsideTarget, JSON.stringify({ get: { responses: { '200': {} } } }), 'utf8');

    try {
      await symlink(outsideTarget, linkPath);
    } catch (err) {
      await rm(outsideDir, { recursive: true, force: true });
      await rm(specDir, { recursive: true, force: true });
      if ((err as NodeJS.ErrnoException).code === 'EPERM') {
        return; // Symlink creation requires elevated privileges on this Windows host
      }
      throw err;
    }

    try {
      const rootPath = path.join(specDir, 'root.json');
      await writeFile(
        rootPath,
        JSON.stringify({
          openapi: '3.0.3',
          info: { title: 'SymlinkEscape', version: '1.0' },
          paths: { '/a': { $ref: './escape.json' } },
        }),
        'utf8',
      );
      await expect(inspectOpenApiSpec(rootPath)).rejects.toThrow(/symlink\/path escape/);
    } finally {
      await rm(outsideDir, { recursive: true, force: true });
      await rm(specDir, { recursive: true, force: true });
    }
  });

  it('rejects malformed root fields, path keys, operations, parameters, request bodies, and responses', async () => {
    const cases: Array<{ name: string; spec: Record<string, unknown>; expected: RegExp }> = [
      {
        name: 'bad-servers',
        spec: { openapi: '3.0.3', info: { title: 'A', version: '1' }, servers: 'not-array' },
        expected: /"servers" must be an array/,
      },
      {
        name: 'bad-path-key',
        spec: { openapi: '3.0.3', info: { title: 'A', version: '1' }, paths: { users: {} } },
        expected: /must start with "\/"/,
      },
      {
        name: 'bad-operation',
        spec: {
          openapi: '3.0.3',
          info: { title: 'A', version: '1' },
          paths: { '/users': { get: 'not-an-object' } },
        },
        expected: /Operation must be an object/,
      },
      {
        name: 'path-param-not-required',
        spec: {
          openapi: '3.0.3',
          info: { title: 'A', version: '1' },
          paths: {
            '/users/{id}': {
              get: { parameters: [{ name: 'id', in: 'path', required: false }] },
            },
          },
        },
        expected: /must have "required: true"/,
      },
      {
        name: 'duplicate-param',
        spec: {
          openapi: '3.0.3',
          info: { title: 'A', version: '1' },
          paths: {
            '/users': {
              get: {
                parameters: [
                  { name: 'limit', in: 'query' },
                  { name: 'limit', in: 'query' },
                ],
              },
            },
          },
        },
        expected: /Duplicate parameter/,
      },
      {
        name: 'bad-request-body',
        spec: {
          openapi: '3.0.3',
          info: { title: 'A', version: '1' },
          paths: { '/users': { post: { requestBody: { required: true } } } },
        },
        expected: /"content" object map/,
      },
      {
        name: 'bad-status-code',
        spec: {
          openapi: '3.0.3',
          info: { title: 'A', version: '1' },
          paths: { '/users': { get: { responses: { '999': { description: 'Nope' } } } } },
        },
        expected: /Invalid response status code/,
      },
      {
        name: 'missing-response-desc',
        spec: {
          openapi: '3.0.3',
          info: { title: 'A', version: '1' },
          paths: { '/users': { get: { responses: { '200': {} } } } },
        },
        expected: /string "description"/,
      },
    ];

    for (const c of cases) {
      const p = path.join(tempDir, `invalid-${c.name}.json`);
      await writeFile(p, JSON.stringify(c.spec), 'utf8');
      await expect(inspectOpenApiSpec(p)).rejects.toThrow(c.expected);
    }
  });
});
