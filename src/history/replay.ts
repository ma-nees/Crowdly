import path from 'node:path';
import type { HistoryEntry } from './types.js';

export type ReplayShell = 'posix' | 'powershell' | 'cmd';

export function getReplayReportDir(reportPath: string): string {
  return path.basename(reportPath).toLowerCase() === 'index.html'
    ? path.dirname(reportPath)
    : reportPath;
}

/**
 * Reconstructs safe, non-sensitive CLI arguments from a stored HistoryEntry.
 * Never includes credentials, headers, request bodies, or historical --authorized flags.
 */
export function buildReplayArgs(entry: HistoryEntry, reportDirOverride?: string): string[] {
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

  if (reportDirOverride) {
    args.push('--report', reportDirOverride);
  } else if (entry.reportPath) {
    args.push('--report', getReplayReportDir(entry.reportPath));
  }

  return args;
}

export function quoteShellArg(arg: string, shell: ReplayShell): string {
  if (shell === 'posix') {
    return /[\s"'$&\\|;<>()!%]/.test(arg) ? `'${arg.replace(/'/g, "'\\''")}'` : arg;
  }
  if (shell === 'powershell') {
    return /[\s"'$&\\|;<>()!%`]/.test(arg) ? `'${arg.replace(/'/g, "''")}'` : arg;
  }
  // Windows CMD
  if (/[\s"'$&\\|;<>()!%^]/.test(arg)) {
    const escaped = arg.replace(/"/g, '""').replace(/%/g, '%%');
    return `"${escaped}"`;
  }
  return arg;
}

export function formatReplayCommand(
  entry: HistoryEntry,
  reportDirOverride?: string,
  shell: ReplayShell = 'posix',
): string {
  const args = buildReplayArgs(entry, reportDirOverride).map((arg) => quoteShellArg(arg, shell));
  return `crowdly ${args.join(' ')}`;
}
