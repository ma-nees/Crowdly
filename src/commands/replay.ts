import type { Command } from 'commander';
import { buildReplayArgs, formatReplayCommand } from '../history/replay.js';
import { readHistory } from '../history/storage.js';

interface ReplayOptions {
  dryRun?: boolean;
  execute?: boolean;
}

export function registerReplayCommand(program: Command): void {
  program
    .command('replay')
    .description('Reconstruct and optionally re-run a previous load test from history')
    .argument('[id]', 'History entry ID (defaults to the most recent run)')
    .option('--dry-run', 'Print the reconstructed command without executing it', false)
    .option('--execute', 'Explicitly confirm execution of the reconstructed test', false)
    .action(async (id: string | undefined, options: ReplayOptions) => {
      try {
        const history = await readHistory();
        if (history.entries.length === 0) {
          console.error('Error: No test runs found in history.');
          process.exitCode = 1;
          return;
        }

        const entry = id ? history.entries.find((e) => e.id === id) : history.entries[0];
        if (!entry) {
          console.error(`Error: History entry "${id}" not found.`);
          process.exitCode = 1;
          return;
        }

        const cmdString = formatReplayCommand(entry);
        console.log(`Reconstructed command:\n  ${cmdString}`);

        if (entry.hadSensitiveHeaders) {
          console.log(
            'Note: The original run included custom headers or a request body, which are not stored in history. Provide them manually if needed.',
          );
        }

        if (options.dryRun || !options.execute) {
          if (!options.dryRun) {
            console.log('Pass --execute to run this command, or --dry-run to only preview it.');
          }
          return;
        }

        const args = buildReplayArgs(entry);
        await program.parseAsync(['node', 'crowdly', ...args]);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Error: ${message}`);
        process.exitCode = 1;
      }
    });
}
