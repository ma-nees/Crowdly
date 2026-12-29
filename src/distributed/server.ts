import http from 'node:http';
import { z } from 'zod';
import {
  aggregateRegionalResults,
  partitionWorkload,
  signWorkerPayload,
  verifyWorkerSignature,
  WorkerRegistrationSchema,
  WorkerResultReportSchema,
  type WorkerRegistration,
  type WorkerResultReport,
} from './protocol.js';

const StartExecutionSchema = z.object({
  executionId: z.string().min(1),
  url: z
    .string()
    .url()
    .refine(
      (value) => {
        try {
          const parsed = new URL(value);
          return parsed.protocol === 'http:' || parsed.protocol === 'https:';
        } catch {
          return false;
        }
      },
      { message: 'URL must use http: or https: protocol' },
    ),
  users: z.number().int().positive(),
  rate: z.number().positive(),
  durationMs: z.number().int().positive(),
  maxRequests: z.number().int().positive(),
  authorized: z.boolean().optional(),
});

export interface CoordinatorServerOptions {
  port?: number;
  host?: string;
  sharedSecret: string;
  pendingCancelTtlMs?: number;
  now?: () => number;
}

export interface CoordinatorHandle {
  url: string;
  port: number;
  getWorkers: () => WorkerRegistration[];
  close: () => Promise<void>;
}

const MAX_BODY_BYTES = 1_048_576;
const MAX_REGISTERED_WORKERS = 1_000;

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
 * Starts a lightweight, HMAC-authenticated HTTP coordinator for distributed Crowdly workers.
 */
