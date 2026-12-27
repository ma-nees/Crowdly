import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Command } from 'commander';
import { DEFAULT_CONFIG_FILE } from '../config/file-schema.js';

interface InitOptions {
  force?: boolean;
  output?: string;
}

export function registerInitCommand(program: Command): void {
  program
    .command('init')
    .description('Create a default crowdly.config.json configuration file')
    .option('-f, --force', 'Overwrite an existing configuration file', false)
    .option('-o, --output <path>', 'Output file path', 'crowdly.config.json')
    .action(async (options: InitOptions) => {
      try {
        const targetPath = path.resolve(options.output ?? 'crowdly.config.json');
        if (existsSync(targetPath) && !options.force) {
          console.error(
            `Error: Configuration file "${targetPath}" already exists. Use --force to overwrite.`,
          );
          process.exitCode = 1;
          return;
        }

        await mkdir(path.dirname(targetPath), { recursive: true });
        await writeFile(targetPath, `${JSON.stringify(DEFAULT_CONFIG_FILE, null, 2)}\n`, 'utf8');
        console.log(`Created Crowdly configuration file: ${targetPath}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Error: ${message}`);
        process.exitCode = 1;
      }
    });
}
