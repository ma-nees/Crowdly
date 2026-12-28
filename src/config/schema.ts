import { z } from 'zod';
import { DEFAULT_CONFIG, SAFETY_LIMITS } from './defaults.js';

export const HttpMethodSchema = z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
export type HttpMethod = z.infer<typeof HttpMethodSchema>;

export const TestModeSchema = z.enum(['normal', 'stress', 'spike', 'custom']);
export type TestMode = z.infer<typeof TestModeSchema>;

export const TargetEnvironmentSchema = z.enum(['development', 'staging', 'production']);
export type TargetEnvironment = z.infer<typeof TargetEnvironmentSchema>;

export const TrafficStageSchema = z.object({
  durationMs: z
    .number()
    .int()
    .min(100, 'Stage duration must be at least 100ms')
    .max(
      SAFETY_LIMITS.maxDurationMs,
      `Stage duration cannot exceed ${SAFETY_LIMITS.maxDurationMs}ms`,
    ),
  targetRps: z
    .number()
    .positive('Stage targetRps must be greater than 0')
    .max(SAFETY_LIMITS.maxRate, `Stage targetRps cannot exceed ${SAFETY_LIMITS.maxRate} RPS`),
  targetUsers: z
    .number()
    .int()
    .min(1, 'Stage targetUsers must be at least 1')
    .max(SAFETY_LIMITS.maxUsers, `Stage targetUsers cannot exceed ${SAFETY_LIMITS.maxUsers}`)
    .optional(),
});

export const WeightedEndpointSchema = z.object({
  url: z.string().url('Endpoint URL must be a valid HTTP or HTTPS URL'),
  method: HttpMethodSchema.default(DEFAULT_CONFIG.method),
  headers: z.record(z.string(), z.string()).default({}),
  body: z.unknown().optional(),
  weight: z.number().int().min(1, 'Endpoint weight must be at least 1').max(1_000).default(1),
  sensitiveQueryParams: z.array(z.string()).optional(),
});

export type WeightedEndpoint = z.infer<typeof WeightedEndpointSchema>;

export const RetryPolicySchema = z
  .object({
    maxRetries: z
      .number()
      .int()
      .min(0)
      .max(SAFETY_LIMITS.maxRetries, `maxRetries cannot exceed ${SAFETY_LIMITS.maxRetries}`)
      .default(0),
    backoffMs: z.number().int().min(10).max(30_000).default(100),
    maxBackoffMs: z.number().int().min(10).max(60_000).default(5_000),
    jitter: z.boolean().default(true),
    retryOnStatuses: z.array(z.number().int().min(100).max(599)).default([429, 502, 503, 504]),
    retryOnNetworkError: z.boolean().default(true),
    allowUnsafeMethods: z.boolean().default(false),
  })
  .refine((r) => r.maxBackoffMs >= r.backoffMs, {
    message: 'retry.maxBackoffMs must be >= retry.backoffMs',
    path: ['maxBackoffMs'],
  });

export type RetryPolicy = z.infer<typeof RetryPolicySchema>;

export const WorkflowExtractRuleSchema = z.object({
  from: z.enum(['json', 'header', 'cookie']),
  path: z.string().min(1, 'Extraction path must not be empty'),
  as: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'Variable name must be alphanumeric/underscore'),
  required: z.boolean().default(true),
});

export type WorkflowExtractRule = z.infer<typeof WorkflowExtractRuleSchema>;

