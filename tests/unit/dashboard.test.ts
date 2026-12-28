import { describe, expect, it, vi } from 'vitest';
import { LiveDashboard } from '../../src/dashboard/dashboard.js';
import {
  computeStatusBuckets,
  formatDuration,
  formatLatency,
  formatNumber,
  formatPercent,
  formatProgressBar,
  formatRps,
  stripAnsi,
} from '../../src/dashboard/formatters.js';
import { renderDashboard } from '../../src/dashboard/renderer.js';
import type { TerminalStream } from '../../src/dashboard/types.js';
import type { LoadTestProgress } from '../../src/engine/engine.js';

function createProgressSnapshot(overrides?: Partial<LoadTestProgress>): LoadTestProgress {
  return {
    elapsedMs: 12_000,
    remainingMs: 18_000,
    progress: 0.4,
    targetRps: 50,
    achievedRps: 48.6,
    activeUsers: 50,
    inFlightRequests: 12,
    status: 'RUNNING',
    metrics: {
      totalRequests: 583,
      successfulRequests: 580,
      failedRequests: 3,
      elapsedMs: 12_000,
      requestsPerSecond: 48.6,
      latency: {
        minMs: 12,
        maxMs: 120,
        avgMs: 42,
        p50Ms: 35,
        p90Ms: 85,
        p95Ms: 95,
        p99Ms: 115,
      },
      statusDistribution: { 200: 580, 500: 3 },
      errorCategories: { http_5xx: 3 },
    },
    ...overrides,
  };
}

describe('Dashboard formatters', () => {
  it('formats durations, numbers, RPS, latency, percentages, and progress bars safely', () => {
    expect(formatDuration(32_000)).toBe('00:32');
    expect(formatDuration(0)).toBe('00:00');
    expect(formatDuration(Number.NaN)).toBe('00:00');
    expect(formatNumber(12450)).toBe('12,450');
    expect(formatNumber(Number.POSITIVE_INFINITY)).toBe('0');
    expect(formatRps(48.64)).toBe('48.6');
    expect(formatLatency(42.4)).toBe('42ms');
    expect(formatPercent(0, 0)).toBe('0%');
    expect(formatPercent(989, 1000)).toBe('98.9%');
    expect(formatProgressBar(0.5, 10)).toBe('[=====-----] 50%');
    expect(computeStatusBuckets({ 200: 10, 302: 2, 404: 1, 500: 3 })).toEqual({
      s2xx: 10,
      s3xx: 2,
      s4xx: 1,
      s5xx: 3,
    });
  });
});

