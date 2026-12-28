import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { CrowdlyConfigFileSchema, type CrowdlyConfigFile } from './file-schema.js';
import { formatConfigValidationError, redactConfigFile } from './loader.js';

export interface ExportConfigOptions {
  force?: boolean;
  includeSecrets?: boolean;
}

/**
 * Validates and exports a CrowdlyConfigFile to a standalone JSON file,
 * excluding secrets by default and refusing overwrites unless force is true.
 */
export async function exportConfigFile(
  config: CrowdlyConfigFile,
  outputPath: string,
  options?: ExportConfigOptions,
): Promise<{ filePath: string; config: CrowdlyConfigFile }> {
  const resolved = path.resolve(outputPath);
  if (existsSync(resolved) && !options?.force) {
    throw new Error(`Export file "${resolved}" already exists. Pass --force to overwrite.`);
  }

  const validated = CrowdlyConfigFileSchema.safeParse(config);
  if (!validated.success) {
    throw new Error(
      `Cannot export invalid configuration:\n${formatConfigValidationError(validated.error)}`,
    );
  }

  const safeConfig = options?.includeSecrets ? validated.data : redactConfigFile(validated.data);
  await mkdir(path.dirname(resolved), { recursive: true });
  await writeFile(resolved, `${JSON.stringify(safeConfig, null, 2)}\n`, 'utf8');

  return { filePath: resolved, config: safeConfig };
}
