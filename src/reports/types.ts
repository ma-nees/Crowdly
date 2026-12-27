import type { HttpMethod } from '../config/schema.js';
import type { TerminationReason } from '../engine/engine.js';
import type { ErrorCategory } from '../metrics/collector.js';
import type { LatencyStats } from '../metrics/statistics.js';

export const REPORT_SCHEMA_VERSION = '1.0' as const;

export interface FailureRecord {
  timestamp: string;
  endpoint: string;
  method: HttpMethod;
  statusCode?: number;
  errorCategory: ErrorCategory;
  errorMessage: string;
  latencyMs: number;
}

export interface TimelineEvent {
  timestamp: string;
  elapsedMs: number;
  event: string;
  details?: string;
}

export interface PerformanceInsight {
  severity: 'info' | 'warning' | 'critical';
  title: string;
  observation: string;
  hypothesis?: string;
}

export interface ReportData {
  schemaVersion: typeof REPORT_SCHEMA_VERSION;
  metadata: {
    tool: 'crowdly';
    generatedAt: string;
    startedAt: string;
    endedAt: string;
    durationMs: number;
  };
  target: {
    url: string;
    method: HttpMethod;
  };
  configuration: {
    users: number;
    rate: number;
    concurrency: number;
    durationMs: number;
    rampUpMs: number;
    maxRequests: number;
    timeoutMs: number;
    headers: Record<string, string>;
    hasBody: boolean;
  };
  summary: {
    totalRequests: number;
    successfulRequests: number;
    failedRequests: number;
    errorRatePercent: number;
    requestsPerSecond: number;
  };
  latency: LatencyStats;
  statusCodes: Record<number, number>;
  errors: Partial<Record<ErrorCategory, number>>;
  insights: PerformanceInsight[];
  termination: {
    reason: TerminationReason;
  };
}

export interface ReportGeneratorOptions {
  outputDir?: string;
  overwrite?: boolean;
  startedAt?: Date;
  endedAt?: Date;
  generatedAt?: Date;
  failures?: FailureRecord[];
  timeline?: TimelineEvent[];
  sensitiveQueryParams?: Iterable<string>;
}

export interface GeneratedReportPaths {
  outputDir: string;
  indexHtmlPath: string;
  reportJsonPath: string;
  failuresJsonPath: string;
  timelineJsonPath: string;
}
