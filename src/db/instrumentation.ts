import { z } from 'zod';

/**
 * Schema for an optional database instrumentation observation emitted by a target app.
 * Crowdly never claims visibility into an uninstrumented database.
 */
export const DbQueryObservationSchema = z.object({
  timestamp: z.string(),
  query: z.string().min(1),
  durationMs: z.number().nonnegative(),
  rowCount: z.number().int().nonnegative().optional(),
  error: z.string().optional(),
  poolActive: z.number().int().nonnegative().optional(),
  poolIdle: z.number().int().nonnegative().optional(),
  poolWaiting: z.number().int().nonnegative().optional(),
});

export type DbQueryObservation = z.infer<typeof DbQueryObservationSchema>;

export interface SlowQueryFinding {
  query: string;
  durationMs: number;
  thresholdMs: number;
  timestamp: string;
}

export interface DbCorrelationSummary {
  totalQueries: number;
  failedQueries: number;
  avgQueryMs: number;
  maxQueryMs: number;
  slowQueryThresholdMs: number;
  slowQueries: SlowQueryFinding[];
  peakPoolActive?: number;
  peakPoolWaiting?: number;
  correlationNote: string;
}

/**
 * Redacts string literals, numeric tokens, and common secrets from SQL query strings.
 */
export function redactSqlQuery(query: string): string {
  return query
    .replace(/'([^'\\]|\\.)*'/g, "'[REDACTED]'")
    .replace(/(password|secret|token|api_key)\s*=\s*\S+/gi, '$1=[REDACTED]')
    .replace(/\b[0-9a-f]{32,}\b/gi, '[REDACTED_HEX]');
}

/**
 * Parses and validates database instrumentation observations from JSON/NDJSON lines.
 */
export function parseDbObservations(raw: string): DbQueryObservation[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const parsed: unknown[] = trimmed.startsWith('[')
    ? (JSON.parse(trimmed) as unknown[])
    : trimmed
        .split(/\r?\n/)
        .filter((line) => line.trim().length > 0)
        .map((line) => JSON.parse(line) as unknown);

  return parsed.map((entry) => {
    const validated = DbQueryObservationSchema.parse(entry);
    return {
      ...validated,
      query: redactSqlQuery(validated.query),
      ...(validated.error ? { error: redactSqlQuery(validated.error) } : {}),
    };
  });
}

/**
 * Correlates validated database instrumentation observations with HTTP load-test results.
 */
export function analyzeDbInstrumentation(
  observations: DbQueryObservation[],
  options?: { slowQueryThresholdMs?: number; httpP95Ms?: number },
): DbCorrelationSummary {
  const slowQueryThresholdMs = options?.slowQueryThresholdMs ?? 100;
  if (observations.length === 0) {
    return {
      totalQueries: 0,
      failedQueries: 0,
      avgQueryMs: 0,
      maxQueryMs: 0,
      slowQueryThresholdMs,
      slowQueries: [],
      correlationNote:
        'No database instrumentation observations supplied; uninstrumented databases cannot be inspected.',
    };
  }

  let sumMs = 0;
  let maxMs = 0;
  let failedQueries = 0;
  let peakPoolActive: number | undefined;
  let peakPoolWaiting: number | undefined;
  const slowQueries: SlowQueryFinding[] = [];

  for (const obs of observations) {
    sumMs += obs.durationMs;
    if (obs.durationMs > maxMs) maxMs = obs.durationMs;
    if (obs.error) failedQueries += 1;
    if (obs.durationMs >= slowQueryThresholdMs) {
      slowQueries.push({
        query: redactSqlQuery(obs.query),
        durationMs: obs.durationMs,
        thresholdMs: slowQueryThresholdMs,
        timestamp: obs.timestamp,
      });
    }
    if (obs.poolActive !== undefined) {
      peakPoolActive = Math.max(peakPoolActive ?? 0, obs.poolActive);
    }
    if (obs.poolWaiting !== undefined) {
      peakPoolWaiting = Math.max(peakPoolWaiting ?? 0, obs.poolWaiting);
    }
  }

  const avgQueryMs = sumMs / observations.length;
  const correlationNote =
    options?.httpP95Ms !== undefined && maxMs >= slowQueryThresholdMs
      ? `Observed ${slowQueries.length} slow DB quer${slowQueries.length === 1 ? 'y' : 'ies'} (>=${slowQueryThresholdMs}ms) alongside HTTP P95 of ${options.httpP95Ms.toFixed(1)}ms. Verify query plans and indexes; correlation does not prove sole root cause.`
      : `Analyzed ${observations.length} instrumented DB queries (avg ${avgQueryMs.toFixed(1)}ms, max ${maxMs.toFixed(1)}ms).`;

  return {
    totalQueries: observations.length,
    failedQueries,
    avgQueryMs,
    maxQueryMs: maxMs,
    slowQueryThresholdMs,
    slowQueries,
    ...(peakPoolActive !== undefined ? { peakPoolActive } : {}),
    ...(peakPoolWaiting !== undefined ? { peakPoolWaiting } : {}),
    correlationNote,
  };
}
