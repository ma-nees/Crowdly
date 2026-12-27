import path from 'node:path';
import type { HistoryEntry } from './types.js';

export type ReplayShell = 'posix' | 'powershell' | 'cmd';

const SAFE_UNQUOTED_TOKEN = /^[A-Za-z0-9_./:=,@+-]+$/;
// Characters that cannot be represented safely as an interactive cmd.exe copy-paste argument:
// - % triggers environment-variable expansion even inside double quotes in interactive cmd.exe
// - ! triggers delayed expansion when cmd /V:ON is active
// - " interacts with cmd.exe quote-state parsing and can break out into command execution
// - control characters (\r, \n, \0, etc.) break single-line command boundaries
const UNSAFE_CMD_CHARS = /[%!"\p{Cc}]/u;

export class UnsupportedCmdArgumentError extends Error {
  constructor(reason: string) {
    super(
      `Cannot safely represent this replay argument for interactive Windows CMD (${reason}). ` +
        'Use --shell powershell or --shell posix instead.',
    );
    this.name = 'UnsupportedCmdArgumentError';
  }
}

export class UnsupportedPowerShellArgumentError extends Error {
  constructor(reason: string) {
    super(
      `Cannot safely represent this replay argument for Windows PowerShell 5.1 (${reason}). ` +
        'Use PowerShell 7.3+, --shell posix, or remove the trailing backslash/quotes.',
    );
    this.name = 'UnsupportedPowerShellArgumentError';
  }
}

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

/**
 * Quotes a single argument for the target shell.
 *
 * - posix: single-quoted string with `'` escaped as `'\''`. Every other character is literal.
 * - powershell: single-quoted string with `'` escaped as `''`.
 *   Refuses empty strings, embedded double quotes, and whitespace+trailing-backslash strings
 *   because Windows PowerShell 5.1's legacy native argument binder corrupts or drops them.
 * - cmd: double-quoted string with trailing backslashes doubled for CommandLineToArgvW.
 *   Refuses `%`, `!`, `"`, and control characters because interactive cmd.exe cannot safely preserve them.
 */
export function quoteShellArg(arg: string, shell: ReplayShell): string {
  if (shell === 'posix') {
    if (arg.length === 0) {
      return "''";
    }
    if (SAFE_UNQUOTED_TOKEN.test(arg)) {
      return arg;
    }
    return `'${arg.replace(/'/g, "'\\''")}'`;
  }

  if (shell === 'powershell') {
    if (arg.length === 0) {
      throw new UnsupportedPowerShellArgumentError(
        'empty strings are dropped by PowerShell 5.1 when calling native executables',
      );
    }
    if (arg.includes('"')) {
      throw new UnsupportedPowerShellArgumentError(
        'embedded double quotes are corrupted by PowerShell 5.1 when calling native executables',
      );
    }
    if (/\s/.test(arg) && arg.endsWith('\\')) {
      throw new UnsupportedPowerShellArgumentError(
        'whitespace combined with a trailing backslash escapes the closing quote synthesized by PowerShell 5.1',
      );
    }
    if (SAFE_UNQUOTED_TOKEN.test(arg)) {
      return arg;
    }
    return `'${arg.replace(/'/g, "''")}'`;
  }

  // Windows CMD
  if (UNSAFE_CMD_CHARS.test(arg)) {
    const reasons: string[] = [];
    if (arg.includes('%')) reasons.push('contains "%" which expands variables in cmd.exe');
    if (arg.includes('!')) reasons.push('contains "!" which triggers delayed expansion');
    if (arg.includes('"')) reasons.push('contains double quotes which break cmd.exe quote state');
    if (/\p{Cc}/u.test(arg)) reasons.push('contains control or newline characters');
    throw new UnsupportedCmdArgumentError(reasons.join('; '));
  }

  if (arg.length === 0) {
    return '""';
  }
  if (SAFE_UNQUOTED_TOKEN.test(arg)) {
    return arg;
  }

  // Double trailing backslashes so they do not escape the closing double quote in CommandLineToArgvW
  const escaped = arg.replace(/\\+$/, (slashes) => slashes + slashes);
  return `"${escaped}"`;
}

export function formatReplayCommand(
  entry: HistoryEntry,
  reportDirOverride?: string,
  shell: ReplayShell = 'posix',
): string {
  const args = buildReplayArgs(entry, reportDirOverride).map((arg) => quoteShellArg(arg, shell));
  return `crowdly ${args.join(' ')}`;
}
