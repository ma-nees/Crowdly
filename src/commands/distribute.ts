import type { Command } from 'commander';
import { parseDurationMs } from '../config/schema.js';
import {
  partitionWorkload,
  signWorkerPayload,
  WorkerResultReportSchema,
  type WorkerRegistration,
  type WorkerResultReport,
} from '../distributed/protocol.js';
import { startCoordinatorServer } from '../distributed/server.js';
import { startWorkerServer } from '../distributed/worker.js';

/**
 * Registers `crowdly distribute` subcommands for coordinator, worker, and orchestrated runs.
 */
export function registerDistributeCommand(program: Command): void {
  const distribute = program
    .command('distribute')
    .description('Run distributed HTTP load tests using a coordinator and workers');

  distribute
    .command('coordinator')
    .description('Start an HMAC-authenticated Crowdly coordinator server')
    .option('--host <host>', 'Bind address', '127.0.0.1')
    .option('--port <port>', 'Listen port', '8080')
    .requiredOption('--secret <secret>', 'Shared HMAC secret for worker authentication')
    .action(async (opts: { host: string; port: string; secret: string }) => {
      const handle = await startCoordinatorServer({
        host: opts.host,
        port: Number(opts.port),
        sharedSecret: opts.secret,
      });
      console.log(`Crowdly coordinator listening at ${handle.url}`);
      const shutdown = () => {
        void handle.close().then(() => process.exit(0));
      };
      process.once('SIGINT', shutdown);
      process.once('SIGTERM', shutdown);
    });

  distribute
    .command('worker')
    .description('Start a Crowdly worker server and register with a coordinator')
    .requiredOption('--id <workerId>', 'Unique worker identifier')
    .requiredOption('--region <region>', 'Worker region label')
    .requiredOption('--coordinator <url>', 'Coordinator base URL')
    .requiredOption('--secret <secret>', 'Shared HMAC secret matching coordinator')
    .option('--host <host>', 'Bind address', '127.0.0.1')
    .option('--port <port>', 'Listen port (0 for ephemeral)', '0')
    .option('--max-users <n>', 'Maximum virtual users for this worker', '100')
    .option('--max-rps <n>', 'Maximum RPS for this worker', '500')
    .action(
      async (opts: {
        id: string;
        region: string;
        coordinator: string;
        secret: string;
        host: string;
        port: string;
        maxUsers: string;
        maxRps: string;
      }) => {
        const handle = await startWorkerServer({
          workerId: opts.id,
          region: opts.region,
          host: opts.host,
          port: Number(opts.port),
          maxUsers: Number(opts.maxUsers),
          maxRps: Number(opts.maxRps),
          sharedSecret: opts.secret,
        });
        await handle.registerWith(opts.coordinator.replace(/\/+$/, ''));
        console.log(
          `Crowdly worker "${opts.id}" (${opts.region}) listening at ${handle.url} and registered with ${opts.coordinator}`,
        );
        const shutdown = () => {
          void handle.close().then(() => process.exit(0));
        };
        process.once('SIGINT', shutdown);
        process.once('SIGTERM', shutdown);
      },
    );

  distribute
    .command('run <url>')
    .description('Orchestrate a distributed load test across registered workers')
    .requiredOption('--coordinator <url>', 'Coordinator base URL')
    .requiredOption('--secret <secret>', 'Shared HMAC secret matching coordinator and workers')
    .option('-u, --users <n>', 'Total virtual users', '10')
    .option('-r, --rate <n>', 'Total target RPS', '20')
    .option('-d, --duration <duration>', 'Test duration (e.g. 10s)', '10s')
    .option('--max-requests <n>', 'Total maximum requests', '100')
    .option('--authorized', 'Confirm authorization to test non-localhost targets', false)
    .action(
      async (
        url: string,
        opts: {
          coordinator: string;
          secret: string;
          users: string;
          rate: string;
          duration: string;
          maxRequests: string;
          authorized: boolean;
        },
      ) => {
        const coordUrl = opts.coordinator.replace(/\/+$/, '');
        const listRes = await fetch(`${coordUrl}/workers`);
        if (!listRes.ok) {
          throw new Error(`Failed to fetch workers from coordinator (HTTP ${listRes.status})`);
        }
        const { workers } = (await listRes.json()) as { workers: WorkerRegistration[] };
        if (!workers || workers.length === 0) {
          throw new Error('No workers registered with coordinator.');
        }

        const totalUsers = Number(opts.users);
        const totalRps = Number(opts.rate);
        const totalMaxRequests = Number(opts.maxRequests);
        const durationMs = parseDurationMs(opts.duration);
        const slices = partitionWorkload(workers, totalUsers, totalRps, totalMaxRequests);

        const cancelAll = async () => {
          await Promise.allSettled(
            workers.map((w) => {
              const payload = '{}';
              return fetch(`${w.endpointUrl.replace(/\/+$/, '')}/cancel`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'X-Crowdly-Signature': signWorkerPayload(payload, opts.secret),
                },
                body: payload,
              });
            }),
          );
        };
        process.once('SIGINT', () => {
          void cancelAll();
        });

        const reports: WorkerResultReport[] = await Promise.all(
          slices.map(async (slice) => {
            const worker = workers.find((w) => w.workerId === slice.workerId)!;
            const payload = JSON.stringify({
              config: {
                url,
                method: 'GET',
                headers: {},
                body: null,
                users: slice.assignedUsers,
                rate: slice.assignedRps,
                concurrency: Math.max(1, slice.assignedUsers),
                durationMs,
                rampUpMs: 0,
                rampDownMs: 0,
                timeoutMs: 10_000,
                maxRequests: slice.assignedMaxRequests,
                authorized: opts.authorized,
                allowPrivate: false,
                environment: 'development',
                mode: 'normal',
              },
            });
            const res = await fetch(`${worker.endpointUrl.replace(/\/+$/, '')}/execute`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-Crowdly-Signature': signWorkerPayload(payload, opts.secret),
              },
              body: payload,
            });
            if (!res.ok) {
              throw new Error(`Worker ${worker.workerId} execution failed (HTTP ${res.status})`);
            }
            return WorkerResultReportSchema.parse(await res.json());
          }),
        );

        const aggPayload = JSON.stringify({ reports });
        const aggRes = await fetch(`${coordUrl}/aggregate`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Crowdly-Signature': signWorkerPayload(aggPayload, opts.secret),
          },
          body: aggPayload,
        });
        if (!aggRes.ok) {
          throw new Error(`Coordinator aggregation failed (HTTP ${aggRes.status})`);
        }
        const agg = (await aggRes.json()) as { regions: unknown[] };
        console.log(JSON.stringify({ workers: reports.length, regions: agg.regions }, null, 2));
      },
    );
}
