import type { Command } from 'commander';
import { exportConfigFile } from '../config/exporter.js';
import { loadConfigFile, redactConfigFile } from '../config/loader.js';
import { loadProfile } from '../config/profiles.js';
import { buildCommandFromConfig, copyToClipboard } from '../history/clipboard.js';
import type { ReplayShell } from '../history/replay.js';

export function registerConfigCommand(program: Command): void {
  const configCmd = program
    .command('config')
    .description('Validate, inspect, and export Crowdly configuration files');

  configCmd
    .command('validate')
    .description('Validate a crowdly.config.json file')
    .argument('[path]', 'Path to configuration file', 'crowdly.config.json')
    .action(async (configPath: string) => {
      try {
        const loaded = await loadConfigFile(configPath);
        console.log(`Configuration is valid: ${loaded.filePath}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Error: ${message}`);
        process.exitCode = 1;
      }
    });

  configCmd
    .command('show')
    .description('Display a configuration file with sensitive values redacted')
    .argument('[path]', 'Path to configuration file', 'crowdly.config.json')
    .action(async (configPath: string) => {
      try {
        const loaded = await loadConfigFile(configPath);
        const safeConfig = redactConfigFile(loaded.config);
        console.log(JSON.stringify(safeConfig, null, 2));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Error: ${message}`);
        process.exitCode = 1;
      }
    });

  configCmd
    .command('export')
    .description('Export a validated, secret-free configuration to a standalone JSON file')
    .argument('<output>', 'Output JSON file path')
    .option('--config <path>', 'Source crowdly.config.json path', 'crowdly.config.json')
    .option('--profile <name>', 'Export from a saved profile name')
    .option('-f, --force', 'Overwrite existing export file', false)
    .action(
      async (output: string, options: { config?: string; profile?: string; force?: boolean }) => {
        try {
          const sourceConfig = options.profile
            ? (await loadProfile(options.profile)).config
            : (await loadConfigFile(options.config ?? 'crowdly.config.json')).config;
          const exported = await exportConfigFile(sourceConfig, output, { force: options.force });
          console.log(`Exported configuration to ${exported.filePath}`);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          console.error(`Error: ${message}`);
          process.exitCode = 1;
        }
      },
    );

  configCmd
    .command('command')
    .description('Generate a reproducible, secret-free CLI command from a configuration file')
    .argument('[path]', 'Path to configuration file', 'crowdly.config.json')
    .option('--shell <shell>', 'Target shell format (posix, powershell, cmd)', 'posix')
    .option('--copy', 'Copy generated command to the system clipboard', false)
    .action(async (configPath: string, options: { shell?: string; copy?: boolean }) => {
      try {
        const rawShell = (options.shell ?? 'posix').toLowerCase();
        if (rawShell !== 'posix' && rawShell !== 'powershell' && rawShell !== 'cmd') {
          throw new Error(
            `Unsupported shell "${options.shell}". Expected posix, powershell, or cmd.`,
          );
        }
        const loaded = await loadConfigFile(configPath);
        const cmdText = buildCommandFromConfig(loaded.config, rawShell as ReplayShell);
        console.log(cmdText);
        if (options.copy) {
          const clip = copyToClipboard(cmdText);
          console.log(
            clip.copied
              ? `Copied to clipboard using ${clip.tool}.`
              : `Clipboard unavailable: ${clip.reason}`,
          );
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Error: ${message}`);
        process.exitCode = 1;
      }
    });
}
