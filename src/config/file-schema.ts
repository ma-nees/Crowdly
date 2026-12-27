import { z } from 'zod';
import { DEFAULT_CONFIG, SAFETY_LIMITS } from './defaults.js';
import { HttpMethodSchema, parseDurationMs } from './schema.js';

export const CONFIG_FILE_VERSION = 1 as const;

function validateDurationRange(val: string, minMs: number, maxMs: number): boolean {
  try {
    const ms = parseDurationMs(val);
    return Number.isFinite(ms) && ms >= minMs && ms <= maxMs;
  } catch {
    return false;
  }
}

const LoadDurationSchema = z
  .string()
  .refine((val) => validateDurationRange(val, 100, SAFETY_LIMITS.maxDurationMs), {
    message: `Duration must be between 100ms and ${SAFETY_LIMITS.maxDurationMs}ms`,
  });

const RampUpDurationSchema = z
  .string()
  .refine((val) => validateDurationRange(val, 0, SAFETY_LIMITS.maxDurationMs), {
    message: `Ramp-up duration must be between 0ms and ${SAFETY_LIMITS.maxDurationMs}ms`,
  });

const TimeoutDurationSchema = z
  .string()
  .refine(
    (val) => validateDurationRange(val, SAFETY_LIMITS.minTimeoutMs, SAFETY_LIMITS.maxTimeoutMs),
    {
      message: `Timeout must be between ${SAFETY_LIMITS.minTimeoutMs}ms and ${SAFETY_LIMITS.maxTimeoutMs}ms`,
    },
  );

export const CrowdlyConfigFileSchema = z
  .object({
    version: z.literal(CONFIG_FILE_VERSION, {
      message: `Unsupported configuration version. Expected version ${CONFIG_FILE_VERSION}.`,
    }),
    name: z.string().min(1).default('Crowdly Load Test'),
    target: z
      .object({
        url: z.string().url('target.url must be a valid HTTP or HTTPS URL'),
        method: HttpMethodSchema.default(DEFAULT_CONFIG.method),
        headers: z.record(z.string(), z.string()).default({}),
        body: z.unknown().nullable().optional(),
        authorized: z.boolean().default(false),
      })
      .strict(),
    load: z
      .object({
        users: z.number().int().min(1).max(SAFETY_LIMITS.maxUsers).default(DEFAULT_CONFIG.users),
        rps: z.number().positive().max(SAFETY_LIMITS.maxRate).default(DEFAULT_CONFIG.rate),
        concurrency: z
          .number()
          .int()
          .min(1)
          .max(SAFETY_LIMITS.maxConcurrency)
          .default(DEFAULT_CONFIG.concurrency),
        duration: LoadDurationSchema.default('30s'),
        rampUp: RampUpDurationSchema.default('0s'),
      })
      .strict()
      .default({
        users: DEFAULT_CONFIG.users,
        rps: DEFAULT_CONFIG.rate,
        concurrency: DEFAULT_CONFIG.concurrency,
        duration: '30s',
        rampUp: '0s',
      }),
    limits: z
      .object({
        maxRequests: z
          .number()
          .int()
          .min(1)
          .max(SAFETY_LIMITS.maxRequests)
          .default(DEFAULT_CONFIG.maxRequests),
        timeout: TimeoutDurationSchema.default('10s'),
      })
      .strict()
      .default({
        maxRequests: DEFAULT_CONFIG.maxRequests,
        timeout: '10s',
      }),
    report: z
      .object({
        enabled: z.boolean().default(false),
        output: z.string().min(1).optional(),
      })
      .strict()
      .default({ enabled: false }),
  })
  .strict()
  .refine((data) => parseDurationMs(data.load.rampUp) <= parseDurationMs(data.load.duration), {
    message: 'load.rampUp cannot exceed load.duration',
    path: ['load', 'rampUp'],
  });

export type CrowdlyConfigFile = z.infer<typeof CrowdlyConfigFileSchema>;

export const DEFAULT_CONFIG_FILE: CrowdlyConfigFile = {
  version: CONFIG_FILE_VERSION,
  name: 'API Load Test',
  target: {
    url: 'http://localhost:3000/api/health',
    method: 'GET',
    headers: {},
    body: null,
    authorized: false,
  },
  load: {
    users: 10,
    rps: 10,
    concurrency: 10,
    duration: '30s',
    rampUp: '5s',
  },
  limits: {
    maxRequests: 1000,
    timeout: '10s',
  },
  report: {
    enabled: true,
    output: './crowdly-reports',
  },
};
