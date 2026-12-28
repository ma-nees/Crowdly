/**
 * Default configuration values and hard safety limits for Crowdly.
 */
export const DEFAULT_CONFIG = {
  users: 10,
  rate: 10,
  concurrency: 10,
  durationMs: 10_000,
  rampUpMs: 0,
  rampDownMs: 0,
  maxRequests: 10_000,
  timeoutMs: 10_000,
  method: 'GET' as const,
  mode: 'normal' as const,
  authorized: false,
} as const;

export const SAFETY_LIMITS = {
  maxUsers: 5_000,
  maxRate: 5_000,
  maxConcurrency: 1_000,
  maxDurationMs: 3_600_000, // 1 hour
  maxRequests: 1_000_000,
  minTimeoutMs: 100,
  maxTimeoutMs: 120_000, // 2 minutes
  maxDelayMs: 60_000, // 1 minute
  maxRetries: 5,
  maxPayloadBytes: 5 * 1024 * 1024, // 5 MB
} as const;

export const THRESHOLD_FAILED_EXIT_CODE = 2;
