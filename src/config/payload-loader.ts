import { stat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { SAFETY_LIMITS } from './defaults.js';

export interface LoadedPayload {
  body: unknown;
  contentType: string;
  filePath: string;
  bytes: number;
}

const SUPPORTED_EXTENSIONS = new Set(['.json', '.txt', '.form', '.urlencoded']);

/**
 * Safely loads an external request payload file (.json, .txt, .form, .urlencoded)
 * with file-size limits and clear validation errors.
 */
export async function loadPayloadFile(
  filePath: string,
  baseDir: string = process.cwd(),
): Promise<LoadedPayload> {
  const resolved = path.isAbsolute(filePath) ? filePath : path.resolve(baseDir, filePath);
  const ext = path.extname(resolved).toLowerCase();

  if (!SUPPORTED_EXTENSIONS.has(ext)) {
    throw new Error(
      `Unsupported payload file extension "${ext || '(none)'}" for "${resolved}". Supported extensions: .json, .txt, .form, .urlencoded.`,
    );
  }

  let fileStat;
  try {
    fileStat = await stat(resolved);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Cannot access payload file "${resolved}": ${msg}`, { cause: err });
  }

  if (!fileStat.isFile()) {
    throw new Error(`Payload path "${resolved}" is not a regular file.`);
  }

  if (fileStat.size > SAFETY_LIMITS.maxPayloadBytes) {
    throw new Error(
      `Payload file "${resolved}" (${fileStat.size} bytes) exceeds maximum allowed size of ${SAFETY_LIMITS.maxPayloadBytes} bytes.`,
    );
  }

  const raw = await readFile(resolved, 'utf8');

  if (ext === '.json') {
    try {
      const parsed: unknown = JSON.parse(raw);
      return {
        body: parsed,
        contentType: 'application/json',
        filePath: resolved,
        bytes: fileStat.size,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Invalid JSON in payload file "${resolved}": ${msg}`, { cause: err });
    }
  }

  if (ext === '.form' || ext === '.urlencoded') {
    const params = new URLSearchParams(raw.trim());
    return {
      body: params.toString(),
      contentType: 'application/x-www-form-urlencoded',
      filePath: resolved,
      bytes: fileStat.size,
    };
  }

  return {
    body: raw,
    contentType: 'text/plain; charset=utf-8',
    filePath: resolved,
    bytes: fileStat.size,
  };
}
