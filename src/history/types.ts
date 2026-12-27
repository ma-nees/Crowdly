import { z } from 'zod';
import { HttpMethodSchema } from '../config/schema.js';

export const HISTORY_SCHEMA_VERSION = 1 as const;
export const MAX_HISTORY_ENTRIES = 50;

export const HistoryEntrySchema = z.object({
  id: z.string().min(1),
  timestamp: z.string().min(1),
  targetUrl: z.string().min(1),
  method: HttpMethodSchema,
  users: z.number().int().min(1),
  rate: z.number().positive(),
  concurrency: z.number().int().min(1),
  durationMs: z.number().nonnegative(),
  rampUpMs: z.number().nonnegative(),
  maxRequests: z.number().int().min(1),
  timeoutMs: z.number().int().min(1),
  authorized: z.boolean(),
  totalRequests: z.number().int().nonnegative(),
  successfulRequests: z.number().int().nonnegative(),
  failedRequests: z.number().int().nonnegative(),
  elapsedMs: z.number().nonnegative(),
  terminationReason: z.enum(['duration_reached', 'max_requests_reached', 'cancelled']),
  reportPath: z.string().optional(),
  hadSensitiveHeaders: z.boolean(),
});

export const HistoryFileSchema = z.object({
  version: z.literal(HISTORY_SCHEMA_VERSION),
  entries: z.array(HistoryEntrySchema),
});

export type HistoryEntry = z.infer<typeof HistoryEntrySchema>;
export type HistoryFile = z.infer<typeof HistoryFileSchema>;
