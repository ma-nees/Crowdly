import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import {
  HISTORY_SCHEMA_VERSION,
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

export async function readHistory(historyPath = getDefaultHistoryPath()): Promise<HistoryFile> {
  if (!existsSync(historyPath)) {
    return { version: HISTORY_SCHEMA_VERSION, entries: [] };
  }

  try {
    const raw = await readFile(historyPath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<HistoryFile>;
    if (parsed.version !== HISTORY_SCHEMA_VERSION || !Array.isArray(parsed.entries)) {
      return { version: HISTORY_SCHEMA_VERSION, entries: [] };
    }
    return {
      version: HISTORY_SCHEMA_VERSION,
      entries: parsed.entries,
    };
  } catch {
    // Gracefully recover from corrupted history files
    return { version: HISTORY_SCHEMA_VERSION, entries: [] };
  }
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
