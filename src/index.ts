export { createProgram } from './cli/program.js';
export {
  LoadTestEngine,
  type LoadTestProgress,
  type LoadTestResult,
  type RunOptions,
  type TerminationReason,
} from './engine/engine.js';
export {
  LoadTestConfigSchema,
  HttpMethodSchema,
  parseDurationMs,
  type LoadTestConfig,
  type LoadTestInput,
  type HttpMethod,
} from './config/schema.js';
export {
  MetricsCollector,
  type MetricsSummary,
  type RequestMeasurement,
  type ErrorCategory,
} from './metrics/collector.js';
export { computeLatencyStats, computePercentile, type LatencyStats } from './metrics/statistics.js';
export { isLocalhostTarget, validateTargetSafety, redactHeaders } from './safety/validation.js';
export { generateReport } from './reports/report-generator.js';
export { buildReportData, generateInsights } from './reports/report-builder.js';
export { escapeHtml, safeJsonForHtml, redactUrl } from './reports/serializers.js';
export {
  REPORT_SCHEMA_VERSION,
  type FailureRecord,
  type GeneratedReportPaths,
  type PerformanceInsight,
  type ReportData,
  type ReportGeneratorOptions,
  type TimelineEvent,
} from './reports/types.js';