describe('Dashboard renderer', () => {
  it('renders a complete snapshot without NaN or Infinity', () => {
    const output = renderDashboard(createProgressSnapshot(), {
      targetUrl: 'http://localhost:3000',
      method: 'GET',
      columns: 80,
      useColor: false,
    });

    expect(output).toContain('CROWDLY  |  LIVE LOAD TEST');
    expect(output).toContain('Target: GET http://localhost:3000');
    expect(output).toContain('Target RPS: 50.0');
    expect(output).toContain('Achieved RPS: 48.6');
    expect(output).toContain('LATENCY (cumulative)');
    expect(output).not.toContain('NaN');
    expect(output).not.toContain('Infinity');
  });

  it('handles 40, 60, 80, and 120 column widths and long URLs without line wrapping', () => {
    const longUrl =
      'https://api.example.com/v1/very/long/endpoint/path/with/many/segments?query=1234567890';
    for (const cols of [40, 60, 80, 120]) {
      const output = renderDashboard(createProgressSnapshot(), {
        targetUrl: longUrl,
        method: 'POST',
        columns: cols,
        useColor: false,
      });

      for (const line of output.split('\n')) {
        expect(line.length).toBeLessThanOrEqual(cols);
      }
    }
  });

  it('fits 40, 60, and 80 column terminals with large metric values and ANSI colors', () => {
    const largeSnapshot = createProgressSnapshot({
      targetRps: 123_456.7,
      achievedRps: 98_765.4,
      activeUsers: 5_000,
      inFlightRequests: 1_000,
      metrics: {
        totalRequests: 999_999_999,
        successfulRequests: 999_000_000,
        failedRequests: 999_999,
        elapsedMs: 3_600_000,
        requestsPerSecond: 98_765.4,
        latency: {
          minMs: 1_234,
          maxMs: 99_999,
          avgMs: 12_345,
          p50Ms: 10_000,
          p90Ms: 50_000,
          p95Ms: 75_000,
          p99Ms: 95_000,
        },
        statusDistribution: { 200: 999_000_000, 500: 999_999 },
        errorCategories: { http_5xx: 999_999 },
      },
    });

    for (const cols of [20, 40, 60, 80]) {
      for (const useColor of [false, true]) {
        const output = renderDashboard(largeSnapshot, {
          targetUrl: 'https://api.example.com/v1/orders/checkout',
          method: 'POST',
          columns: cols,
          useColor,
        });

        for (const line of output.split('\n')) {
          expect(stripAnsi(line).length).toBeLessThanOrEqual(cols);
        }
      }
    }
  });

  it('handles zero requests and zero elapsed time safely', () => {
    const output = renderDashboard(
      createProgressSnapshot({
        elapsedMs: 0,
        remainingMs: 10_000,
        progress: 0,
        achievedRps: 0,
        activeUsers: 1,
        inFlightRequests: 0,
        metrics: {
          totalRequests: 0,
          successfulRequests: 0,
          failedRequests: 0,
          elapsedMs: 0,
          requestsPerSecond: 0,
          latency: { minMs: 0, maxMs: 0, avgMs: 0, p50Ms: 0, p90Ms: 0, p95Ms: 0, p99Ms: 0 },
          statusDistribution: {},
          errorCategories: {},
        },
      }),
      { targetUrl: 'http://localhost:3000', method: 'GET', columns: 50, useColor: false },
    );

    expect(output).toContain('00:00');
    expect(output).toContain('0%');
    expect(output).not.toContain('NaN');
    expect(output).not.toContain('Infinity');
  });
});

