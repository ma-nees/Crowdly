import type { HttpMethod } from '../config/schema.js';
import type { TerminationReason } from '../engine/engine.js';

export const HISTORY_SCHEMA_VERSION = 1 as const;
export const MAX_HISTORY_ENTRIES = 50;

export interface HistoryEntry {
  id: string;
  timestamp: string;
  targetUrl: string;
  method: HttpMethod;
  users: number;
  rate: number;
  concurrency: number;
  durationMs: number;
  rampUpMs: number;
  maxRequests: number;
  timeoutMs: number;
  authorized: boolean;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  elapsedMs: number;
  terminationReason: TerminationReason;
  reportPath?: string;
  hadSensitiveHeaders: boolean;
}

export interface HistoryFile {
  version: typeof HISTORY_SCHEMA_VERSION;
  entries: HistoryEntry[];
}
