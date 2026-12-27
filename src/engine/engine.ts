import { LoadTestConfigSchema, type LoadTestConfig, type LoadTestInput } from '../config/schema.js';
import { MetricsCollector, type MetricsSummary } from '../metrics/collector.js';
import { validateTargetSafety } from '../safety/validation.js';
import { RateController } from '../traffic/rate-controller.js';
import { executeHttpRequest } from './request-executor.js';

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
}

export interface LoadTestResult {
  config: LoadTestConfig;
  terminationReason: TerminationReason;
  metrics: MetricsSummary;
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
    const rateController = new RateController(this.config.rate, this.config.rampUpMs, startTimeMs);

    const durationTimer = setTimeout(() => {
      if (!this.abortController.signal.aborted) {
        this.terminationReason = 'duration_reached';
        this.abortController.abort();
      }
    }, this.config.durationMs);

    let scheduledCount = 0;
    let inFlightCount = 0;
    const inFlightPromises = new Set<Promise<void>>();

    const emitProgress = () => {
      if (!options?.onProgress) {
        return;
      }
      const nowMs = performance.now();
      const elapsedMs = Math.max(0, nowMs - startTimeMs);
      const remainingMs = Math.max(0, this.config.durationMs - elapsedMs);
      const timeProgress = Math.min(1, elapsedMs / this.config.durationMs);
      const countProgress = Math.min(1, scheduledCount / this.config.maxRequests);
      const progress = Math.max(timeProgress, countProgress);
      const summary = collector.summarize(elapsedMs);

      try {
        options.onProgress({
          elapsedMs,
          remainingMs,
          progress,
          targetRps: this.config.rate,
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

        scheduledCount += 1;
        inFlightCount += 1;

        const task = executeHttpRequest(this.config, this.abortController.signal)
          .then((measurement) => {
            collector.record(measurement);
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
    return {
      config: this.config,
      terminationReason: this.terminationReason ?? 'duration_reached',
      metrics: collector.summarize(elapsedMs),
    };
  }
}
