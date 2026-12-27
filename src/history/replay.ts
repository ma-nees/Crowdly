import path from 'node:path';
import type { HistoryEntry } from './types.js';

export function getReplayReportDir(reportPath: string): string {
  return path.basename(reportPath).toLowerCase() === 'index.html'
    ? path.dirname(reportPath)
    : reportPath;
}

/**
 * Reconstructs safe, non-sensitive CLI arguments from a stored HistoryEntry.
 * Never includes credentials, headers, request bodies, or historical --authorized flags.
 */
export function buildReplayArgs(entry: HistoryEntry): string[] {
  const args = [
    'test',
    entry.targetUrl,
    '--users',
    String(entry.users),
    '--rate',
    String(entry.rate),
    '--concurrency',
    String(entry.concurrency),
    '--duration',
    `${entry.durationMs}ms`,
    '--ramp-up',
    `${entry.rampUpMs}ms`,
    '--max-requests',
    String(entry.maxRequests),
    '--timeout',
    `${entry.timeoutMs}ms`,
    '--method',
    entry.method,
  ];

  if (entry.reportPath) {
    args.push('--report', getReplayReportDir(entry.reportPath));
  }

  return args;
}

export function formatReplayCommand(entry: HistoryEntry): string {
  const args = buildReplayArgs(entry).map((arg) => (arg.includes(' ') ? `"${arg}"` : arg));
  return `crowdly ${args.join(' ')}`;
}
