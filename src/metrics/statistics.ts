export interface LatencyStats {
  minMs: number;
  maxMs: number;
  avgMs: number;
  p50Ms: number;
  p90Ms: number;
  p95Ms: number;
  p99Ms: number;
  sampleCount?: number;
  totalCount?: number;
  isApproximate?: boolean;
}

export const DEFAULT_LATENCY_RESERVOIR_SIZE = 10_000;

/**
 * Computes a percentile using the nearest-rank method on a pre-sorted ascending array.
 * For n > 0 and p in (0, 100], index = ceil((p / 100) * n) - 1.
 */
export function computePercentile(sortedValues: readonly number[], percentile: number): number {
  if (sortedValues.length === 0) {
    return 0;
  }
  const index = Math.min(
    sortedValues.length - 1,
    Math.max(0, Math.ceil((percentile / 100) * sortedValues.length) - 1),
  );
  return sortedValues[index] ?? 0;
}

/**
 * Computes min, max, average, and P50/P90/P95/P99 latency statistics in milliseconds.
 */
export function computeLatencyStats(latenciesMs: readonly number[]): LatencyStats {
  if (latenciesMs.length === 0) {
    return {
      minMs: 0,
      maxMs: 0,
      avgMs: 0,
      p50Ms: 0,
      p90Ms: 0,
      p95Ms: 0,
      p99Ms: 0,
    };
  }

  const sorted = [...latenciesMs].sort((a, b) => a - b);
  let sum = 0;
  for (const val of sorted) {
    sum += val;
  }

  return {
    minMs: sorted[0] ?? 0,
    maxMs: sorted[sorted.length - 1] ?? 0,
    avgMs: sum / sorted.length,
    p50Ms: computePercentile(sorted, 50),
    p90Ms: computePercentile(sorted, 90),
    p95Ms: computePercentile(sorted, 95),
    p99Ms: computePercentile(sorted, 99),
  };
}

/**
 * Bounded-memory latency sampler using exact tracking up to `maxSamples` and
 * Vitter's Algorithm R reservoir sampling beyond `maxSamples`.
 * Min, max, and average remain exact for any request count; percentiles are exact
 * when totalCount <= maxSamples and approximate when totalCount > maxSamples.
 */
export class BoundedLatencySampler {
  private readonly maxSamples: number;
  private readonly samples: number[] = [];
  private count = 0;
  private sum = 0;
  private min = Infinity;
  private max = -Infinity;
  private rngState: number;

  constructor(maxSamples = DEFAULT_LATENCY_RESERVOIR_SIZE, seed = 0x12345678) {
    this.maxSamples = Math.max(1, Math.floor(maxSamples));
    this.rngState = seed >>> 0 || 1;
  }

  private nextRandom(): number {
    // Deterministic xorshift32 PRNG for reproducible reservoir sampling without Math.random() bias
    let x = this.rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x >>> 0;
    return this.rngState / 0x1_0000_0000;
  }

  record(latencyMs: number): void {
    this.count += 1;
    this.sum += latencyMs;
    if (latencyMs < this.min) this.min = latencyMs;
    if (latencyMs > this.max) this.max = latencyMs;

    if (this.samples.length < this.maxSamples) {
      this.samples.push(latencyMs);
      return;
    }

    const replaceIdx = Math.floor(this.nextRandom() * this.count);
    if (replaceIdx < this.maxSamples) {
      this.samples[replaceIdx] = latencyMs;
    }
  }

  reset(): void {
    this.samples.length = 0;
    this.count = 0;
    this.sum = 0;
    this.min = Infinity;
    this.max = -Infinity;
  }

  getSamples(): number[] {
    return [...this.samples];
  }

  getTotalCount(): number {
    return this.count;
  }

  isApproximate(): boolean {
    return this.count > this.maxSamples;
  }

  summarize(): LatencyStats {
    if (this.count === 0) {
      return {
        minMs: 0,
        maxMs: 0,
        avgMs: 0,
        p50Ms: 0,
        p90Ms: 0,
        p95Ms: 0,
        p99Ms: 0,
        sampleCount: 0,
        totalCount: 0,
        isApproximate: false,
      };
    }

    const sorted = [...this.samples].sort((a, b) => a - b);
    return {
      minMs: this.min,
      maxMs: this.max,
      avgMs: this.sum / this.count,
      p50Ms: computePercentile(sorted, 50),
      p90Ms: computePercentile(sorted, 90),
      p95Ms: computePercentile(sorted, 95),
      p99Ms: computePercentile(sorted, 99),
      sampleCount: this.samples.length,
      totalCount: this.count,
      isApproximate: this.count > this.maxSamples,
    };
  }
}
