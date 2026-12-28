import type { Command } from 'commander';
import { parseDurationMs } from '../config/schema.js';
import { signWorkerPayload } from '../distributed/protocol.js';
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
        const totalUsers = Number(opts.users);
        const totalRps = Number(opts.rate);
        const totalMaxRequests = Number(opts.maxRequests);
        const durationMs = parseDurationMs(opts.duration);

        const execPayload = JSON.stringify({
          url,
          users: totalUsers,
          rate: totalRps,
          durationMs,
          maxRequests: totalMaxRequests,
          authorized: opts.authorized,
        });
        const execRes = await fetch(`${coordUrl}/executions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Crowdly-Signature': signWorkerPayload(execPayload, opts.secret),
          },
          body: execPayload,
        });
        if (!execRes.ok) {
          throw new Error(`Coordinator execution failed (HTTP ${execRes.status})`);
        }
        const summary = (await execRes.json()) as {
          executionId: string;
          status: string;
          workers: number;
          regions: unknown[];
        };
        console.log(JSON.stringify(summary, null, 2));
      },
    );
}
