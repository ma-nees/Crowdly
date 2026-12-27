import { Command } from 'commander';
import { createRequire } from 'node:module';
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

  registerTestCommand(program);

  return program;
}
