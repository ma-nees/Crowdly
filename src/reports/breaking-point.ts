import type { LoadTestResult } from '../engine/engine.js';
import type { BreakingPointAnalysis, BreakingPointSignal, TimelineBucket } from './types.js';

export const BREAKING_POINT_THRESHOLDS = {
  minBuckets: 3,
  minTotalRequests: 20,
  minRequestsPerBucket: 3,
  latencyMultiplier: 2,
  minLatencyDeltaMs: 25,
  minErrorRatePercent: 5,
  errorRateDeltaPercent: 5,
  plateauTargetGrowthRatio: 1.2,
  plateauAchievedMaxGrowthRatio: 1.05,
  plateauMaxTargetFulfillment: 0.85,
  collapseDropRatio: 0.6,
  collapseMinTargetRatio: 0.8,
} as const;

/**
 * Analyzes periodic time-series buckets for evidence of throughput plateaus,
 * sustained latency deterioration, error-rate spikes, or throughput collapse.
 * Strictly separates observed facts from inferred hypotheses.
 */
export function analyzeBreakingPoint(
  buckets: readonly TimelineBucket[],
  result: LoadTestResult,
): BreakingPointAnalysis {
  const activeBuckets = buckets.filter(
    (b) => b.totalRequests >= BREAKING_POINT_THRESHOLDS.minRequestsPerBucket,
  );

  if (
    activeBuckets.length < BREAKING_POINT_THRESHOLDS.minBuckets ||
    result.metrics.totalRequests < BREAKING_POINT_THRESHOLDS.minTotalRequests
  ) {
    return {
      status: 'insufficient_data',
      summary:
        `Insufficient time-series evidence (${activeBuckets.length} active bucket(s), ` +
        `${result.metrics.totalRequests} total request(s); requires at least ` +
        `${BREAKING_POINT_THRESHOLDS.minBuckets} active buckets and ${BREAKING_POINT_THRESHOLDS.minTotalRequests} requests).`,
      signals: [],
    };
  }

  const baseline = activeBuckets[0]!;
  const baselineP95 = baseline.latency.p95Ms;
  const baselineErr = baseline.errorRatePercent;
  const signals: BreakingPointSignal[] = [];

  let firstCandidateBucketIdx: number | null = null;
  const trackCandidate = (idx: number) => {
    if (firstCandidateBucketIdx === null || idx < firstCandidateBucketIdx) {
      firstCandidateBucketIdx = idx;
    }
  };

  // 1. Sustained latency deterioration (2+ consecutive buckets)
  const latencyBuckets: number[] = [];
  for (let i = 1; i < activeBuckets.length; i++) {
    const b = activeBuckets[i]!;
    if (
      b.latency.p95Ms >= baselineP95 * BREAKING_POINT_THRESHOLDS.latencyMultiplier &&
      b.latency.p95Ms >= baselineP95 + BREAKING_POINT_THRESHOLDS.minLatencyDeltaMs
    ) {
      latencyBuckets.push(i);
    } else if (latencyBuckets.length < 2) {
      latencyBuckets.length = 0;
    }
  }
  if (latencyBuckets.length >= 2) {
    const first = activeBuckets[latencyBuckets[0]!]!;
    trackCandidate(latencyBuckets[0]!);
    signals.push({
      kind: 'latency_deterioration',
      observedFact: `P95 latency rose from baseline ${baselineP95.toFixed(1)}ms to ${first.latency.p95Ms.toFixed(1)}ms across ${latencyBuckets.length} consecutive bucket(s) (targetRps=${first.targetRps.toFixed(1)}).`,
      inferredHypothesis:
        'Request queueing, CPU saturation, or downstream dependency contention may be delaying responses under this load.',
      evidenceBuckets: latencyBuckets,
    });
  }

  // 2. Significant error-rate increase (2+ consecutive buckets or sustained high failure burst)
  const errorBuckets: number[] = [];
  const errThreshold = Math.max(
    BREAKING_POINT_THRESHOLDS.minErrorRatePercent,
    baselineErr + BREAKING_POINT_THRESHOLDS.errorRateDeltaPercent,
  );
  for (let i = 0; i < activeBuckets.length; i++) {
    const b = activeBuckets[i]!;
    if (b.errorRatePercent >= errThreshold) {
      errorBuckets.push(i);
    } else if (errorBuckets.length < 2) {
      errorBuckets.length = 0;
    }
  }
  if (errorBuckets.length >= 2) {
    const first = activeBuckets[errorBuckets[0]!]!;
    trackCandidate(errorBuckets[0]!);
    signals.push({
      kind: 'error_rate_spike',
      observedFact: `Error rate increased to ${first.errorRatePercent.toFixed(1)}% (threshold ${errThreshold.toFixed(1)}%) across ${errorBuckets.length} bucket(s) starting at ${(first.elapsedMs / 1_000).toFixed(1)}s.`,
      inferredHypothesis:
        'The target service may be rejecting excess load (429/503), exhausting connection pools, or timing out.',
      evidenceBuckets: errorBuckets,
    });
  }

  // 3. Sustained throughput plateau despite increasing offered load
  const plateauBuckets: number[] = [];
  for (let i = 1; i < activeBuckets.length; i++) {
    const prev = activeBuckets[i - 1]!;
    const curr = activeBuckets[i]!;
    const targetGrew =
      curr.targetRps >= prev.targetRps * BREAKING_POINT_THRESHOLDS.plateauTargetGrowthRatio;
    const achievedStalled =
      curr.achievedRps <=
      prev.achievedRps * BREAKING_POINT_THRESHOLDS.plateauAchievedMaxGrowthRatio;
    const underTarget =
      curr.achievedRps < curr.targetRps * BREAKING_POINT_THRESHOLDS.plateauMaxTargetFulfillment;
    if (targetGrew && achievedStalled && underTarget) {
      plateauBuckets.push(i);
    } else if (plateauBuckets.length < 2) {
      plateauBuckets.length = 0;
    }
  }
  if (plateauBuckets.length >= 2) {
    const first = activeBuckets[plateauBuckets[0]!]!;
    trackCandidate(plateauBuckets[0]!);
    signals.push({
      kind: 'throughput_plateau',
      observedFact: `Achieved throughput plateaued at ${first.achievedRps.toFixed(1)} RPS while offered load increased to ${first.targetRps.toFixed(1)} RPS.`,
      inferredHypothesis:
        'Server concurrency, worker pool capacity, or upstream bandwidth may have reached saturation.',
      evidenceBuckets: plateauBuckets,
    });
  }

  // 4. Throughput collapse (achieved RPS drops >= 40% from peak while offered load stays >= 80% of peak)
  let peakAchieved = 0;
  let peakTargetAtPeak = 0;
  for (const b of activeBuckets) {
    if (b.achievedRps > peakAchieved) {
      peakAchieved = b.achievedRps;
      peakTargetAtPeak = b.targetRps;
    }
  }
  const collapseBuckets: number[] = [];
  if (peakAchieved > 0) {
    for (let i = 1; i < activeBuckets.length; i++) {
      const b = activeBuckets[i]!;
      const offeredStillHigh =
        b.targetRps >= peakTargetAtPeak * BREAKING_POINT_THRESHOLDS.collapseMinTargetRatio;
      const collapsed = b.achievedRps <= peakAchieved * BREAKING_POINT_THRESHOLDS.collapseDropRatio;
      if (offeredStillHigh && collapsed) {
        collapseBuckets.push(i);
      } else if (collapseBuckets.length < 2) {
        collapseBuckets.length = 0;
      }
    }
  }
  if (collapseBuckets.length >= 2) {
    const first = activeBuckets[collapseBuckets[0]!]!;
    trackCandidate(collapseBuckets[0]!);
    signals.push({
      kind: 'throughput_collapse',
      observedFact: `Achieved RPS dropped from peak ${peakAchieved.toFixed(1)} to ${first.achievedRps.toFixed(1)} while target RPS remained at ${first.targetRps.toFixed(1)}.`,
      inferredHypothesis:
        'The target application may have entered severe overload, crash-looping, or connection starvation.',
      evidenceBuckets: collapseBuckets,
    });
  }

  if (signals.length === 0 || firstCandidateBucketIdx === null) {
    return {
      status: 'not_detected',
      summary:
        `No sustained breaking point detected across ${activeBuckets.length} active time bucket(s): ` +
        `latency, error rate, and throughput remained within degradation thresholds.`,
      signals: [],
    };
  }

  const cand = activeBuckets[firstCandidateBucketIdx]!;
  return {
    status: 'detected',
    summary:
      `Candidate breaking point detected around ${(cand.elapsedMs / 1_000).toFixed(1)}s ` +
      `(targetRps=${cand.targetRps.toFixed(1)}, activeUsers=${cand.activeUsers}, ` +
      `achievedRps=${cand.achievedRps.toFixed(1)}, p95=${cand.latency.p95Ms.toFixed(1)}ms, ` +
      `errorRate=${cand.errorRatePercent.toFixed(1)}%).`,
    candidateInterval: {
      elapsedStartMs: Math.max(0, cand.elapsedMs - cand.durationMs),
      elapsedEndMs: cand.elapsedMs,
      targetRps: cand.targetRps,
      activeUsers: cand.activeUsers,
      achievedRps: cand.achievedRps,
      p95Ms: cand.latency.p95Ms,
      errorRatePercent: cand.errorRatePercent,
    },
    signals,
  };
}
