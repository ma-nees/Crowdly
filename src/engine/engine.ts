import { LoadTestConfigSchema, type LoadTestConfig, type LoadTestInput } from '../config/schema.js';
import { MetricsCollector, type MetricsSummary } from '../metrics/collector.js';
import { redactUrl, sanitizeErrorMessage } from '../reports/serializers.js';
import type { FailureRecord, TimelineEvent } from '../reports/types.js';
import { validateTargetSafety } from '../safety/validation.js';
import { RateController } from '../traffic/rate-controller.js';
import { WeightedEndpointSelector } from '../traffic/weighted-selector.js';
import { executeHttpRequest } from './request-executor.js';

const MAX_FAILURE_RECORDS = 1_000;
const MAX_TIMELINE_EVENTS = 500;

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
}

export interface RunOptions {
  onProgress?: (progress: LoadTestProgress) => void;
  progressIntervalMs?: number;
  sensitiveQueryParams?: string[];
}

export interface LoadTestResult {
  config: LoadTestConfig;
  terminationReason: TerminationReason;
  metrics: MetricsSummary;
  failures: FailureRecord[];
  timeline: TimelineEvent[];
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

  constructor(input: LoadTestInput) {
    this.config = LoadTestConfigSchema.parse(input);
    validateTargetSafety(this.config.url, this.config.authorized);
    if (this.config.endpoints) {
      for (const ep of this.config.endpoints) {
        validateTargetSafety(ep.url, this.config.authorized);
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

        const task = executeHttpRequest(requestConfig, this.abortController.signal)
          .then((measurement) => {
            collector.record(measurement);
            if (!measurement.success && failures.length < MAX_FAILURE_RECORDS) {
              failures.push({
                timestamp: new Date().toISOString(),
                endpoint: requestSafeEndpoint,
                method: requestConfig.method,
                statusCode: measurement.statusCode,
                errorCategory: measurement.errorCategory ?? 'unknown',
                errorMessage: sanitizeErrorMessage(
                  measurement.errorMessage ?? 'Request failed',
                  requestSensitiveParams,
                ),
                latencyMs: measurement.latencyMs,
              });
            }
          })
          .finally(() => {
            inFlightCount -= 1;
            inFlightPromises.delete(task);
          });

        inFlightPromises.add(task);
      }

      // Wait for all active in-flight requests to settle or abort cleanly
      await Promise.allSettled(inFlightPromises);
      emitProgress();
    } finally {
      clearTimeout(durationTimer);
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
      latenciesMs: collector.getLatencies(),
    };
  }
}
