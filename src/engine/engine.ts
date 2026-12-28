import { LoadTestConfigSchema, type LoadTestConfig, type LoadTestInput } from '../config/schema.js';
import { MetricsCollector, type MetricsSummary } from '../metrics/collector.js';
import { redactUrl, sanitizeErrorMessage } from '../reports/serializers.js';
import type { FailureRecord, TimelineBucket, TimelineEvent } from '../reports/types.js';
import {
  resolveAndValidateTargetSafety,
  validateTargetSafety,
  type TargetSafetyOptions,
} from '../safety/validation.js';
import { RateController } from '../traffic/rate-controller.js';
import { WeightedEndpointSelector } from '../traffic/weighted-selector.js';
import { executeHttpRequest, sleepWithAbort } from './request-executor.js';
import { executeWorkflowIteration } from './workflow-runner.js';

const MAX_FAILURE_RECORDS = 1_000;
const MAX_TIMELINE_EVENTS = 500;
const MAX_TIMELINE_BUCKETS = 3_600;
const MAX_RECENT_ERRORS = 3;
const MAX_RPS_HISTORY = 20;

export type TerminationReason = 'duration_reached' | 'max_requests_reached' | 'cancelled';

export interface LoadTestProgress {
  elapsedMs: number;
  remainingMs: number;
  progress: number;
  targetRps: number;
  achievedRps: number;
  activeUsers: number;
  inFlightRequests: number;
  status: 'RUNNING' | 'STOPPING';
  metrics: MetricsSummary;
  errorRatePercent?: number;
  recentErrors?: string[];
  rpsHistory?: number[];
}

export interface RunOptions {
  onProgress?: (progress: LoadTestProgress) => void;
  progressIntervalMs?: number;
  sampleIntervalMs?: number;
  sensitiveQueryParams?: string[];
  signal?: AbortSignal;
}

export interface LoadTestResult {
  config: LoadTestConfig;
  terminationReason: TerminationReason;
  metrics: MetricsSummary;
  failures: FailureRecord[];
  timeline: TimelineEvent[];
  timeBuckets?: TimelineBucket[];
  sampleIntervalMs?: number;
  latenciesMs?: number[];
}

/**
 * Coordinates virtual user slots, concurrency limits, RPS pacing, and graceful cancellation.
 *
 * Virtual users are scheduled as bounded concurrent workers: at most `min(activeUsers, concurrency)`
 * requests are in-flight simultaneously, while `RateController` enforces the target RPS.
 */
export class LoadTestEngine {
  private readonly config: LoadTestConfig;
  private readonly abortController = new AbortController();
  private terminationReason: TerminationReason | null = null;

  private safetyOptions(): TargetSafetyOptions {
    return {
      authorized: this.config.authorized,
      allowPrivate: this.config.allowPrivate,
      environment: this.config.environment,
      confirmProduction: this.config.confirmProduction,
    };
  }

  constructor(input: LoadTestInput) {
    this.config = LoadTestConfigSchema.parse(input);
    const safety = this.safetyOptions();
    validateTargetSafety(this.config.url, safety);
    if (this.config.endpoints) {
      for (const ep of this.config.endpoints) {
        validateTargetSafety(ep.url, safety);
      }
    }
    if (this.config.workflow) {
      for (const step of this.config.workflow) {
        if (!step.url.includes('{{')) {
          validateTargetSafety(step.url, safety);
        }
      }
    }
  }

  /**
   * Cancels the running load test gracefully, stopping new requests and aborting active ones.
   */
  stop(): void {
    if (!this.abortController.signal.aborted) {
      this.terminationReason = 'cancelled';
      this.abortController.abort();
    }
  }

