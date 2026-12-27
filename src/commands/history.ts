import type { Command } from 'commander';
import { readHistory } from '../history/storage.js';
import { redactUrl } from '../reports/serializers.js';

interface HistoryOptions {
  limit?: string;
}

export function registerHistoryCommand(program: Command): void {
  program
    .command('history')
    .description('Show recent Crowdly load test runs')
    .option('-l, --limit <number>', 'Maximum number of runs to display', '10')
    .action(async (options: HistoryOptions) => {
      try {
        const limit = Math.max(1, Number(options.limit ?? 10) || 10);
        const history = await readHistory();
        const entries = history.entries.slice(0, limit);

        if (entries.length === 0) {
          console.log('No Crowdly test runs recorded yet.');
          return;
        }

        console.log(
          'ID        Timestamp                 Method  Requests  Success%  Duration  Target',
        );
        for (const entry of entries) {
          const successPct =
            entry.totalRequests > 0
              ? `${((entry.successfulRequests / entry.totalRequests) * 100).toFixed(1)}%`
              : '0.0%';
          const dur = `${(entry.elapsedMs / 1_000).toFixed(2)}s`;
          console.log(
            `${entry.id.padEnd(10)}${entry.timestamp.padEnd(26)}${entry.method.padEnd(8)}${String(entry.totalRequests).padEnd(10)}${successPct.padEnd(10)}${dur.padEnd(10)}${redactUrl(entry.targetUrl)}`,
          );
          if (entry.reportPath) {
            console.log(`          Report: ${entry.reportPath}`);
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Error: ${message}`);
        process.exitCode = 1;
      }
    });
}
