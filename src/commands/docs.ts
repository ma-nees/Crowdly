import type { Command } from 'commander';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export interface DocTopic {
  topic: string;
  fileName: string;
  filePath: string;
}

/**
 * Resolves the bundled Crowdly docs directory relative to the compiled or source file.
 */
export function resolveDocsDir(): string {
  const bundled = resolve(__dirname, '..', '..', 'docs');
  if (existsSync(bundled)) {
    return bundled;
  }
  const cwdDocs = resolve(process.cwd(), 'docs');
  if (existsSync(cwdDocs)) {
    return cwdDocs;
  }
  return bundled;
}

/**
 * Lists available offline Markdown documentation topics.
 */
export function listDocTopics(docsDir: string = resolveDocsDir()): DocTopic[] {
  if (!existsSync(docsDir)) {
    return [];
  }
  return readdirSync(docsDir)
    .filter((file) => file.endsWith('.md'))
    .sort((a, b) => a.localeCompare(b))
    .map((fileName) => ({
      topic: fileName.replace(/\.md$/, ''),
      fileName,
      filePath: join(docsDir, fileName),
    }));
}

/**
 * Registers the `crowdly docs` command for offline help and documentation lookup.
 */
export function registerDocsCommand(program: Command): void {
  program
    .command('docs [topic]')
    .description('Browse offline Crowdly documentation topics')
    .option('-l, --list', 'List available documentation topics')
    .option('--path', 'Print the resolved path to the docs directory or topic file')
    .action((topic: string | undefined, opts: { list?: boolean; path?: boolean }) => {
      const docsDir = resolveDocsDir();
      const topics = listDocTopics(docsDir);

      if (topics.length === 0) {
        console.error(`No offline documentation found at ${docsDir}`);
        process.exitCode = 1;
        return;
      }

      if (opts.list || !topic) {
        if (opts.path) {
          console.log(docsDir);
          return;
        }
        console.log('Available Crowdly documentation topics:');
        for (const entry of topics) {
          console.log(`  - ${entry.topic}`);
        }
        console.log(
          '\nRun `crowdly docs <topic>` to view a topic (for example: `crowdly docs cli-reference`).',
        );
        return;
      }

      const normalized = topic.trim().toLowerCase().replace(/\.md$/, '');
      const match = topics.find((entry) => entry.topic.toLowerCase() === normalized);
      if (!match) {
        console.error(`Unknown documentation topic: "${topic}".`);
        console.error(`Available topics: ${topics.map((entry) => entry.topic).join(', ')}`);
        process.exitCode = 1;
        return;
      }

      if (opts.path) {
        console.log(match.filePath);
        return;
      }

      console.log(readFileSync(match.filePath, 'utf8'));
    });
}
