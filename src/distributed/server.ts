import http from 'node:http';
import {
  aggregateRegionalResults,
  verifyWorkerSignature,
  WorkerRegistrationSchema,
  WorkerResultReportSchema,
  type WorkerRegistration,
  type WorkerResultReport,
} from './protocol.js';

export interface CoordinatorServerOptions {
  port?: number;
  host?: string;
  sharedSecret: string;
}

export interface CoordinatorHandle {
  url: string;
  port: number;
  getWorkers: () => WorkerRegistration[];
  close: () => Promise<void>;
}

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
 * Starts a lightweight, HMAC-authenticated HTTP coordinator for distributed Crowdly workers.
 */
export function startCoordinatorServer(
  options: CoordinatorServerOptions,
): Promise<CoordinatorHandle> {
  const workers = new Map<string, WorkerRegistration>();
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
