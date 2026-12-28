import { Command } from 'commander';
import { createRequire } from 'node:module';
import { registerAnalyzeCommand } from '../commands/analyze.js';
import { registerConfigCommand } from '../commands/config.js';
import { registerDistributeCommand } from '../commands/distribute.js';
import { registerDocsCommand } from '../commands/docs.js';
import { registerHistoryCommand } from '../commands/history.js';
import { registerInitCommand } from '../commands/init.js';
import { registerOpenApiCommand } from '../commands/openapi.js';
import { registerProfileCommand } from '../commands/profile.js';
import { registerReplayCommand } from '../commands/replay.js';
import { registerTestCommand } from '../commands/test.js';

const require = createRequire(import.meta.url);
const pkg = require('../../package.json') as { version: string; description: string };

/**
 * Creates and configures the root Crowdly CLI program.
 */
export function createProgram(): Command {
  const program = new Command();

  program
    .name('crowdly')
    .description(pkg.description)
    .version(pkg.version, '-v, --version', 'Display the current version of Crowdly');

  registerInitCommand(program);
  registerTestCommand(program);
  registerConfigCommand(program);
  registerHistoryCommand(program);
  registerReplayCommand(program);
  registerOpenApiCommand(program);
  registerProfileCommand(program);
  registerDocsCommand(program);
  registerAnalyzeCommand(program);
  registerDistributeCommand(program);

  return program;
}
