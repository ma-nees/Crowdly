import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import {
  HISTORY_SCHEMA_VERSION,
  HistoryFileSchema,
  MAX_HISTORY_ENTRIES,
  type HistoryEntry,
  type HistoryFile,
} from './types.js';

export function getDefaultHistoryPath(): string {
  if (process.env.CROWDLY_HISTORY_PATH) {
    return path.resolve(process.env.CROWDLY_HISTORY_PATH);
  }
  return path.join(homedir(), '.crowdly', 'history.json');
}

/**
 * Reads and validates the history file.
 * Returns an empty history if the file does not exist.
 * Throws an actionable error if the file is corrupted, unsupported, or structurally invalid.
 */
export async function readHistory(historyPath = getDefaultHistoryPath()): Promise<HistoryFile> {
  if (!existsSync(historyPath)) {
    return { version: HISTORY_SCHEMA_VERSION, entries: [] };
  }

  let raw: string;
  try {
    raw = await readFile(historyPath, 'utf8');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Unable to read history file "${historyPath}": ${msg}`, { cause: err });
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `History file "${historyPath}" contains corrupted JSON (${msg}). Refusing to overwrite; inspect or remove the file manually.`,
      { cause: err },
    );
  }

  const result = HistoryFileSchema.safeParse(parsedJson);
  if (!result.success) {
    throw new Error(
      `History file "${historyPath}" has an unsupported version or invalid structure. Refusing to overwrite; inspect or remove the file manually.`,
    );
  }

  return result.data;
}

export async function appendHistoryEntry(
  entry: HistoryEntry,
  historyPath = getDefaultHistoryPath(),
): Promise<void> {
  const current = await readHistory(historyPath);
  const updated: HistoryFile = {
    version: HISTORY_SCHEMA_VERSION,
    entries: [entry, ...current.entries].slice(0, MAX_HISTORY_ENTRIES),
  };

  const dir = path.dirname(historyPath);
  await mkdir(dir, { recursive: true });
  const tempPath = `${historyPath}.tmp-${randomUUID().slice(0, 8)}`;

  try {
    await writeFile(tempPath, JSON.stringify(updated, null, 2), 'utf8');
    await rename(tempPath, historyPath);
  } catch (err) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw err;
  }
}