export function startCoordinatorServer(
  options: CoordinatorServerOptions,
): Promise<CoordinatorHandle> {
  const workers = new Map<string, WorkerRegistration>();
  const activeExecutions = new Map<
    string,
    { status: 'running' | 'cancelled'; workers: WorkerRegistration[] }
  >();
  const pendingCancellations = new Map<string, number>();
  const MAX_PENDING_CANCELLATIONS = 1_000;
  const pendingCancelTtlMs = options.pendingCancelTtlMs ?? 30_000;
  const now = options.now ?? (() => Date.now());
  const pruneExpiredCancellations = () => {
    const current = now();
    for (const [id, expiresAt] of pendingCancellations) {
      if (expiresAt <= current) {
        pendingCancellations.delete(id);
      }
    }
  };
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 0;

  const server = http.createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const url = req.url ?? '/';

    if (method === 'GET' && url === '/health') {
      sendJson(res, 200, { status: 'ok', workerCount: workers.size });
      return;
    }

    if (method === 'GET' && url === '/workers') {
      sendJson(res, 200, { workers: [...workers.values()] });
      return;
    }

    if (method === 'POST' && url === '/executions') {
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
      let spec: z.infer<typeof StartExecutionSchema>;
      try {
        spec = StartExecutionSchema.parse(JSON.parse(raw));
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : 'Invalid payload' });
        return;
      }

      const executionId = spec.executionId;
      pruneExpiredCancellations();
      if (pendingCancellations.delete(executionId)) {
        sendJson(res, 200, { executionId, status: 'cancelled', workers: 0, regions: [] });
        return;
      }
      if (workers.size === 0) {
        sendJson(res, 409, { error: 'No workers registered with coordinator' });
        return;
      }

      const workerList = [...workers.values()];
      let slices;
      try {
        slices = partitionWorkload(workerList, spec.users, spec.rate, spec.maxRequests);
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : 'Allocation failed' });
        return;
      }

      if (activeExecutions.has(executionId)) {
        sendJson(res, 409, { error: `Execution ID "${executionId}" is already active` });
        return;
      }
      const activeSlices = slices.filter(
        (s) => s.assignedUsers > 0 && s.assignedRps > 0 && s.assignedMaxRequests > 0,
      );
      const sumUsers = activeSlices.reduce((s, x) => s + x.assignedUsers, 0);
      const sumRps = activeSlices.reduce((s, x) => s + x.assignedRps, 0);
      const sumMaxReq = activeSlices.reduce((s, x) => s + x.assignedMaxRequests, 0);
      if (
        activeSlices.length === 0 ||
        sumUsers !== spec.users ||
        Math.abs(sumRps - spec.rate) > 1e-6 ||
        sumMaxReq !== spec.maxRequests
      ) {
        sendJson(res, 400, {
          error:
            'Workload cannot be partitioned across registered workers without zero-value slices or lost load.',
        });
        return;
      }
      const assignedWorkers = activeSlices.map((s) =>
        workerList.find((w) => w.workerId === s.workerId)!,
      );
      const execState: { status: 'running' | 'cancelled'; workers: WorkerRegistration[] } = {
        status: 'running',
        workers: assignedWorkers,
      };
      activeExecutions.set(executionId, execState);

      const cancelWorkers = async () => {
        const payload = JSON.stringify({ executionId });
        await Promise.allSettled(
          assignedWorkers.map((w) =>
            fetch(`${w.endpointUrl.replace(/\/+$/, '')}/cancel`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-Crowdly-Signature': signWorkerPayload(payload, options.sharedSecret),
              },
              body: payload,
            }),
          ),
        );
      };

      try {
        const results = await Promise.all(
          activeSlices.map(async (slice) => {
            const worker = workerList.find((w) => w.workerId === slice.workerId)!;
            const payload = JSON.stringify({
              executionId,
              config: {
                url: spec.url,
                method: 'GET',
                headers: {},
                body: null,
                users: slice.assignedUsers,
                rate: slice.assignedRps,
                concurrency: Math.max(1, slice.assignedUsers),
                durationMs: spec.durationMs,
                rampUpMs: 0,
                rampDownMs: 0,
                timeoutMs: 10_000,
                maxRequests: slice.assignedMaxRequests,
                authorized: Boolean(spec.authorized),
                allowPrivate: false,
                environment: 'development',
                mode: 'normal',
              },
            });
            const workerRes = await fetch(`${worker.endpointUrl.replace(/\/+$/, '')}/execute`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-Crowdly-Signature': signWorkerPayload(payload, options.sharedSecret),
              },
              body: payload,
            });
            if (!workerRes.ok) {
              throw new Error(`Worker ${worker.workerId} failed with HTTP ${workerRes.status}`);
            }
            return WorkerResultReportSchema.parse(await workerRes.json());
          }),
        );

        const deduped = new Map<string, WorkerResultReport>();
        for (const r of results) {
          deduped.set(r.workerId, r);
        }
        const regions = aggregateRegionalResults([...deduped.values()]);
        const finalStatus = execState.status === 'cancelled' ? 'cancelled' : 'completed';
        sendJson(res, 200, { executionId, status: finalStatus, workers: deduped.size, regions });
      } catch (err) {
        await cancelWorkers();
        sendJson(res, 502, {
          executionId,
          status: execState.status === 'cancelled' ? 'cancelled' : 'failed',
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        activeExecutions.delete(executionId);
      }
      return;
    }

    const cancelMatch = method === 'POST' ? url.match(/^\/executions\/([^/]+)\/cancel$/) : null;
    if (cancelMatch) {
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
      const execId = cancelMatch[1]!;
      const execState = activeExecutions.get(execId);
      if (!execState) {
        pruneExpiredCancellations();
        if (
          !pendingCancellations.has(execId) &&
          pendingCancellations.size >= MAX_PENDING_CANCELLATIONS
        ) {
          const first = pendingCancellations.keys().next().value;
          if (first !== undefined) pendingCancellations.delete(first);
        }
        pendingCancellations.set(execId, now() + pendingCancelTtlMs);
        sendJson(res, 202, { ok: true, executionId: execId, status: 'cancellation_pending' });
        return;
      }
      execState.status = 'cancelled';
      const cancelPayload = JSON.stringify({ executionId: execId });
      await Promise.allSettled(
        execState.workers.map((w) =>
          fetch(`${w.endpointUrl.replace(/\/+$/, '')}/cancel`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Crowdly-Signature': signWorkerPayload(cancelPayload, options.sharedSecret),
            },
            body: cancelPayload,
          }),
        ),
      );
      sendJson(res, 200, { ok: true, executionId: execId, status: 'cancelled' });
      return;
    }

    if (method === 'POST' && (url === '/register' || url === '/aggregate')) {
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

      if (url === '/register') {
        try {
          const parsed = WorkerRegistrationSchema.parse(JSON.parse(raw));
          if (!workers.has(parsed.workerId) && workers.size >= MAX_REGISTERED_WORKERS) {
            sendJson(res, 429, { error: 'Maximum registered worker capacity reached' });
            return;
          }
          workers.set(parsed.workerId, parsed);
          sendJson(res, 200, { ok: true, workerId: parsed.workerId, region: parsed.region });
        } catch (err) {
          sendJson(res, 400, { error: err instanceof Error ? err.message : 'Invalid payload' });
        }
        return;
      }

      try {
        const parsed = JSON.parse(raw) as { reports?: unknown[] };
        const rawReports = Array.isArray(parsed.reports) ? parsed.reports : [];
        const deduped = new Map<string, WorkerResultReport>();
        for (const item of rawReports) {
          const validated = WorkerResultReportSchema.parse(item);
          deduped.set(validated.workerId, validated);
        }
        const regions = aggregateRegionalResults([...deduped.values()]);
        sendJson(res, 200, { regions });
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : 'Invalid payload' });
      }
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  });

  return new Promise<CoordinatorHandle>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to resolve coordinator listen address'));
        return;
      }
      resolve({
        url: `http://${host}:${addr.port}`,
        port: addr.port,
        getWorkers: () => [...workers.values()],
        close: () =>
          new Promise<void>((resClose, rejClose) => {
            server.close((err) => (err ? rejClose(err) : resClose()));
          }),
      });
    });
  });
}
