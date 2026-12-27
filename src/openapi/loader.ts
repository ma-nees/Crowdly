import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';
import { isRemoteRef } from './ref-resolver.js';
import { validateRootStructure } from './validator.js';

export interface LoadedOpenApiSpec {
  filePath: string;
  baseDir: string;
  document: Record<string, unknown>;
}

const SUPPORTED_OPENAPI_VERSION = /^3\.(0|1)\.\d+$/;

/**
 * Loads and validates basic structure and version of a local OpenAPI 3.0.x or 3.1.x JSON/YAML file.
 */
export async function loadOpenApiSpec(specPath: string): Promise<LoadedOpenApiSpec> {
  if (isRemoteRef(specPath)) {
    throw new Error(
      `Remote specification "${specPath}" is not supported. Please provide a local OpenAPI file path.`,
    );
  }

  const resolvedPath = path.resolve(specPath);
  const baseDir = path.dirname(resolvedPath);

  let raw: string;
  try {
    raw = await readFile(resolvedPath, 'utf8');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Unable to read OpenAPI specification "${resolvedPath}": ${msg}`, {
      cause: err,
    });
  }

  let parsed: unknown;
  const ext = path.extname(resolvedPath).toLowerCase();
  try {
    if (ext === '.json') {
      parsed = JSON.parse(raw);
    } else if (ext === '.yaml' || ext === '.yml') {
      parsed = parseYaml(raw, { maxAliasCount: 50 });
    } else {
      // Fallback: try JSON first, then YAML
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = parseYaml(raw, { maxAliasCount: 50 });
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to parse OpenAPI specification "${resolvedPath}": ${msg}`, {
      cause: err,
    });
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`OpenAPI specification "${resolvedPath}" must be a JSON/YAML object.`);
  }

  const doc = parsed as Record<string, unknown>;

  if (typeof doc.swagger === 'string') {
    throw new Error(
      `Unsupported Swagger/OpenAPI version "${doc.swagger}". Crowdly supports OpenAPI 3.0.x and 3.1.x.`,
    );
  }

  if (typeof doc.openapi !== 'string' || !SUPPORTED_OPENAPI_VERSION.test(doc.openapi)) {
    throw new Error(
      `Unsupported or missing OpenAPI version "${String(doc.openapi)}". Crowdly supports OpenAPI 3.0.x and 3.1.x.`,
    );
  }

  const info = doc.info;
  if (info === null || typeof info !== 'object' || Array.isArray(info)) {
    throw new Error('OpenAPI specification is missing a valid "info" object.');
  }

  const infoObj = info as Record<string, unknown>;
  if (typeof infoObj.title !== 'string' || infoObj.title.trim().length === 0) {
    throw new Error('OpenAPI specification "info.title" must be a non-empty string.');
  }
  if (typeof infoObj.version !== 'string' || infoObj.version.trim().length === 0) {
    throw new Error('OpenAPI specification "info.version" must be a non-empty string.');
  }

  if (
    doc.paths !== undefined &&
    (doc.paths === null || typeof doc.paths !== 'object' || Array.isArray(doc.paths))
  ) {
    throw new Error('OpenAPI specification "paths" must be an object when provided.');
  }

  validateRootStructure(doc, resolvedPath);

  return { filePath: resolvedPath, baseDir, document: doc };
}