export const WorkflowStepSchema = z
  .object({
    name: z.string().min(1).optional(),
    url: z.string().min(1, 'Workflow step URL is required'),
    method: HttpMethodSchema.default(DEFAULT_CONFIG.method),
    headers: z.record(z.string(), z.string()).default({}),
    query: z.record(z.string(), z.string()).optional(),
    body: z.unknown().optional(),
    extract: z.array(WorkflowExtractRuleSchema).optional(),
    thinkTimeMs: z.number().int().min(0).max(SAFETY_LIMITS.maxDelayMs).optional(),
    thinkTimeMaxMs: z.number().int().min(0).max(SAFETY_LIMITS.maxDelayMs).optional(),
  })
  .refine((s) => s.thinkTimeMaxMs === undefined || s.thinkTimeMaxMs >= (s.thinkTimeMs ?? 0), {
    message: 'thinkTimeMaxMs must be >= thinkTimeMs',
    path: ['thinkTimeMaxMs'],
  });

export type WorkflowStep = z.infer<typeof WorkflowStepSchema>;

export const ThresholdConfigSchema = z
  .object({
    maxErrorRatePercent: z.number().min(0).max(100).optional(),
    minAchievedRps: z.number().positive().optional(),
    maxAvgLatencyMs: z.number().positive().optional(),
    maxP95LatencyMs: z.number().positive().optional(),
    maxP99LatencyMs: z.number().positive().optional(),
    minSuccessfulRequests: z.number().int().min(0).optional(),
  })
  .strict();

export type ThresholdConfig = z.infer<typeof ThresholdConfigSchema>;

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
    rampDownMs: z
      .number()
      .int()
      .min(0, 'Ramp-down duration cannot be negative')
      .default(DEFAULT_CONFIG.rampDownMs),
    mode: TestModeSchema.default(DEFAULT_CONFIG.mode),
    stages: z.array(TrafficStageSchema).optional(),
    endpoints: z.array(WeightedEndpointSchema).min(1).optional(),
    workflow: z.array(WorkflowStepSchema).min(1).optional(),
    requestDelayMs: z.number().int().min(0).max(SAFETY_LIMITS.maxDelayMs).default(0),
    requestDelayMaxMs: z.number().int().min(0).max(SAFETY_LIMITS.maxDelayMs).optional(),
    retry: RetryPolicySchema.optional(),
    thresholds: ThresholdConfigSchema.optional(),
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
    connectTimeoutMs: z
      .number()
      .int()
      .min(
        SAFETY_LIMITS.minTimeoutMs,
        `Connect timeout must be at least ${SAFETY_LIMITS.minTimeoutMs}ms`,
      )
      .max(
        SAFETY_LIMITS.maxTimeoutMs,
        `Connect timeout cannot exceed ${SAFETY_LIMITS.maxTimeoutMs}ms`,
      )
      .optional(),
    authorized: z.boolean().default(DEFAULT_CONFIG.authorized),
    allowPrivate: z.boolean().default(false),
    environment: TargetEnvironmentSchema.default('development'),
    confirmProduction: z.boolean().default(false),
  })
  .refine((data) => data.rampUpMs + data.rampDownMs <= data.durationMs, {
    message: 'Ramp-up + ramp-down duration cannot exceed total test duration',
    path: ['rampDownMs'],
  })
  .refine(
    (data) => data.mode !== 'custom' || (data.stages !== undefined && data.stages.length > 0),
    {
      message: 'Custom mode requires at least one traffic stage',
      path: ['stages'],
    },
  )
  .refine(
    (data) => {
      if (!data.stages || data.stages.length === 0) return true;
      const totalMs = data.stages.reduce((acc, s) => acc + s.durationMs, 0);
      return totalMs <= SAFETY_LIMITS.maxDurationMs;
    },
    {
      message: `Total stages duration cannot exceed ${SAFETY_LIMITS.maxDurationMs}ms`,
      path: ['stages'],
    },
  )
  .refine(
    (data) => data.requestDelayMaxMs === undefined || data.requestDelayMaxMs >= data.requestDelayMs,
    {
      message: 'requestDelayMaxMs must be >= requestDelayMs',
      path: ['requestDelayMaxMs'],
    },
  );

export type LoadTestConfig = z.infer<typeof LoadTestConfigSchema>;
export type LoadTestInput = z.input<typeof LoadTestConfigSchema>;
