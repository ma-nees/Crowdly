import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ZodError } from 'zod';
import { redactUrl } from '../reports/serializers.js';
import { redactHeaders } from '../safety/validation.js';
import { CrowdlyConfigFileSchema, type CrowdlyConfigFile } from './file-schema.js';

export interface LoadedConfig {
  filePath: string;
  config: CrowdlyConfigFile;
}

/**
 * Formats a ZodError into clear, field-path-annotated validation messages.
 */
export function formatConfigValidationError(error: ZodError): string {
  return error.issues
    .map((issue) => {
      const fieldPath = issue.path.length > 0 ? issue.path.join('.') : '(root)';
      return `  - ${fieldPath}: ${issue.message}`;
    })
    .join('\n');
}

/**
 * Loads, validates, and resolves relative paths in a crowdly.config.json file.
 */
export async function loadConfigFile(configPath: string): Promise<LoadedConfig> {
  const resolvedPath = path.resolve(configPath);
  const configDir = path.dirname(resolvedPath);

  let rawText: string;
  try {
    rawText = await readFile(resolvedPath, 'utf8');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Unable to read configuration file "${resolvedPath}": ${msg}`, { cause: err });
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Invalid JSON in configuration file "${resolvedPath}": ${msg}`, { cause: err });
  }

  const result = CrowdlyConfigFileSchema.safeParse(parsedJson);
  if (!result.success) {
    throw new Error(
      `Configuration validation failed for "${resolvedPath}":\n${formatConfigValidationError(result.error)}`,
    );
  }

  const config = result.data;
  if (config.report.output) {
    config.report.output = path.resolve(configDir, config.report.output);
  }
  if (config.target.payloadFile) {
    config.target.payloadFile = path.resolve(configDir, config.target.payloadFile);
  }

  return { filePath: resolvedPath, config };
}

/**
 * Returns a redacted copy of a CrowdlyConfigFile safe for terminal display.
 */
export function redactConfigFile(config: CrowdlyConfigFile): CrowdlyConfigFile {
  return {
    ...config,
    target: {
      ...config.target,
      url: redactUrl(config.target.url),
      headers: redactHeaders(config.target.headers),
      body: config.target.body !== undefined && config.target.body !== null ? '[REDACTED]' : null,
    },
  };
}
