/**
 * Controls request pacing (RPS) and virtual user ramp-up over time.
 */
export class RateController {
  private nextSlotTimeMs: number;

  constructor(
    private readonly targetRate: number,
    private readonly rampUpMs: number,
    private readonly startTimeMs: number,
  ) {
    this.nextSlotTimeMs = startTimeMs;
  }

  /**
   * Returns the effective target RPS at the given timestamp, accounting for ramp-up.
   * Starts at 10% of `targetRate` at t=0 (to avoid division-by-zero in interval scheduling)
   * and ramps linearly up to 100% of `targetRate` at `rampUpMs`.
   */
  getCurrentTargetRate(nowMs: number): number {
    if (this.rampUpMs <= 0) {
      return this.targetRate;
    }
    const elapsed = Math.max(0, nowMs - this.startTimeMs);
    if (elapsed >= this.rampUpMs) {
      return this.targetRate;
    }
    const progress = Math.max(0.1, elapsed / this.rampUpMs);
    return Math.min(this.targetRate, this.targetRate * progress);
  }

  /**
   * Returns the number of active virtual user slots at the given timestamp.
   */
  getCurrentActiveUsers(maxUsers: number, nowMs: number): number {
    if (this.rampUpMs <= 0) {
      return maxUsers;
    }
    const elapsed = Math.max(0, nowMs - this.startTimeMs);
    if (elapsed >= this.rampUpMs) {
      return maxUsers;
    }
    return Math.max(1, Math.ceil(maxUsers * (elapsed / this.rampUpMs)));
  }

  /**
   * Waits until the next request slot is available according to the current target RPS.
   * Resolves immediately if the signal is aborted.
   */
  async waitForNextSlot(signal: AbortSignal): Promise<boolean> {
    if (signal.aborted) {
      return false;
    }

    const now = performance.now();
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
