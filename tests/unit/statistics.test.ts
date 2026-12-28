import { describe, expect, it } from 'vitest';
import {
  BoundedLatencySampler,
  computeLatencyStats,
  computePercentile,
} from '../../src/metrics/statistics.js';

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

  it('bounds memory for high-volume datasets while keeping min/max/avg exact and percentiles within tight bounds', () => {
    const sampler = new BoundedLatencySampler(2_000, 42);
    const total = 100_000;
    const allValues: number[] = [];

    for (let i = 1; i <= total; i++) {
      // Deterministic skewed + uniform mix: 1..1000ms
      const val = ((i * 37) % 1_000) + 1;
      allValues.push(val);
      sampler.record(val);
    }

    const approx = sampler.summarize();
    const exact = computeLatencyStats(allValues);

    expect(approx.sampleCount).toBe(2_000);
    expect(approx.totalCount).toBe(total);
    expect(approx.isApproximate).toBe(true);
    expect(approx.minMs).toBe(exact.minMs);
    expect(approx.maxMs).toBe(exact.maxMs);
    expect(approx.avgMs).toBeCloseTo(exact.avgMs, 6);

    // Reservoir of 2,000 samples approximates percentiles within 4% of 1000ms range
    expect(Math.abs(approx.p50Ms - exact.p50Ms)).toBeLessThanOrEqual(40);
    expect(Math.abs(approx.p95Ms - exact.p95Ms)).toBeLessThanOrEqual(40);
    expect(Math.abs(approx.p99Ms - exact.p99Ms)).toBeLessThanOrEqual(40);
  });
});
