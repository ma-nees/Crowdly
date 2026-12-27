import type { LoadTestProgress } from '../engine/engine.js';
import { renderDashboard } from './renderer.js';
import type { DashboardOptions, TerminalStream } from './types.js';

const HIDE_CURSOR = '\x1b[?25l';
const SHOW_CURSOR = '\x1b[?25h';
const CLEAR_TO_END = '\x1b[0J';

/**
 * Manages the live terminal dashboard lifecycle, TTY detection, cursor restoration,
 * and flicker-free in-place updates.
 */
export class LiveDashboard {
  private readonly stream: TerminalStream;
  private readonly enabled: boolean;
  private readonly useColor: boolean;
  private active = false;
  private lastLineCount = 0;
  private lastProgress: LoadTestProgress | null = null;

  private readonly onResize = () => {
    if (this.active && this.lastProgress) {
      this.update(this.lastProgress);
    }
  };

  constructor(private readonly options: DashboardOptions) {
    this.stream = options.stream ?? process.stdout;
    const env = options.env ?? process.env;
    const isCI = options.isCI ?? Boolean(env.CI);
    this.enabled = Boolean(this.stream.isTTY) && !isCI && !options.noProgress;
    const noColor = env.NO_COLOR !== undefined && env.NO_COLOR !== '';
    const isDumbTerm = env.TERM === 'dumb';
    this.useColor = this.enabled && !noColor && !isDumbTerm;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  start(): void {
    if (!this.enabled || this.active) {
      return;
    }
    this.active = true;
    this.lastLineCount = 0;
    try {
      this.stream.write(HIDE_CURSOR);
      this.stream.on?.('resize', this.onResize);
    } catch {
      this.stop();
    }
  }

  update(progress: LoadTestProgress): void {
    if (!this.enabled || !this.active) {
      return;
    }
    this.lastProgress = progress;

    try {
      const output = renderDashboard(progress, {
        targetUrl: this.options.targetUrl,
        method: this.options.method,
        columns: this.stream.columns ?? 80,
        useColor: this.useColor,
      });

      const moveUp = this.lastLineCount > 0 ? `\x1b[${this.lastLineCount}A\r` : '\r';
      this.stream.write(`${moveUp}${CLEAR_TO_END}${output}\n`);
      this.lastLineCount = output.split('\n').length;
    } catch {
      // Clean up terminal state if rendering fails; never crash the engine
      this.stop();
    }
  }

  stop(): void {
    if (!this.active) {
      return;
    }
    this.active = false;
    try {
      if (this.stream.off) {
        this.stream.off('resize', this.onResize);
      } else if (this.stream.removeListener) {
        this.stream.removeListener('resize', this.onResize);
      }
      this.stream.write(SHOW_CURSOR);
    } catch {
      // Ignore stream write errors during cleanup
    }
  }
}
