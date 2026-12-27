export type TestMode = 'normal' | 'stress' | 'spike' | 'custom';

export interface TrafficStage {
  durationMs: number;
  targetRps: number;
  targetUsers?: number;
}

export interface RateControllerOptions {
  mode?: TestMode;
  durationMs?: number;
  rampDownMs?: number;
  maxUsers?: number;
  stages?: readonly TrafficStage[];
  nowFn?: () => number;
}

interface ResolvedStage {
  startOffsetMs: number;
  endOffsetMs: number;
  startRps: number;
  endRps: number;
  startUsers: number;
  endUsers: number;
}

const MIN_RATE_FLOOR_RATIO = 0.05;

/**
 * Stage-aware traffic controller supporting normal, stress, spike, and custom profiles,
 * including linear ramp-up and ramp-down scheduling.
 */
export class RateController {
  private nextSlotTimeMs: number;
  private readonly mode: TestMode;
  private readonly durationMs: number;
  private readonly rampDownMs: number;
  private readonly stages: ResolvedStage[];
  private readonly nowFn: () => number;

  constructor(
    private readonly targetRate: number,
    private readonly rampUpMs: number,
    private readonly startTimeMs: number,
    options?: RateControllerOptions,
  ) {
    this.nextSlotTimeMs = startTimeMs;
    this.mode = options?.mode ?? 'normal';
    this.rampDownMs = Math.max(0, options?.rampDownMs ?? 0);
    this.nowFn = options?.nowFn ?? (() => performance.now());

    const explicitDuration = options?.durationMs ?? Math.max(rampUpMs + this.rampDownMs, 10_000);
    const defaultMaxUsers = Math.max(1, options?.maxUsers ?? 10);
    this.stages = this.buildStages(explicitDuration, defaultMaxUsers, options?.stages);
    const lastStage = this.stages[this.stages.length - 1];
    this.durationMs = lastStage ? lastStage.endOffsetMs : explicitDuration;
  }

  private buildStages(
    durationMs: number,
    maxUsers: number,
    customStages?: readonly TrafficStage[],
  ): ResolvedStage[] {
    if (this.mode === 'custom' && customStages && customStages.length > 0) {
      let cursor = 0;
      return customStages.map((s) => {
        const startOffsetMs = cursor;
        const endOffsetMs = cursor + s.durationMs;
        cursor = endOffsetMs;
        const users = Math.max(1, s.targetUsers ?? maxUsers);
        return {
          startOffsetMs,
          endOffsetMs,
          startRps: s.targetRps,
          endRps: s.targetRps,
          startUsers: users,
          endUsers: users,
        };
      });
    }

    if (this.mode === 'stress') {
      const rampDown = Math.min(this.rampDownMs, Math.floor(durationMs * 0.25));
      const activeMs = Math.max(100, durationMs - rampDown);
      const stepCount = activeMs >= 400 ? 4 : 2;
      const stepMs = Math.floor(activeMs / stepCount);
      const stages: ResolvedStage[] = [];
      let cursor = 0;
      for (let i = 1; i <= stepCount; i++) {
        const ratio = i / stepCount;
        const end = i === stepCount ? activeMs : cursor + stepMs;
        const rps = Math.max(0.01, this.targetRate * ratio);
        const users = Math.max(1, Math.ceil(maxUsers * ratio));
        stages.push({
          startOffsetMs: cursor,
          endOffsetMs: end,
          startRps: rps,
          endRps: rps,
          startUsers: users,
          endUsers: users,
        });
        cursor = end;
      }
      if (rampDown > 0) {
        stages.push({
          startOffsetMs: activeMs,
          endOffsetMs: durationMs,
          startRps: this.targetRate,
          endRps: Math.max(0.01, this.targetRate * MIN_RATE_FLOOR_RATIO),
          startUsers: maxUsers,
          endUsers: 1,
        });
      }
      return stages;
    }

    if (this.mode === 'spike') {
      const baseRps = Math.max(0.01, this.targetRate * 0.25);
      const baseUsers = Math.max(1, Math.ceil(maxUsers * 0.25));
      const t1 = Math.floor(durationMs * 0.3);
      const t2 = Math.floor(durationMs * 0.6);
      return [
        {
          startOffsetMs: 0,
          endOffsetMs: t1,
          startRps: baseRps,
          endRps: baseRps,
          startUsers: baseUsers,
          endUsers: baseUsers,
        },
        {
          startOffsetMs: t1,
          endOffsetMs: t2,
          startRps: this.targetRate,
          endRps: this.targetRate,
          startUsers: maxUsers,
          endUsers: maxUsers,
        },
        {
          startOffsetMs: t2,
          endOffsetMs: durationMs,
          startRps: baseRps,
          endRps: baseRps,
          startUsers: baseUsers,
          endUsers: baseUsers,
        },
      ];
    }

    // Default 'normal' mode with optional ramp-up and ramp-down
    const stages: ResolvedStage[] = [];
    const safeRampUp = Math.min(this.rampUpMs, durationMs);
    const safeRampDown = Math.min(this.rampDownMs, Math.max(0, durationMs - safeRampUp));
    const steadyEnd = Math.max(safeRampUp, durationMs - safeRampDown);

    if (safeRampUp > 0) {
      stages.push({
        startOffsetMs: 0,
        endOffsetMs: safeRampUp,
        startRps: Math.max(0.001, this.targetRate * MIN_RATE_FLOOR_RATIO),
        endRps: this.targetRate,
        startUsers: 1,
        endUsers: maxUsers,
      });
    }

    if (steadyEnd > safeRampUp || stages.length === 0) {
      stages.push({
        startOffsetMs: safeRampUp,
        endOffsetMs: Math.max(safeRampUp, steadyEnd),
        startRps: this.targetRate,
        endRps: this.targetRate,
        startUsers: maxUsers,
        endUsers: maxUsers,
      });
    }

    if (safeRampDown > 0) {
      stages.push({
        startOffsetMs: steadyEnd,
        endOffsetMs: durationMs,
        startRps: this.targetRate,
        endRps: Math.max(0.001, this.targetRate * MIN_RATE_FLOOR_RATIO),
        startUsers: maxUsers,
        endUsers: 1,
      });
    }

    return stages;
  }

