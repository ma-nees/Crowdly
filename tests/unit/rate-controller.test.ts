import { describe, expect, it } from 'vitest';
import { RateController } from '../../src/traffic/rate-controller.js';

describe('RateController', () => {
  it('never exceeds targetRate during ramp-up even for fractional rates', () => {
    const start = 1_000;
    const controller = new RateController(0.2, 10_000, start);

    for (let elapsed = 0; elapsed <= 12_000; elapsed += 500) {
      const rate = controller.getCurrentTargetRate(start + elapsed);
      expect(rate).toBeLessThanOrEqual(0.2);
      expect(rate).toBeGreaterThan(0);
    }
  });

  it('scales active users linearly during ramp-up up to maxUsers', () => {
    const start = 1_000;
    const controller = new RateController(100, 1_000, start);

    expect(controller.getCurrentActiveUsers(10, start)).toBe(1);
    expect(controller.getCurrentActiveUsers(10, start + 500)).toBe(5);
    expect(controller.getCurrentActiveUsers(10, start + 1_000)).toBe(10);
  });
});
