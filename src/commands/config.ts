import type { Command } from 'commander';
import { loadConfigFile, redactConfigFile } from '../config/loader.js';

export function registerConfigCommand(program: Command): void {
  const configCmd = program
    .command('config')
    .description('Validate and inspect Crowdly configuration files');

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
}