  getTotalDurationMs(): number {
    return this.durationMs;
  }

  getStageCount(): number {
    return this.stages.length;
  }

  getCurrentStageIndex(nowMs: number): number {
    const elapsed = Math.max(0, nowMs - this.startTimeMs);
    for (let i = 0; i < this.stages.length; i++) {
      const stage = this.stages[i]!;
      if (elapsed < stage.endOffsetMs || i === this.stages.length - 1) {
        return i;
      }
    }
    return 0;
  }

  private getStageProgress(stage: ResolvedStage, elapsedMs: number): number {
    const span = stage.endOffsetMs - stage.startOffsetMs;
    if (span <= 0) return 1;
    return Math.min(1, Math.max(0, (elapsedMs - stage.startOffsetMs) / span));
  }

  /**
   * Returns the effective target RPS at the given timestamp, accounting for mode,
   * linear ramp-up, ramp-down, and custom stages.
   */
  getCurrentTargetRate(nowMs: number): number {
    const elapsed = Math.max(0, nowMs - this.startTimeMs);
    const stage = this.stages[this.getCurrentStageIndex(nowMs)]!;
    const t = this.getStageProgress(stage, elapsed);
    const interpolated = stage.startRps + (stage.endRps - stage.startRps) * t;
    return Math.max(0.001, interpolated);
  }

  /**
   * Returns the number of active virtual user slots at the given timestamp.
   */
  getCurrentActiveUsers(maxUsers: number, nowMs: number): number {
    const elapsed = Math.max(0, nowMs - this.startTimeMs);
    const stage = this.stages[this.getCurrentStageIndex(nowMs)]!;
    const t = this.getStageProgress(stage, elapsed);

    if (this.mode === 'normal' && stage.startUsers < stage.endUsers) {
      return Math.min(maxUsers, Math.max(1, Math.ceil(maxUsers * t)));
    }

    const interpolated = stage.startUsers + (stage.endUsers - stage.startUsers) * t;
    return Math.min(maxUsers, Math.max(1, Math.round(interpolated)));
  }

  /**
   * Waits until the next request slot is available according to the current target RPS.
   * Resolves immediately if the signal is aborted.
   */
  async waitForNextSlot(signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) {
      return false;
    }

    const now = this.nowFn();
    const currentRate = this.getCurrentTargetRate(now);
    const intervalMs = 1_000 / currentRate;

    const scheduledTime = Math.max(now, this.nextSlotTimeMs);
    this.nextSlotTimeMs = scheduledTime + intervalMs;

    const delayMs = scheduledTime - now;
    if (delayMs <= 1) {
      return !signal.aborted;
    }

    return new Promise<boolean>((resolve) => {
      const onAbort = () => {
        clearTimeout(timer);
        resolve(false);
      };

      const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve(!signal.aborted);
      }, delayMs);

      signal.addEventListener('abort', onAbort, { once: true });
    });
  }
}