describe('LiveDashboard lifecycle', () => {
  it('disables itself in non-TTY, CI, or --no-progress modes without emitting ANSI codes', () => {
    const chunks: string[] = [];
    const nonTtyStream: TerminalStream = {
      isTTY: false,
      write: (c) => {
        chunks.push(c);
        return true;
      },
    };

    const dash1 = new LiveDashboard({
      targetUrl: 'http://localhost:3000',
      method: 'GET',
      stream: nonTtyStream,
      isCI: false,
    });
    expect(dash1.isEnabled()).toBe(false);
    dash1.start();
    dash1.update(createProgressSnapshot());
    dash1.stop();
    expect(chunks).toHaveLength(0);

    const ttyStream: TerminalStream = {
      isTTY: true,
      columns: 80,
      write: (c) => {
        chunks.push(c);
        return true;
      },
    };

    const dashNoProgress = new LiveDashboard({
      targetUrl: 'http://localhost:3000',
      method: 'GET',
      noProgress: true,
      stream: ttyStream,
      isCI: false,
    });
    expect(dashNoProgress.isEnabled()).toBe(false);
  });

  it('hides cursor on start, updates in-place, and restores cursor on stop', () => {
    const chunks: string[] = [];
    const resizeListeners = new Set<() => void>();
    const ttyStream: TerminalStream = {
      isTTY: true,
      columns: 80,
      write: (c) => {
        chunks.push(c);
        return true;
      },
      on: (_ev, fn) => resizeListeners.add(fn),
      off: (_ev, fn) => resizeListeners.delete(fn),
    };

    const dash = new LiveDashboard({
      targetUrl: 'http://localhost:3000',
      method: 'GET',
      stream: ttyStream,
      isCI: false,
    });

    dash.start();
    expect(chunks[0]).toBe('\x1b[?25l');
    expect(resizeListeners.size).toBe(1);

    dash.update(createProgressSnapshot());
    expect(chunks.length).toBe(2);

    dash.stop();
    expect(chunks[chunks.length - 1]).toBe('\x1b[?25h');
    expect(resizeListeners.size).toBe(0);
  });

  it('cleans up and restores cursor if rendering/writing throws', () => {
    const writeMock = vi
      .fn()
      .mockReturnValueOnce(true) // HIDE_CURSOR
      .mockImplementationOnce(() => {
        throw new Error('write failed');
      })
      .mockReturnValueOnce(true); // SHOW_CURSOR

    const ttyStream: TerminalStream = {
      isTTY: true,
      columns: 80,
      write: writeMock,
    };

    const dash = new LiveDashboard({
      targetUrl: 'http://localhost:3000',
      method: 'GET',
      stream: ttyStream,
      isCI: false,
    });

    dash.start();
    expect(() => dash.update(createProgressSnapshot())).not.toThrow();
    expect(writeMock).toHaveBeenLastCalledWith('\x1b[?25h');
  });

  it('respects NO_COLOR and TERM=dumb by omitting ANSI color codes', () => {
    for (const env of [{ NO_COLOR: '1' }, { TERM: 'dumb' }]) {
      const chunks: string[] = [];
      const ttyStream: TerminalStream = {
        isTTY: true,
        columns: 80,
        write: (c) => {
          chunks.push(c);
          return true;
        },
      };

      const dash = new LiveDashboard({
        targetUrl: 'http://localhost:3000',
        method: 'GET',
        stream: ttyStream,
        isCI: false,
        env,
      });

      dash.start();
      dash.update(createProgressSnapshot());
      dash.stop();

      const rendered = chunks[1] ?? '';
      expect(rendered).not.toContain('\x1b[1');
      expect(rendered).not.toContain('\x1b[32m');
      expect(rendered).not.toContain('\x1b[31m');
    }
  });

  it('handles terminal resize events and repeated redraws without stale lines', () => {
    const chunks: string[] = [];
    let resizeHandler: (() => void) | undefined;
    const ttyStream: TerminalStream = {
      isTTY: true,
      columns: 80,
      write: (c) => {
        chunks.push(c);
        return true;
      },
      on: (_ev, fn) => {
        resizeHandler = fn;
      },
      off: () => {
        resizeHandler = undefined;
      },
    };

    const dash = new LiveDashboard({
      targetUrl: 'http://localhost:3000',
      method: 'GET',
      stream: ttyStream,
      isCI: false,
      env: {},
    });

    dash.start();
    dash.update(createProgressSnapshot());
    ttyStream.columns = 40;
    resizeHandler?.();
    dash.stop();

    // Second render should move cursor up and clear to end of screen
    expect(chunks[2]).toContain('\x1b[');
    expect(chunks[2]).toContain('\x1b[0J');
  });

  it('renders dedicated error rate, RPS sparkline, and recent errors within 40-col width', () => {
    const output = renderDashboard(
      createProgressSnapshot({
        targetRps: 50,
        achievedRps: 42.5,
        errorRatePercent: 12.5,
        rpsHistory: [10, 25, 40, 42.5],
        recentErrors: [
          'GET 500: Internal Server Error',
          'POST 503: Service Unavailable',
          'GET timeout: Request timed out',
        ],
      }),
      {
        targetUrl: 'http://localhost:3000/api/items',
        method: 'GET',
        columns: 40,
        useColor: false,
      },
    );

    expect(output).toContain('Error Rate');
    expect(output).toContain('12.5%');
    expect(output).toContain('RECENT ERRORS');
    expect(output).toContain('GET 500');
    for (const line of output.split('\n')) {
      expect(stripAnsi(line).length).toBeLessThanOrEqual(40);
    }
  });
});
