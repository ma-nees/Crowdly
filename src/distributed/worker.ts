import http from 'node:http';
import { z } from 'zod';
import { LoadTestConfigSchema } from '../config/schema.js';
import { LoadTestEngine } from '../engine/engine.js';
import {
  signWorkerPayload,
  verifyWorkerSignature,
  type WorkerRegistration,
  type WorkerResultReport,
} from './protocol.js';

export interface WorkerServerOptions {
  workerId: string;
  region: string;
  host?: string;
  port?: number;
  maxUsers?: number;
  maxRps?: number;
  sharedSecret: string;
}

export interface WorkerHandle {
  url: string;
  port: number;
  registration: WorkerRegistration;
  registerWith: (coordinatorUrl: string) => Promise<void>;
  close: () => Promise<void>;
}

const ExecuteRequestSchema = z.object({
  executionId: z.string().min(1),
  config: LoadTestConfigSchema,
});

const MAX_BODY_BYTES = 1_048_576;

async function readBody(req: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new Error('PAYLOAD_TOO_LARGE');
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

/**
 * Starts a real Crowdly worker HTTP server that executes assigned HTTP load tests
 * using LoadTestEngine and returns measured WorkerResultReport data.
 */
export function startWorkerServer(options: WorkerServerOptions): Promise<WorkerHandle> {
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 0;
  const maxUsers = options.maxUsers ?? 100;
  const maxRps = options.maxRps ?? 500;
  let activeAbort: AbortController | undefined;
  let activeExecutionId: string | undefined;

  const server = http.createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const url = req.url ?? '/';

    if (method === 'GET' && url === '/health') {
      sendJson(res, 200, {
        status: 'ok',
        workerId: options.workerId,
        region: options.region,
        busy: Boolean(activeAbort),
        ...(activeExecutionId ? { executionId: activeExecutionId } : {}),
      });
      return;
    }

    if (method === 'POST' && url === '/cancel') {
      let raw: string;
      try {
        raw = await readBody(req);
      } catch {
        sendJson(res, 413, { error: 'Request payload exceeds 1 MB limit' });
        return;
      }
      const signature = req.headers['x-crowdly-signature'];
      if (
        typeof signature !== 'string' ||
        !verifyWorkerSignature(raw, signature, options.sharedSecret)
      ) {
        sendJson(res, 401, { error: 'Invalid or missing X-Crowdly-Signature' });
        return;
      }
      if (!activeAbort) {
        sendJson(res, 200, { ok: true, cancelled: false });
        return;
      }
      let requestedExecutionId: string | undefined;
      try {
        const parsed = JSON.parse(raw || '{}') as { executionId?: unknown };
        if (typeof parsed.executionId === 'string' && parsed.executionId.length > 0) {
          requestedExecutionId = parsed.executionId;
        }
      } catch {
        sendJson(res, 400, { error: 'Invalid JSON payload' });
        return;
      }
      if (!requestedExecutionId) {
        sendJson(res, 400, {
          ok: false,
          cancelled: false,
          error: 'executionId is required to cancel an active execution',
        });
        return;
      }
      if (activeExecutionId !== undefined && requestedExecutionId !== activeExecutionId) {
        sendJson(res, 409, {
          ok: false,
          cancelled: false,
          error: 'Active executionId does not match cancellation request',
        });
        return;
      }
      activeAbort.abort();
      sendJson(res, 200, { ok: true, cancelled: true });
      return;
    }

    if (method === 'POST' && url === '/execute') {
      let raw: string;
      try {
        raw = await readBody(req);
      } catch {
        sendJson(res, 413, { error: 'Request payload exceeds 1 MB limit' });
        return;
      }
      const signature = req.headers['x-crowdly-signature'];
      if (
        typeof signature !== 'string' ||
        !verifyWorkerSignature(raw, signature, options.sharedSecret)
      ) {
        sendJson(res, 401, { error: 'Invalid or missing X-Crowdly-Signature' });
        return;
      }

      if (activeAbort) {
        sendJson(res, 409, { error: 'Worker is already executing a workload' });
        return;
      }

      let parsedExec: z.infer<typeof ExecuteRequestSchema>;
      try {
        parsedExec = ExecuteRequestSchema.parse(JSON.parse(raw));
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : 'Invalid payload' });
        return;
      }

      activeAbort = new AbortController();
      activeExecutionId = parsedExec.executionId;
      try {
        const engine = new LoadTestEngine(parsedExec.config);
        const result = await engine.run({ signal: activeAbort.signal });
        const report: WorkerResultReport = {
          workerId: options.workerId,
          region: options.region,
          totalRequests: result.metrics.totalRequests,
          successfulRequests: result.metrics.successfulRequests,
          failedRequests: result.metrics.failedRequests,
          elapsedMs: result.metrics.elapsedMs,
          p95Ms: result.metrics.latency.p95Ms,
          avgMs: result.metrics.latency.avgMs,
        };
        sendJson(res, 200, report);
      } catch (err) {
        sendJson(res, 500, { error: err instanceof Error ? err.message : String(err) });
      } finally {
        activeAbort = undefined;
        activeExecutionId = undefined;
      }
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  });

  return new Promise<WorkerHandle>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to resolve worker listen address'));
        return;
      }
      const workerUrl = `http://${host}:${addr.port}`;
      const registration: WorkerRegistration = {
        workerId: options.workerId,
        region: options.region,
        endpointUrl: workerUrl,
        maxUsers,
        maxRps,
        registeredAt: new Date().toISOString(),
      };

      resolve({
        url: workerUrl,
        port: addr.port,
        registration,
        registerWith: async (coordinatorUrl: string) => {
          const payload = JSON.stringify(registration);
          const response = await fetch(`${coordinatorUrl}/register`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Crowdly-Signature': signWorkerPayload(payload, options.sharedSecret),
            },
            body: payload,
          });
          if (!response.ok) {
            throw new Error(`Worker registration failed with HTTP ${response.status}`);
          }
        },
        close: () => {
          activeAbort?.abort();
          return new Promise<void>((resClose, rejClose) => {
            server.close((err) => (err ? rejClose(err) : resClose()));
          });
        },
      });
    });
  });
}
