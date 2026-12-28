import type { ErrorCategory } from '../metrics/collector.js';
import type { FailureRecord } from './types.js';

export interface EndpointFailureSummary {
  endpoint: string;
  method: string;
  totalFailures: number;
  maxLatencyMs: number;
  avgLatencyMs: number;
  topErrorCategory: ErrorCategory;
  errorCategories: Partial<Record<ErrorCategory, number>>;
  statusCodes: Record<number, number>;
}

export interface SlowEndpointFinding {
  endpoint: string;
  p95Ms: number;
  avgMs: number;
  thresholdMs: number;
  reason: string;
}

export interface LatencyHistogramBucket {
  label: string;
  minMs: number;
  maxMs: number;
  count: number;
  percentage: number;
}

/**
 * Aggregates failure records per endpoint for both single-URL and multi-endpoint runs (#69).
 */
export function analyzeEndpointFailures(failures: FailureRecord[]): EndpointFailureSummary[] {
  const byEndpoint = new Map<
    string,
    {
      endpoint: string;
      method: string;
      totalFailures: number;
      maxLatencyMs: number;
      sumLatencyMs: number;
      errorCategories: Partial<Record<ErrorCategory, number>>;
      statusCodes: Record<number, number>;
    }
  >();

  for (const f of failures) {
    const key = `${f.method} ${f.endpoint}`;
    let entry = byEndpoint.get(key);
    if (!entry) {
      entry = {
        endpoint: f.endpoint,
        method: f.method,
        totalFailures: 0,
        maxLatencyMs: 0,
        sumLatencyMs: 0,
        errorCategories: {},
        statusCodes: {},
      };
      byEndpoint.set(key, entry);
    }
    entry.totalFailures += 1;
    entry.sumLatencyMs += f.latencyMs;
    if (f.latencyMs > entry.maxLatencyMs) {
      entry.maxLatencyMs = f.latencyMs;
    }
    entry.errorCategories[f.errorCategory] = (entry.errorCategories[f.errorCategory] ?? 0) + 1;
    if (f.statusCode !== undefined) {
      entry.statusCodes[f.statusCode] = (entry.statusCodes[f.statusCode] ?? 0) + 1;
    }
  }

  return [...byEndpoint.values()]
    .map((entry) => {
      let topErrorCategory: ErrorCategory = 'unknown';
      let topCount = -1;
      for (const [cat, count] of Object.entries(entry.errorCategories)) {
        if ((count ?? 0) > topCount) {
          topCount = count ?? 0;
          topErrorCategory = cat as ErrorCategory;
        }
      }
      return {
        endpoint: entry.endpoint,
        method: entry.method,
        totalFailures: entry.totalFailures,
        maxLatencyMs: entry.maxLatencyMs,
        avgLatencyMs: entry.totalFailures > 0 ? entry.sumLatencyMs / entry.totalFailures : 0,
        topErrorCategory,
        errorCategories: entry.errorCategories,
        statusCodes: entry.statusCodes,
      };
    })
    .sort((a, b) => b.totalFailures - a.totalFailures);
}

/**
 * Flags slow endpoints whose P95 exceeds thresholdMs or whose average is >2x the fastest (#63).
 */
export function detectSlowEndpoints(
  endpoints: Array<{ endpoint: string; p95Ms: number; avgMs: number }>,
  thresholdMs = 1_000,
): SlowEndpointFinding[] {
  if (endpoints.length === 0) return [];
  const fastestAvg = Math.min(...endpoints.map((e) => e.avgMs));
  const findings: SlowEndpointFinding[] = [];

  for (const ep of endpoints) {
    if (ep.p95Ms > thresholdMs) {
      findings.push({
        endpoint: ep.endpoint,
        p95Ms: ep.p95Ms,
        avgMs: ep.avgMs,
        thresholdMs,
        reason: `P95 latency (${ep.p95Ms.toFixed(1)}ms) exceeded threshold (${thresholdMs}ms).`,
      });
    } else if (endpoints.length > 1 && fastestAvg > 0 && ep.avgMs > fastestAvg * 2) {
      findings.push({
        endpoint: ep.endpoint,
        p95Ms: ep.p95Ms,
        avgMs: ep.avgMs,
        thresholdMs,
        reason: `Average latency (${ep.avgMs.toFixed(1)}ms) is more than 2x the fastest endpoint (${fastestAvg.toFixed(1)}ms).`,
      });
    }
  }

  return findings;
}

/**
 * Builds latency distribution histogram buckets from real measured latency samples (#75).
 */
export function buildLatencyHistogram(
  latenciesMs: number[],
  bucketCount = 8,
): LatencyHistogramBucket[] {
  if (latenciesMs.length === 0 || bucketCount <= 0) return [];
  const min = Math.min(...latenciesMs);
  const max = Math.max(...latenciesMs);
  const total = latenciesMs.length;

  if (max === min) {
    return [
      {
        label: `${min.toFixed(1)}ms`,
        minMs: min,
        maxMs: max,
        count: total,
        percentage: 100,
      },
    ];
  }

  const width = (max - min) / bucketCount;
  const counts = new Array<number>(bucketCount).fill(0);
  for (const v of latenciesMs) {
    const idx = Math.min(bucketCount - 1, Math.floor((v - min) / width));
    counts[idx] = (counts[idx] ?? 0) + 1;
  }

  return counts.map((count, i) => {
    const bMin = min + i * width;
    const bMax = min + (i + 1) * width;
    return {
      label: `${bMin.toFixed(0)}-${bMax.toFixed(0)}ms`,
      minMs: bMin,
      maxMs: bMax,
      count,
      percentage: (count / total) * 100,
    };
  });
}

/**
 * Renders an inline, offline-ready SVG histogram for latency distribution buckets (#75).
 */
export function renderLatencyHistogramSvg(buckets: LatencyHistogramBucket[]): string {
  if (buckets.length === 0) {
    return '<p class="muted">No latency sample data available for histogram.</p>';
  }
  const maxCount = Math.max(1, ...buckets.map((b) => b.count));
  const width = 640;
  const height = 200;
  const padLeft = 40;
  const padBottom = 36;
  const plotW = width - padLeft - 16;
  const plotH = height - padBottom - 16;
  const barW = Math.max(8, plotW / buckets.length - 6);

  const bars = buckets
    .map((b, i) => {
      const x = padLeft + i * (plotW / buckets.length) + 3;
      const h = (b.count / maxCount) * plotH;
      const y = 16 + (plotH - h);
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" fill="var(--accent, #3b82f6)" rx="2"><title>${b.label}: ${b.count} (${b.percentage.toFixed(1)}%)</title></rect>
<text x="${(x + barW / 2).toFixed(1)}" y="${(height - 14).toFixed(1)}" font-size="9" text-anchor="middle" fill="var(--muted, #94a3b8)">${b.label}</text>`;
    })
    .join('\n');

  return `<svg viewBox="0 0 ${width} ${height}" class="chart-svg" role="img" aria-label="Latency distribution histogram">${bars}</svg>`;
}
