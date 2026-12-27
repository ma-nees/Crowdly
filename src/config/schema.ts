import { z } from 'zod';
import { DEFAULT_CONFIG, SAFETY_LIMITS } from './defaults.js';

export const HttpMethodSchema = z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
export type HttpMethod = z.infer<typeof HttpMethodSchema>;

/**
 * Parses a duration string (e.g., "500ms", "30s", "5m", "1h") or number (ms) into milliseconds.
 */
export function parseDurationMs(value: string | number): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) {
      throw new Error(`Invalid duration: ${value}`);
    }
    return Math.floor(value);
  }

  const trimmed = value.trim().toLowerCase();
  const match = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h)?$/.exec(trimmed);
  if (!match) {
    throw new Error(`Invalid duration format: "${value}". Expected e.g. 500ms, 30s, 5m, 1h.`);
  }

  const amount = Number(match[1]);
  const unit = match[2] ?? 'ms';

  const multipliers: Record<string, number> = {
    ms: 1,
    s: 1_000,
    m: 60_000,
    h: 3_600_000,
  };

  const multiplier = multipliers[unit];
  if (multiplier === undefined) {
    throw new Error(`Unsupported duration unit: "${unit}"`);
  }

  return Math.floor(amount * multiplier);
}

export const LoadTestConfigSchema = z
  .object({
    url: z.string().url('Target must be a valid HTTP or HTTPS URL'),
    method: HttpMethodSchema.default(DEFAULT_CONFIG.method),
    headers: z.record(z.string(), z.string()).default({}),
    body: z.unknown().optional(),
    users: z
      .number()
      .int()
      .min(1, 'Virtual users must be at least 1')
      .max(SAFETY_LIMITS.maxUsers, `Virtual users cannot exceed ${SAFETY_LIMITS.maxUsers}`)
      .default(DEFAULT_CONFIG.users),
    rate: z
      .number()
      .positive('Request rate (RPS) must be greater than 0')
      .max(SAFETY_LIMITS.maxRate, `Request rate cannot exceed ${SAFETY_LIMITS.maxRate} RPS`)
      .default(DEFAULT_CONFIG.rate),
    concurrency: z
      .number()
      .int()
      .min(1, 'Concurrency must be at least 1')
      .max(
        SAFETY_LIMITS.maxConcurrency,
        `Concurrency cannot exceed ${SAFETY_LIMITS.maxConcurrency}`,
      )
      .default(DEFAULT_CONFIG.concurrency),
    durationMs: z
      .number()
      .int()
      .min(100, 'Duration must be at least 100ms')
      .max(SAFETY_LIMITS.maxDurationMs, `Duration cannot exceed ${SAFETY_LIMITS.maxDurationMs}ms`)
      .default(DEFAULT_CONFIG.durationMs),
    rampUpMs: z
      .number()
      .int()
      .min(0, 'Ramp-up duration cannot be negative')
      .default(DEFAULT_CONFIG.rampUpMs),
    maxRequests: z
      .number()
      .int()
      .min(1, 'Max requests must be at least 1')
      .max(SAFETY_LIMITS.maxRequests, `Max requests cannot exceed ${SAFETY_LIMITS.maxRequests}`)
      .default(DEFAULT_CONFIG.maxRequests),
    timeoutMs: z
      .number()
      .int()
      .min(SAFETY_LIMITS.minTimeoutMs, `Timeout must be at least ${SAFETY_LIMITS.minTimeoutMs}ms`)
      .max(SAFETY_LIMITS.maxTimeoutMs, `Timeout cannot exceed ${SAFETY_LIMITS.maxTimeoutMs}ms`)
      .default(DEFAULT_CONFIG.timeoutMs),
    authorized: z.boolean().default(DEFAULT_CONFIG.authorized),
  })
  .refine((data) => data.rampUpMs <= data.durationMs, {
    message: 'Ramp-up duration cannot exceed total test duration',
    path: ['rampUpMs'],
  });

export type LoadTestConfig = z.infer<typeof LoadTestConfigSchema>;
export type LoadTestInput = z.input<typeof LoadTestConfigSchema>;
