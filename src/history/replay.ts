import type { HistoryEntry } from './types.js';

/**
 * Reconstructs safe, non-sensitive CLI arguments from a stored HistoryEntry.
 * Never includes credentials, headers, or request bodies.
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

  if (entry.authorized) {
    args.push('--authorized');
  }
  if (entry.reportPath) {
    args.push('--report');
  }

  return args;
}

export function formatReplayCommand(entry: HistoryEntry): string {
  const args = buildReplayArgs(entry).map((arg) => (arg.includes(' ') ? `"${arg}"` : arg));
  return `crowdly ${args.join(' ')}`;
}
