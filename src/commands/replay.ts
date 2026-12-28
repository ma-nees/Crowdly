import { existsSync } from 'node:fs';
import type { Command } from 'commander';
import { copyToClipboard } from '../history/clipboard.js';
import {
  buildReplayArgs,
  formatReplayCommand,
  getReplayReportDir,
  type ReplayShell,
} from '../history/replay.js';
import { readHistory } from '../history/storage.js';
import { redactUrl } from '../reports/serializers.js';
import { isLocalhostTarget } from '../safety/validation.js';

interface ReplayOptions {
  dryRun?: boolean;
  execute?: boolean;
  authorized?: boolean;
  report?: string;
  shell?: string;
  copy?: boolean;
}

export function registerReplayCommand(program: Command): void {
  program
    .command('replay')
    .description('Reconstruct and optionally re-run a previous load test from history')
    .argument('[id]', 'History entry ID (defaults to the most recent run)')
    .option('--dry-run', 'Print the reconstructed command without executing it', false)
    .option('--execute', 'Explicitly confirm execution of the reconstructed test', false)
    .option(
      '--authorized',
      'Freshly confirm you own or are authorized to test a non-localhost target',
      false,
    )
    .option('--report <dir>', 'Specify a fresh report output directory for the replayed run')
    .option(
      '--shell <shell>',
      'Target shell for command formatting (posix, powershell, cmd)',
      'posix',
    )
    .option('--copy', 'Copy reconstructed command to the system clipboard', false)
    .action(async (id: string | undefined, options: ReplayOptions) => {
      try {
        const rawShell = (options.shell ?? 'posix').toLowerCase();
        if (rawShell !== 'posix' && rawShell !== 'powershell' && rawShell !== 'cmd') {
          console.error(
            `Error: Unsupported shell "${options.shell}". Expected posix, powershell, or cmd.`,
          );
          process.exitCode = 1;
          return;
        }
        const shell: ReplayShell = rawShell;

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

        const safeEntry = {
          ...entry,
          targetUrl: redactUrl(entry.targetUrl),
        };

        const cmdString = formatReplayCommand(safeEntry, options.report, shell);
        console.log(`Reconstructed command (${shell}):\n  ${cmdString}`);

        if (options.copy) {
          const clip = copyToClipboard(cmdString);
          console.log(
            clip.copied
              ? `Copied command to clipboard (${clip.tool}).`
              : `Clipboard unavailable: ${clip.reason}`,
          );
        }

        if (entry.hadSensitiveHeaders) {
          console.log(
            'Note: The original run included custom headers or a request body, which are not stored in history. Provide them manually if needed.',
          );
        }

        const needsAuth = !isLocalhostTarget(entry.targetUrl);
        if (needsAuth) {
          console.log(
            'Note: Target is a non-localhost endpoint. Fresh authorization (--authorized) is required to execute.',
          );
        }

        if (entry.reportPath) {
          const reportDir = getReplayReportDir(entry.reportPath);
          if (existsSync(reportDir)) {
            console.log(
              `Note: Report directory "${reportDir}" already exists and will not be overwritten automatically.`,
            );
          }
        }

        if (options.dryRun || !options.execute) {
          if (!options.dryRun) {
            console.log('Pass --execute to run this command, or --dry-run to only preview it.');
          }
          return;
        }

        const args = buildReplayArgs(entry, options.report);
        if (options.authorized) {
          args.push('--authorized');
        }
        await program.parseAsync(['node', 'crowdly', ...args]);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Error: ${message}`);
        process.exitCode = 1;
      }
    });
}
