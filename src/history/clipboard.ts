import { spawnSync } from 'node:child_process';
import { quoteShellArg, type ReplayShell } from './replay.js';
import { redactUrl } from '../reports/serializers.js';
import type { CrowdlyConfigFile } from '../config/file-schema.js';

export interface ClipboardResult {
  copied: boolean;
  tool?: string;
  reason?: string;
}

export type ClipboardExecFn = (cmd: string, args: string[], input: string) => boolean;

function defaultExec(cmd: string, args: string[], input: string): boolean {
  const res = spawnSync(cmd, args, {
    input,
    encoding: 'utf8',
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  return !res.error && res.status === 0;
}

/**
 * Copies text to the system clipboard on Windows, macOS, or Linux.
 * Never throws if clipboard utilities are unavailable; returns clear feedback instead.
 */
export function copyToClipboard(
  text: string,
  platform: NodeJS.Platform = process.platform,
  execFn: ClipboardExecFn = defaultExec,
): ClipboardResult {
  if (platform === 'win32') {
    const ok = execFn('clip', [], text);
    return ok ? { copied: true, tool: 'clip' } : { copied: false, reason: 'clip command failed' };
  }
  if (platform === 'darwin') {
    const ok = execFn('pbcopy', [], text);
    return ok
      ? { copied: true, tool: 'pbcopy' }
      : { copied: false, reason: 'pbcopy command failed' };
  }
  for (const [cmd, args] of [
    ['wl-copy', []],
    ['xclip', ['-selection', 'clipboard']],
    ['xsel', ['--clipboard', '--input']],
  ] as const) {
    if (execFn(cmd, [...args], text)) {
      return { copied: true, tool: cmd };
    }
  }
  return {
    copied: false,
    reason: 'No clipboard utility found (tried wl-copy, xclip, xsel)',
  };
}

/**
 * Generates a reproducible, secret-free CLI command from a CrowdlyConfigFile,
 * replacing sensitive headers with safe environment-variable placeholders.
 */
export function buildCommandFromConfig(
  config: CrowdlyConfigFile,
  shell: ReplayShell = 'posix',
): string {
  const args: string[] = [
    'test',
    redactUrl(config.target.url),
    '--method',
    config.target.method,
    '--mode',
    config.load.mode,
    '--users',
    String(config.load.users),
    '--rate',
    String(config.load.rps),
    '--concurrency',
    String(config.load.concurrency),
    '--duration',
    config.load.duration,
    '--ramp-up',
    config.load.rampUp,
    '--ramp-down',
    config.load.rampDown,
    '--max-requests',
    String(config.limits.maxRequests),
    '--timeout',
    config.limits.timeout,
  ];

  const headerKeys = Object.keys(config.target.headers);
  if (headerKeys.some((k) => k.toLowerCase() === 'authorization')) {
    args.push('--bearer', '$CROWDLY_BEARER_TOKEN');
  }
  const apiKeyHeader = headerKeys.find((k) => k.toLowerCase().includes('key'));
  if (apiKeyHeader) {
    args.push('--api-key', `${apiKeyHeader}=$CROWDLY_API_KEY`);
  }
  if (config.target.authorized) {
    args.push('--authorized');
  }

  return `crowdly ${args.map((a) => quoteShellArg(a, shell)).join(' ')}`;
}
