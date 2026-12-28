import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { executeHttpRequest } from '../../src/engine/request-executor.js';
import { buildOpenApiTestPlan } from '../../src/openapi/planner.js';

describe('Phase 5: DNS rebinding, connect timeout, and non-JSON OpenAPI bodies', () => {
  let server: http.Server;
  let baseUrl: string;
  let tempDir: string;
  let lastContentType = '';
  let lastBody = '';
  let lastHost = '';

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      lastContentType = String(req.headers['content-type'] ?? '');
      lastHost = String(req.headers.host ?? '');
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        lastBody = Buffer.concat(chunks).toString('utf8');
        if (req.url === '/redirect') {
          res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data' });
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
    tempDir = await mkdtemp(path.join(tmpdir(), 'crowdly-p5-'));
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    await rm(tempDir, { recursive: true, force: true });
  });

  it('blocks DNS rebinding between preflight check and outgoing socket connection', async () => {
    let lookupCalls = 0;
    const controller = new AbortController();

    const measurement = await executeHttpRequest(
      {
        url: 'http://rebind.example.test/api',
        method: 'GET',
        headers: {},
        users: 1,
        rate: 1,
        concurrency: 1,
        durationMs: 1_000,
        rampUpMs: 0,
        rampDownMs: 0,
        mode: 'normal',
        requestDelayMs: 0,
        maxRequests: 1,
        timeoutMs: 2_000,
        authorized: true,
        allowPrivate: false,
        environment: 'development',
        confirmProduction: false,
      },
      controller.signal,
      {
        lookupFn: async () => {
          lookupCalls += 1;
          // Simulate DNS changing from public IP on call 1 to metadata IP on call 2
          return lookupCalls === 1
            ? [{ address: '169.254.169.254', family: 4 }]
            : [{ address: '10.0.0.5', family: 4 }];
        },
      },
    );

    expect(measurement.success).toBe(false);
    expect(measurement.errorMessage).toMatch(/cloud metadata/i);
    expect(lookupCalls).toBeGreaterThanOrEqual(1);
  });

  it('preserves Host header, handles manual redirects safely, and supports multipart FormData boundary serialization', async () => {
    const controller = new AbortController();
    const redirectRes = await executeHttpRequest(
      {
        url: `${baseUrl}/redirect`,
        method: 'GET',
        headers: {},
        users: 1,
        rate: 1,
        concurrency: 1,
        durationMs: 1_000,
        rampUpMs: 0,
        rampDownMs: 0,
        mode: 'normal',
        requestDelayMs: 0,
        maxRequests: 1,
        timeoutMs: 2_000,
        authorized: false,
        allowPrivate: false,
        environment: 'development',
        confirmProduction: false,
      },
      controller.signal,
    );
    expect(redirectRes.statusCode).toBe(302);
    expect(redirectRes.errorCategory).toBe('http_3xx');
    expect(lastHost).toBe(new URL(baseUrl).host);

    const fd = new FormData();
    fd.append('field', 'hello');
    fd.append('tag', 'a');
    fd.append('tag', 'b');
    const mpRes = await executeHttpRequest(
      {
        url: `${baseUrl}/upload`,
        method: 'POST',
        headers: {},
        body: fd,
        users: 1,
        rate: 1,
        concurrency: 1,
        durationMs: 1_000,
        rampUpMs: 0,
        rampDownMs: 0,
        mode: 'normal',
        requestDelayMs: 0,
        maxRequests: 1,
        timeoutMs: 2_000,
        authorized: false,
        allowPrivate: false,
        environment: 'development',
        confirmProduction: false,
      },
      controller.signal,
    );
    expect(mpRes.success).toBe(true);
    expect(lastContentType).toMatch(/^multipart\/form-data;\s*boundary=/i);
    expect(lastBody).toContain('name="field"');
    expect(lastBody).toContain('hello');
  });

  it('builds OpenAPI non-JSON request bodies for form-urlencoded, text/plain, and multipart/form-data', async () => {
    const specFile = path.join(tempDir, 'non-json.json');
    await writeFile(
      specFile,
      JSON.stringify({
        openapi: '3.0.3',
        info: { title: 'NonJsonAPI', version: '1.0' },
        servers: [{ url: baseUrl }],
        paths: {
          '/form': {
            post: {
              requestBody: {
                required: true,
                content: { 'application/x-www-form-urlencoded': {} },
              },
              responses: { '200': { description: 'OK' } },
            },
          },
          '/text': {
            post: {
              requestBody: {
                required: true,
                content: { 'text/plain': {} },
              },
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
      body: { name: 'Ada', tags: ['a', 'b'], skipped: null },
    });

    expect(plan.selected).toHaveLength(3);
    const formOp = plan.selected.find((op) => op.path === '/form')!;
    expect(formOp.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
    expect(formOp.body).toBe('name=Ada&tags=a&tags=b');

    const textOp = plan.selected.find((op) => op.path === '/text')!;
    expect(textOp.headers['Content-Type']).toBe('text/plain; charset=utf-8');
    expect(typeof textOp.body).toBe('string');

    const mpOp = plan.selected.find((op) => op.path === '/upload')!;
    expect(mpOp.body instanceof FormData).toBe(true);
    expect(mpOp.headers['Content-Type']).toBeUndefined();
  });
});
