import { z } from 'zod';
import { DEFAULT_CONFIG, SAFETY_LIMITS } from './defaults.js';
import { HttpMethodSchema, parseDurationMs } from './schema.js';

export const CONFIG_FILE_VERSION = 1 as const;

const DurationStringSchema = z.string().refine(
  (val) => {
    try {
      parseDurationMs(val);
      return true;
    } catch {
      return false;
    }
  },
  { message: 'Invalid duration format (expected e.g. 500ms, 30s, 5m, 1h)' },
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
        duration: DurationStringSchema.default('30s'),
        rampUp: DurationStringSchema.default('0s'),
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
        timeout: DurationStringSchema.default('10s'),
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
  .strict();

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
