import { describe, expect, it } from 'vitest';
import { computeLatencyStats, computePercentile } from '../../src/metrics/statistics.js';

describe('Latency statistics', () => {
  it('returns zeros for empty input', () => {
    const stats = computeLatencyStats([]);
    expect(stats).toEqual({
      minMs: 0,
      maxMs: 0,
      avgMs: 0,
      p50Ms: 0,
      p90Ms: 0,
      p95Ms: 0,
      p99Ms: 0,
    });
  });

  it('computes nearest-rank percentiles and min/max/avg accurately', () => {
    const values = Array.from({ length: 100 }, (_, i) => i + 1); // 1..100
    const stats = computeLatencyStats(values);

    expect(stats.minMs).toBe(1);
    expect(stats.maxMs).toBe(100);
    expect(stats.avgMs).toBe(50.5);
    expect(stats.p50Ms).toBe(50);
    expect(stats.p90Ms).toBe(90);
    expect(stats.p95Ms).toBe(95);
    expect(stats.p99Ms).toBe(99);
    expect(computePercentile([10, 20, 30], 50)).toBe(20);
  });
});
