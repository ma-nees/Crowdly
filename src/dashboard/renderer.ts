import type { LoadTestProgress } from '../engine/engine.js';
import {
  computeStatusBuckets,
  formatDuration,
  formatLatency,
  formatNumber,
  formatPercent,
  formatProgressBar,
  formatRps,
  truncateText,
} from './formatters.js';

export interface RenderOptions {
  targetUrl: string;
  method: string;
  columns?: number;
  useColor?: boolean;
}

function colorize(text: string, code: string, useColor: boolean): string {
  return useColor ? `\x1b[${code}m${text}\x1b[0m` : text;
}

/**
 * Renders a LoadTestProgress snapshot into a clean, flicker-free terminal string.
 * Latency percentiles are cumulative over all samples collected in the current run.
 */
export function renderDashboard(progress: LoadTestProgress, options: RenderOptions): string {
  const useColor = options.useColor ?? false;
  const cols = Math.max(40, options.columns ?? 80);
  const barWidth = Math.min(30, Math.max(10, cols - 14));

  const { metrics } = progress;
  const buckets = computeStatusBuckets(metrics.statusDistribution);
  const total = metrics.totalRequests;

  const title = colorize('  CROWDLY  |  LIVE LOAD TEST', '1;36', useColor);
  const statusText =
    progress.status === 'RUNNING'
      ? colorize('RUNNING', '32', useColor)
      : colorize('STOPPING', '33', useColor);

  const lines: string[] = [
    title,
    '',
    truncateText(`  Target: ${options.method} ${options.targetUrl}`, cols),
    `  Status: ${statusText}`,
    '',
    colorize('  REQUESTS', '1', useColor),
    truncateText(`  ${'Total'.padEnd(12)}${'Successful'.padEnd(17)}Failed`, cols),
    `  ${formatNumber(total).padEnd(12)}${colorize(formatNumber(metrics.successfulRequests).padEnd(17), '32', useColor)}${colorize(formatNumber(metrics.failedRequests), metrics.failedRequests > 0 ? '31' : '0', useColor)}`,
    '',
    colorize('  PERFORMANCE', '1', useColor),
    `  Target RPS: ${formatRps(progress.targetRps)}`,
    `  Achieved RPS: ${formatRps(progress.achievedRps)}`,
    `  Active Users: ${formatNumber(progress.activeUsers)}`,
    `  In-flight Requests: ${formatNumber(progress.inFlightRequests)}`,
    '',
    colorize('  LATENCY (cumulative)', '1', useColor),
    truncateText(
      `  Avg: ${formatLatency(metrics.latency.avgMs)}  Min: ${formatLatency(metrics.latency.minMs)}  Max: ${formatLatency(metrics.latency.maxMs)}`,
      cols,
    ),
    truncateText(
      `  P50: ${formatLatency(metrics.latency.p50Ms)}  P90: ${formatLatency(metrics.latency.p90Ms)}  P95: ${formatLatency(metrics.latency.p95Ms)}  P99: ${formatLatency(metrics.latency.p99Ms)}`,
      cols,
    ),
    '',
    colorize('  HTTP STATUS', '1', useColor),
    truncateText(
      `  2xx: ${formatPercent(buckets.s2xx, total)}  3xx: ${formatPercent(buckets.s3xx, total)}  4xx: ${formatPercent(buckets.s4xx, total)}  5xx: ${formatPercent(buckets.s5xx, total)}`,
      cols,
    ),
    '',
    colorize('  PROGRESS', '1', useColor),
    truncateText(`  ${formatProgressBar(progress.progress, barWidth)}`, cols),
    truncateText(
      `  Elapsed: ${formatDuration(progress.elapsedMs)}  Remaining: ${formatDuration(progress.remainingMs)}`,
      cols,
    ),
    '',
    colorize('  Press Ctrl+C to stop', '2', useColor),
  ];

  return lines.join('\n');
}
