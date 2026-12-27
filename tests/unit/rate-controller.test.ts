import { describe, expect, it } from 'vitest';
import { RateController } from '../../src/traffic/rate-controller.js';
import { WeightedEndpointSelector } from '../../src/traffic/weighted-selector.js';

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

  it('supports linear ramp-up, steady plateau, and linear ramp-down in normal mode', () => {
    const start = 0;
    const controller = new RateController(100, 1_000, start, {
      mode: 'normal',
      durationMs: 4_000,
      rampDownMs: 1_000,
      maxUsers: 20,
    });

    // Ramp-up [0..1000]
    expect(controller.getCurrentTargetRate(500)).toBeCloseTo(52.5, 1);
    expect(controller.getCurrentActiveUsers(20, 500)).toBe(10);

    // Plateau [1000..3000]
    expect(controller.getCurrentTargetRate(2_000)).toBe(100);
    expect(controller.getCurrentActiveUsers(20, 2_000)).toBe(20);

    // Ramp-down [3000..4000]
    expect(controller.getCurrentTargetRate(3_500)).toBeCloseTo(52.5, 1);
    expect(controller.getCurrentActiveUsers(20, 3_500)).toBe(11);
    expect(controller.getCurrentTargetRate(4_000)).toBeCloseTo(5, 1);
    expect(controller.getCurrentActiveUsers(20, 4_000)).toBe(1);
  });

  it('steps load progressively in stress mode and spikes/recovers in spike mode', () => {
    const stress = new RateController(100, 0, 0, {
      mode: 'stress',
      durationMs: 4_000,
      maxUsers: 40,
    });
    expect(stress.getCurrentTargetRate(100)).toBe(25);
    expect(stress.getCurrentTargetRate(1_100)).toBe(50);
    expect(stress.getCurrentTargetRate(2_100)).toBe(75);
    expect(stress.getCurrentTargetRate(3_100)).toBe(100);

    const spike = new RateController(100, 0, 0, {
      mode: 'spike',
      durationMs: 1_000,
      maxUsers: 20,
    });
    expect(spike.getCurrentTargetRate(100)).toBe(25);
    expect(spike.getCurrentTargetRate(400)).toBe(100);
    expect(spike.getCurrentTargetRate(800)).toBe(25);
  });

  it('follows custom stages and reports stage transitions', () => {
    const custom = new RateController(10, 0, 1_000, {
      mode: 'custom',
      maxUsers: 10,
      stages: [
        { durationMs: 500, targetRps: 20, targetUsers: 4 },
        { durationMs: 1_000, targetRps: 80, targetUsers: 16 },
      ],
    });
    expect(custom.getTotalDurationMs()).toBe(1_500);
    expect(custom.getStageCount()).toBe(2);
    expect(custom.getCurrentStageIndex(1_200)).toBe(0);
    expect(custom.getCurrentTargetRate(1_200)).toBe(20);
    expect(custom.getCurrentActiveUsers(20, 1_200)).toBe(4);
    expect(custom.getCurrentStageIndex(1_600)).toBe(1);
    expect(custom.getCurrentTargetRate(1_600)).toBe(80);
    expect(custom.getCurrentActiveUsers(20, 1_600)).toBe(16);
  });
});

describe('WeightedEndpointSelector', () => {
  it('distributes requests deterministically according to endpoint weights', () => {
    const selector = new WeightedEndpointSelector([
      { url: 'http://127.0.0.1:3000/a', method: 'GET', headers: {}, weight: 3 },
      { url: 'http://127.0.0.1:3000/b', method: 'POST', headers: {}, weight: 1 },
    ]);

    const counts: Record<string, number> = {};
    for (let i = 0; i < 12; i++) {
      const ep = selector.next();
      counts[ep.url] = (counts[ep.url] ?? 0) + 1;
    }
    expect(counts['http://127.0.0.1:3000/a']).toBe(9);
    expect(counts['http://127.0.0.1:3000/b']).toBe(3);
  });
});
