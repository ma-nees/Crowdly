import { randomUUID } from 'node:crypto';
import type { LoadTestResult } from '../engine/engine.js';
import { redactUrl } from '../reports/serializers.js';
import { appendHistoryEntry } from './storage.js';
import type { HistoryEntry } from './types.js';

export async function recordTestRun(
  result: LoadTestResult,
  options?: { reportPath?: string; historyPath?: string; sensitiveQueryParams?: Iterable<string> },
): Promise<HistoryEntry> {
  const entry: HistoryEntry = {
    id: randomUUID().slice(0, 8),
    timestamp: new Date().toISOString(),
    targetUrl: redactUrl(result.config.url, options?.sensitiveQueryParams),
    method: result.config.method,
    users: result.config.users,
    rate: result.config.rate,
    concurrency: result.config.concurrency,
    durationMs: result.config.durationMs,
    rampUpMs: result.config.rampUpMs,
    maxRequests: result.config.maxRequests,
    timeoutMs: result.config.timeoutMs,
    authorized: result.config.authorized,
    totalRequests: result.metrics.totalRequests,
    successfulRequests: result.metrics.successfulRequests,
    failedRequests: result.metrics.failedRequests,
    elapsedMs: result.metrics.elapsedMs,
    terminationReason: result.terminationReason,
    reportPath: options?.reportPath,
    hadSensitiveHeaders:
      Object.keys(result.config.headers).length > 0 || result.config.body !== undefined,
  };

  await appendHistoryEntry(entry, options?.historyPath);
  return entry;
}
