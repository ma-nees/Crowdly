import { z } from 'zod';
import { DEFAULT_CONFIG, SAFETY_LIMITS } from './defaults.js';
import {
  HttpMethodSchema,
  RetryPolicySchema,
  TargetEnvironmentSchema,
  TestModeSchema,
  ThresholdConfigSchema,
  WorkflowStepSchema,
  parseDurationMs,
} from './schema.js';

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

const DelayDurationSchema = z
  .string()
  .refine((val) => validateDurationRange(val, 0, SAFETY_LIMITS.maxDelayMs), {
    message: `Delay must be between 0ms and ${SAFETY_LIMITS.maxDelayMs}ms`,
  });

const ConfigStageSchema = z
  .object({
    duration: LoadDurationSchema,
    targetRps: z.number().positive().max(SAFETY_LIMITS.maxRate),
    targetUsers: z.number().int().min(1).max(SAFETY_LIMITS.maxUsers).optional(),
  })
  .strict();

const ConfigEndpointSchema = z
  .object({
    url: z.string().url('endpoint.url must be a valid HTTP or HTTPS URL'),
    method: HttpMethodSchema.default(DEFAULT_CONFIG.method),
    headers: z.record(z.string(), z.string()).default({}),
    body: z.unknown().nullable().optional(),
    weight: z.number().int().min(1).max(1_000).default(1),
  })
  .strict();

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
        payloadFile: z.string().min(1).optional(),
        authorized: z.boolean().default(false),
        allowPrivate: z.boolean().default(false),
        environment: TargetEnvironmentSchema.default('development'),
        confirmProduction: z.boolean().default(false),
      })
      .strict(),
    endpoints: z.array(ConfigEndpointSchema).min(1).optional(),
    workflow: z.array(WorkflowStepSchema).min(1).optional(),
    retry: RetryPolicySchema.optional(),
    thresholds: ThresholdConfigSchema.optional(),
    load: z
      .object({
        mode: TestModeSchema.default(DEFAULT_CONFIG.mode),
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
        rampDown: RampUpDurationSchema.default('0s'),
        delay: DelayDurationSchema.default('0s'),
        delayMax: DelayDurationSchema.optional(),
        stages: z.array(ConfigStageSchema).optional(),
      })
      .strict()
      .default({
        mode: DEFAULT_CONFIG.mode,
        users: DEFAULT_CONFIG.users,
        rps: DEFAULT_CONFIG.rate,
        concurrency: DEFAULT_CONFIG.concurrency,
        duration: '30s',
        rampUp: '0s',
        rampDown: '0s',
        delay: '0s',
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
        connectTimeout: TimeoutDurationSchema.optional(),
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
  .refine(
    (data) =>
      parseDurationMs(data.load.rampUp) + parseDurationMs(data.load.rampDown) <=
      parseDurationMs(data.load.duration),
    {
      message: 'load.rampUp + load.rampDown cannot exceed load.duration',
      path: ['load', 'rampDown'],
    },
  )
  .refine(
    (data) => data.load.mode !== 'custom' || (data.load.stages && data.load.stages.length > 0),
    {
      message: 'load.mode "custom" requires at least one stage in load.stages',
      path: ['load', 'stages'],
    },
  )
  .refine(
    (data) => {
      if (!data.load.stages || data.load.stages.length === 0) return true;
      const total = data.load.stages.reduce((acc, s) => acc + parseDurationMs(s.duration), 0);
      return total <= SAFETY_LIMITS.maxDurationMs;
    },
    {
      message: `Total load.stages duration cannot exceed ${SAFETY_LIMITS.maxDurationMs}ms`,
      path: ['load', 'stages'],
    },
  )
  .refine(
    (data) =>
      data.load.delayMax === undefined ||
      parseDurationMs(data.load.delayMax) >= parseDurationMs(data.load.delay),
    {
      message: 'load.delayMax must be >= load.delay',
      path: ['load', 'delayMax'],
    },
  );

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
    allowPrivate: false,
    environment: 'development',
    confirmProduction: false,
  },
  load: {
    mode: 'normal',
    users: 10,
    rps: 10,
    concurrency: 10,
    duration: '30s',
    rampUp: '5s',
    rampDown: '0s',
    delay: '0s',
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