  /**
   * Runs the load test until duration expires, maxRequests is reached, or stop() is called.
   */
  async run(options?: RunOptions): Promise<LoadTestResult> {
    const externalSignal = options?.signal;
    const onExternalAbort = () => this.stop();
    if (externalSignal) {
      if (externalSignal.aborted) {
        this.stop();
      } else {
        externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }
    const safety = this.safetyOptions();
    await resolveAndValidateTargetSafety(this.config.url, safety);
    if (this.config.endpoints) {
      for (const ep of this.config.endpoints) {
        await resolveAndValidateTargetSafety(ep.url, safety);
      }
    }
    if (this.config.workflow) {
      for (const step of this.config.workflow) {
        if (!step.url.includes('{{')) {
          await resolveAndValidateTargetSafety(step.url, safety);
        }
      }
    }

    const collector = new MetricsCollector();
    const startTimeMs = performance.now();
    const rateController = new RateController(this.config.rate, this.config.rampUpMs, startTimeMs, {
      mode: this.config.mode,
      durationMs: this.config.durationMs,
      rampDownMs: this.config.rampDownMs,
      maxUsers: this.config.users,
      stages: this.config.stages,
    });
    const effectiveDurationMs = rateController.getTotalDurationMs();
    const endpointSelector = this.config.endpoints
      ? new WeightedEndpointSelector(this.config.endpoints)
      : null;

    const durationTimer = setTimeout(() => {
      if (!this.abortController.signal.aborted) {
        this.terminationReason = 'duration_reached';
        this.abortController.abort();
      }
    }, effectiveDurationMs);

    let scheduledCount = 0;
    let inFlightCount = 0;
    let lastStageIndex = 0;
    const inFlightPromises = new Set<Promise<void>>();
    const sensitiveParams = options?.sensitiveQueryParams;
    const safeEndpoint = redactUrl(this.config.url, sensitiveParams);
    const failures: FailureRecord[] = [];
    const timeline: TimelineEvent[] = [
      {
        timestamp: new Date().toISOString(),
        elapsedMs: 0,
        event: 'Load test started',
        details: `${this.config.method} ${safeEndpoint} (mode=${this.config.mode})`,
      },
    ];

    const bucketCollector = new MetricsCollector({ maxLatencySamples: 2_000 });
    let lastBucketTimeMs = startTimeMs;
    const timeBuckets: TimelineBucket[] = [];
    const recentErrors: string[] = [];
    const rpsHistory: number[] = [];

    const rawSampleInterval = options?.sampleIntervalMs ?? 1_000;
    const sampleIntervalMs = Number.isFinite(rawSampleInterval)
      ? Math.min(60_000, Math.max(100, Math.floor(rawSampleInterval)))
      : 1_000;

    const flushBucket = (force = false) => {
      if (timeBuckets.length >= MAX_TIMELINE_BUCKETS) {
        bucketCollector.reset();
        return;
      }
      if (!force && bucketCollector.getTotalRequests() === 0 && timeBuckets.length > 0) {
        return;
      }
      const nowMs = performance.now();
      const bucketDurationMs = Math.max(1, nowMs - lastBucketTimeMs);
      const elapsedMs = Math.max(0, nowMs - startTimeMs);
      const bucketSummary = bucketCollector.summarize(bucketDurationMs);
      const errorRatePercent =
        bucketSummary.totalRequests > 0
          ? (bucketSummary.failedRequests / bucketSummary.totalRequests) * 100
          : 0;

      timeBuckets.push({
        timestamp: new Date().toISOString(),
        elapsedMs,
        durationMs: bucketDurationMs,
        totalRequests: bucketSummary.totalRequests,
        successfulRequests: bucketSummary.successfulRequests,
        failedRequests: bucketSummary.failedRequests,
        targetRps: rateController.getCurrentTargetRate(nowMs),
        achievedRps: bucketSummary.requestsPerSecond,
        activeUsers: rateController.getCurrentActiveUsers(this.config.users, nowMs),
        inFlightRequests: inFlightCount,
        errorRatePercent,
        latency: bucketSummary.latency,
        statusDistribution: bucketSummary.statusDistribution,
      });

      bucketCollector.reset();
      lastBucketTimeMs = nowMs;
    };

    const sampleTimer = setInterval(() => flushBucket(false), sampleIntervalMs);

    const emitProgress = () => {
      if (!options?.onProgress) {
        return;
      }
      const nowMs = performance.now();
      const elapsedMs = Math.max(0, nowMs - startTimeMs);
      const remainingMs = Math.max(0, effectiveDurationMs - elapsedMs);
      const timeProgress = Math.min(1, elapsedMs / Math.max(1, effectiveDurationMs));
      const countProgress = Math.min(1, scheduledCount / this.config.maxRequests);
      const progress = Math.max(timeProgress, countProgress);
      const summary = collector.summarize(elapsedMs);
      const errorRatePercent =
        summary.totalRequests > 0 ? (summary.failedRequests / summary.totalRequests) * 100 : 0;

      rpsHistory.push(summary.requestsPerSecond);
      if (rpsHistory.length > MAX_RPS_HISTORY) {
        rpsHistory.shift();
      }

      try {
        options.onProgress({
          elapsedMs,
          remainingMs,
          progress,
          targetRps: rateController.getCurrentTargetRate(nowMs),
          achievedRps: summary.requestsPerSecond,
          activeUsers: rateController.getCurrentActiveUsers(this.config.users, nowMs),
          inFlightRequests: inFlightCount,
          status: this.abortController.signal.aborted ? 'STOPPING' : 'RUNNING',
          metrics: summary,
          errorRatePercent,
          recentErrors: [...recentErrors],
          rpsHistory: [...rpsHistory],
        });
      } catch {
        // Never allow progress/dashboard listener errors to crash the HTTP engine
      }
    };

    const rawInterval = options?.progressIntervalMs ?? 500;
    const progressIntervalMs = Number.isFinite(rawInterval)
      ? Math.min(60_000, Math.max(100, Math.floor(rawInterval)))
      : 500;
    const progressTimer = options?.onProgress
      ? setInterval(emitProgress, progressIntervalMs)
      : undefined;

    const waitForConcurrencySlot = async (): Promise<boolean> => {
      while (!this.abortController.signal.aborted) {
        const activeUsers = rateController.getCurrentActiveUsers(
          this.config.users,
          performance.now(),
        );
        const maxInFlight = Math.min(activeUsers, this.config.concurrency);
        if (inFlightCount < maxInFlight) {
          return true;
        }
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      return false;
    };

    try {
      while (!this.abortController.signal.aborted) {
        if (scheduledCount >= this.config.maxRequests) {
          this.terminationReason = 'max_requests_reached';
          break;
        }

        const hasConcurrency = await waitForConcurrencySlot();
        if (!hasConcurrency || this.abortController.signal.aborted) {
          break;
        }

        const hasRateSlot = await rateController.waitForNextSlot(this.abortController.signal);
        if (!hasRateSlot || this.abortController.signal.aborted) {
          break;
        }

        if (scheduledCount >= this.config.maxRequests) {
          this.terminationReason = 'max_requests_reached';
          break;
        }

        const dispatchNowMs = performance.now();
        const currentStage = rateController.getCurrentStageIndex(dispatchNowMs);
        if (currentStage !== lastStageIndex) {
          lastStageIndex = currentStage;
          if (timeline.length < MAX_TIMELINE_EVENTS) {
            timeline.push({
              timestamp: new Date().toISOString(),
              elapsedMs: Math.max(0, dispatchNowMs - startTimeMs),
              event: `Stage ${currentStage + 1} started`,
              details: `targetRps=${rateController.getCurrentTargetRate(dispatchNowMs).toFixed(2)}`,
            });
          }
        }

        const chosenEndpoint = endpointSelector ? endpointSelector.next() : null;
        const requestConfig: LoadTestConfig = chosenEndpoint
          ? {
              ...this.config,
              url: chosenEndpoint.url,
              method: chosenEndpoint.method,
              headers: chosenEndpoint.headers,
              body: chosenEndpoint.body,
            }
          : this.config;
        const requestSensitiveParams = chosenEndpoint?.sensitiveQueryParams ?? sensitiveParams;
        const requestSafeEndpoint = chosenEndpoint
          ? redactUrl(chosenEndpoint.url, requestSensitiveParams)
          : safeEndpoint;

        scheduledCount += 1;
        inFlightCount += 1;

        const computeRequestDelay = (): number => {
          const minDelay = this.config.requestDelayMs;
          const maxDelay = this.config.requestDelayMaxMs;
          if (maxDelay === undefined || maxDelay <= minDelay) {
            return minDelay;
          }
          return Math.floor(minDelay + Math.random() * (maxDelay - minDelay + 1));
        };

        const recordOutcome = (
          measurement: import('../metrics/collector.js').RequestMeasurement,
          epLabel: string,
          epMethod: import('../config/schema.js').HttpMethod,
          epSensitiveParams?: string[],
        ) => {
          collector.record(measurement);
          bucketCollector.record(measurement);
          if (!measurement.success) {
            const sanitizedMsg = sanitizeErrorMessage(
              measurement.errorMessage ?? 'Request failed',
              epSensitiveParams,
            );
            recentErrors.push(
              `${epMethod} ${measurement.statusCode ?? measurement.errorCategory ?? 'err'}: ${sanitizedMsg}`,
            );
            if (recentErrors.length > MAX_RECENT_ERRORS) {
              recentErrors.shift();
            }
            if (failures.length < MAX_FAILURE_RECORDS) {
              failures.push({
                timestamp: new Date().toISOString(),
                endpoint: epLabel,
                method: epMethod,
                statusCode: measurement.statusCode,
                errorCategory: measurement.errorCategory ?? 'unknown',
                errorMessage: sanitizedMsg,
                latencyMs: measurement.latencyMs,
              });
            }
          }
        };

        const runWorkerTask = async () => {
          const delayMs = computeRequestDelay();
          if (delayMs > 0) {
            const ok = await sleepWithAbort(delayMs, this.abortController.signal);
            if (!ok) return;
          }

          if (this.config.workflow && this.config.workflow.length > 0) {
            const wfResult = await executeWorkflowIteration(
              this.config.workflow,
              this.config,
              this.abortController.signal,
            );
            for (const outcome of wfResult.outcomes) {
              recordOutcome(
                outcome.measurement,
                redactUrl(outcome.url, sensitiveParams),
                outcome.method as import('../config/schema.js').HttpMethod,
                sensitiveParams,
              );
            }
            return;
          }

          const measurement = await executeHttpRequest(requestConfig, this.abortController.signal);
          recordOutcome(
            measurement,
            requestSafeEndpoint,
            requestConfig.method,
            requestSensitiveParams,
          );
        };

        const task = runWorkerTask().finally(() => {
          inFlightCount -= 1;
          inFlightPromises.delete(task);
        });

        inFlightPromises.add(task);
      }

      // Wait for all active in-flight requests to settle or abort cleanly
      await Promise.allSettled(inFlightPromises);
      if (bucketCollector.getTotalRequests() > 0 || timeBuckets.length === 0) {
        flushBucket(true);
      }
      emitProgress();
    } finally {
      clearTimeout(durationTimer);
      clearInterval(sampleTimer);
      if (progressTimer !== undefined) {
        clearInterval(progressTimer);
      }
    }

    const elapsedMs = performance.now() - startTimeMs;
    const finalReason = this.terminationReason ?? 'duration_reached';
    const summary = collector.summarize(elapsedMs);
    if (timeline.length < MAX_TIMELINE_EVENTS) {
      timeline.push({
        timestamp: new Date().toISOString(),
        elapsedMs,
        event: `Load test finished (${finalReason})`,
        details: `total=${summary.totalRequests}, ok=${summary.successfulRequests}, failed=${summary.failedRequests}`,
      });
    }

    return {
      config: this.config,
      terminationReason: finalReason,
      metrics: summary,
      failures,
      timeline,
      timeBuckets,
      sampleIntervalMs,
      latenciesMs: collector.getLatencies(),
    };
  }
}
