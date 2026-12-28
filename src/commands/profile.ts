import type { Command } from 'commander';
import { DEFAULT_CONFIG_FILE } from '../config/file-schema.js';
import { loadConfigFile } from '../config/loader.js';
import { deleteProfile, listProfiles, loadProfile, saveProfile } from '../config/profiles.js';
import { HttpMethodSchema } from '../config/schema.js';

interface SaveProfileOptions {
  config?: string;
  url?: string;
  method?: string;
  force?: boolean;
}

export function registerProfileCommand(program: Command): void {
  const profileCmd = program
    .command('profile')
    .description('Manage named Crowdly test configuration profiles');

  profileCmd
    .command('save')
    .description('Save a configuration or target URL under a named profile (secrets redacted)')
    .argument('<name>', 'Profile name (alphanumeric, dot, underscore, hyphen)')
    .option('--config <path>', 'Load configuration from crowdly.config.json')
    .option('--url <url>', 'Target URL when creating a profile directly')
    .option('-m, --method <method>', 'HTTP method', 'GET')
    .option('-f, --force', 'Overwrite an existing profile', false)
    .action(async (name: string, options: SaveProfileOptions) => {
      try {
        let config = DEFAULT_CONFIG_FILE;
        if (options.config) {
          config = (await loadConfigFile(options.config)).config;
        } else if (options.url) {
          config = {
            ...DEFAULT_CONFIG_FILE,
            name,
            target: {
              ...DEFAULT_CONFIG_FILE.target,
              url: options.url,
              method: HttpMethodSchema.parse((options.method ?? 'GET').toUpperCase()),
            },
          };
        }

        const saved = await saveProfile(name, config, { force: options.force });
        console.log(`Saved profile "${name}" to ${saved.filePath}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Error: ${message}`);
        process.exitCode = 1;
      }
    });

  profileCmd
    .command('list')
    .description('List available saved configuration profiles')
    .action(async () => {
      try {
        const profiles = await listProfiles();
        if (profiles.length === 0) {
          console.log('No saved profiles found.');
          return;
        }
        for (const p of profiles) {
          console.log(`${p.name.padEnd(20)} ${p.mode.padEnd(10)} ${p.targetUrl}`);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Error: ${message}`);
        process.exitCode = 1;
      }
    });

  profileCmd
    .command('show')
    .description('Display a saved configuration profile')
    .argument('<name>', 'Profile name')
    .action(async (name: string) => {
      try {
        const { config } = await loadProfile(name);
        console.log(JSON.stringify(config, null, 2));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Error: ${message}`);
        process.exitCode = 1;
      }
    });

  profileCmd
    .command('delete')
    .description('Delete a saved configuration profile')
    .argument('<name>', 'Profile name')
    .action(async (name: string) => {
      try {
        const deletedPath = await deleteProfile(name);
        console.log(`Deleted profile "${name}" (${deletedPath})`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Error: ${message}`);
        process.exitCode = 1;
      }
    });
}
