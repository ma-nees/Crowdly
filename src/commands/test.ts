import type { Command } from 'commander';
import { isInteractiveTty, runInteractiveWizard } from '../cli/wizard.js';
import { DEFAULT_CONFIG, THRESHOLD_FAILED_EXIT_CODE } from '../config/defaults.js';
import { loadConfigFile } from '../config/loader.js';
import { loadPayloadFile } from '../config/payload-loader.js';
import { loadProfile } from '../config/profiles.js';
import {
  HttpMethodSchema,
  TargetEnvironmentSchema,
  TestModeSchema,
  ThresholdConfigSchema,
  parseDurationMs,
  type RetryPolicy,
  type ThresholdConfig,
} from '../config/schema.js';
import { LiveDashboard } from '../dashboard/dashboard.js';
import { LoadTestEngine, type LoadTestResult } from '../engine/engine.js';
import { recordTestRun } from '../history/recorder.js';
import { buildOpenApiTestPlan, type PlannedOperation } from '../openapi/planner.js';
import { exportReportBundle } from '../reports/bundle.js';
import { combineOpenApiResults } from '../reports/combined.js';
import { generateReport } from '../reports/report-generator.js';
import { redactUrl } from '../reports/serializers.js';
import { evaluateThresholds, type ThresholdEvaluation } from '../reports/thresholds.js';
import { redactHeaders } from '../safety/validation.js';

interface TestCommandOptions {
  config?: string;
  profile?: string;
  interactive?: boolean;
  spec?: string;
  server?: string;
  tag?: string[];
  include?: string[];
  exclude?: string[];
  param?: string[];
  users?: string;
  rate?: string;
  concurrency?: string;
  duration?: string;
  rampUp?: string;
  rampDown?: string;
  mode?: string;
  concurrent?: boolean;
  delay?: string;
  delayMax?: string;
  payloadFile?: string;
  retries?: string;
  retryBackoff?: string;
  retryUnsafe?: boolean;
  bearer?: string;
  apiKey?: string;
  maxErrorRate?: string;
  minRps?: string;
  maxAvgLatency?: string;
  maxP95?: string;
  maxP99?: string;
  minSuccess?: string;
  thresholdJson?: boolean;
  maxRequests?: string;
  timeout?: string;
  connectTimeout?: string;
  method?: string;
  header?: string[];
  body?: string;
  authorized?: boolean;
  allowPrivate?: boolean;
  env?: string;
  confirmProduction?: boolean;
  progress?: boolean;
  report?: string | boolean;
  reportZip?: boolean;
}

function parseParams(rawParams: string[] | undefined): Record<string, string> {
  const params: Record<string, string> = {};
  if (!rawParams) {
    return params;
  }
  for (const entry of rawParams) {
    const eqIndex = entry.indexOf('=');
    if (eqIndex <= 0) {
      throw new Error('Invalid --param format. Expected "name=value".');
    }
    const name = entry.slice(0, eqIndex).trim();
    const value = entry.slice(eqIndex + 1);
    params[name] = value;
  }
  return params;
}

function parseHeaders(rawHeaders: string[] | undefined): Record<string, string> {
  const headers: Record<string, string> = {};
  if (!rawHeaders) {
    return headers;
  }
  for (const entry of rawHeaders) {
    const colonIndex = entry.indexOf(':');
    if (colonIndex <= 0) {
      throw new Error(`Invalid header format "${entry}". Expected "Name: Value".`);
    }
    const name = entry.slice(0, colonIndex).trim();
    const value = entry.slice(colonIndex + 1).trim();
    headers[name] = value;
  }
  return headers;
}

function formatResult(result: LoadTestResult): string {
  const { metrics, terminationReason, config } = result;
  const lines = [
    '',
    '--- Crowdly Load Test Summary ---',
    `Target:             ${config.method} ${redactUrl(config.url)}`,
    `Termination:        ${terminationReason}`,
    `Duration:           ${(metrics.elapsedMs / 1_000).toFixed(2)}s`,
    `Total Requests:     ${metrics.totalRequests}`,
    `Successful:         ${metrics.successfulRequests}`,
    `Failed:             ${metrics.failedRequests}`,
    `Actual RPS:         ${metrics.requestsPerSecond.toFixed(2)}`,
    `Latency (ms):       min=${metrics.latency.minMs.toFixed(1)} avg=${metrics.latency.avgMs.toFixed(1)} p50=${metrics.latency.p50Ms.toFixed(1)} p90=${metrics.latency.p90Ms.toFixed(1)} p95=${metrics.latency.p95Ms.toFixed(1)} p99=${metrics.latency.p99Ms.toFixed(1)} max=${metrics.latency.maxMs.toFixed(1)}`,
    `Status Codes:       ${JSON.stringify(metrics.statusDistribution)}`,
  ];

  if (Object.keys(metrics.errorCategories).length > 0) {
    lines.push(`Error Categories:   ${JSON.stringify(metrics.errorCategories)}`);
  }
  if (metrics.retriedRequests !== undefined && metrics.retriedRequests > 0) {
    lines.push(
      `Retries:            ${metrics.retriedRequests} request(s) retried (${metrics.totalRetryAttempts ?? 0} attempt(s))`,
    );
  }

  return lines.join('\n');
}

function applyDirectAuthHeaders(
  headers: Record<string, string>,
  options: TestCommandOptions,
): void {
  if (options.bearer) {
    headers.Authorization = `Bearer ${options.bearer}`;
  }
  if (options.apiKey) {
    const eqIdx = options.apiKey.indexOf('=');
    if (eqIdx > 0) {
      const name = options.apiKey.slice(0, eqIdx).trim();
      const val = options.apiKey.slice(eqIdx + 1);
      headers[name] = val;
    } else {
      headers['X-API-Key'] = options.apiKey;
    }
  }
}

function buildThresholds(
  options: TestCommandOptions,
  cfgThresholds?: ThresholdConfig,
): ThresholdConfig | undefined {
  const raw: Record<string, unknown> = { ...(cfgThresholds ?? {}) };
  if (options.maxErrorRate !== undefined) {
    raw.maxErrorRatePercent = Number(options.maxErrorRate);
  }
  if (options.minRps !== undefined) {
    raw.minAchievedRps = Number(options.minRps);
  }
  if (options.maxAvgLatency !== undefined) {
    raw.maxAvgLatencyMs = parseDurationMs(options.maxAvgLatency);
  }
  if (options.maxP95 !== undefined) {
    raw.maxP95LatencyMs = parseDurationMs(options.maxP95);
  }
  if (options.maxP99 !== undefined) {
    raw.maxP99LatencyMs = parseDurationMs(options.maxP99);
  }
  if (options.minSuccess !== undefined) {
    raw.minSuccessfulRequests = Number(options.minSuccess);
  }
  if (Object.keys(raw).length === 0) {
    return undefined;
  }
  return ThresholdConfigSchema.parse(raw);
}

function buildRetryPolicy(
  options: TestCommandOptions,
  cfgRetry?: RetryPolicy,
): RetryPolicy | undefined {
  if (
    options.retries === undefined &&
    options.retryBackoff === undefined &&
    !options.retryUnsafe &&
    !cfgRetry
  ) {
    return undefined;
  }
  return {
    maxRetries:
      options.retries !== undefined ? Number(options.retries) : (cfgRetry?.maxRetries ?? 0),
    backoffMs:
      options.retryBackoff !== undefined
        ? parseDurationMs(options.retryBackoff)
        : (cfgRetry?.backoffMs ?? 100),
    maxBackoffMs: cfgRetry?.maxBackoffMs ?? 5_000,
    jitter: cfgRetry?.jitter ?? true,
    retryOnStatuses: cfgRetry?.retryOnStatuses ?? [429, 502, 503, 504],
    retryOnNetworkError: cfgRetry?.retryOnNetworkError ?? true,
    allowUnsafeMethods: options.retryUnsafe ? true : (cfgRetry?.allowUnsafeMethods ?? false),
  };
}

export function registerTestCommand(program: Command): void {
  program
    .command('test')
    .description('Run an HTTP load test against a target URL')
    .argument('[url]', 'Target HTTP or HTTPS URL (optional when --config or --spec is provided)')
    .option('--config <path>', 'Path to crowdly.config.json')
    .option('--profile <name>', 'Load a saved configuration profile by name')
    .option('-i, --interactive', 'Launch the interactive guided test wizard', false)
    .option('--spec <path>', 'Path to a local OpenAPI 3.0.x / 3.1.x JSON or YAML specification')
    .option('--server <url>', 'Override server base URL for OpenAPI load tests')
    .option('--tag <tag...>', 'Filter OpenAPI operations by tag (repeatable)')
    .option(
      '--include <selector...>',
      'Include OpenAPI operations (path, operationId, or METHOD:path)',
    )
    .option(
      '--exclude <selector...>',
      'Exclude OpenAPI operations (path, operationId, or METHOD:path)',
    )
    .option('--param <name=value...>', 'Parameter value for OpenAPI path/query/header parameters')
    .option(
      '-u, --users <number>',
      'Ramped concurrency ceiling (virtual user slots; not persistent sessions)',
      String(DEFAULT_CONFIG.users),
    )
    .option('-r, --rate <number>', 'Target requests per second (RPS)', String(DEFAULT_CONFIG.rate))
    .option(
      '-c, --concurrency <number>',
      'Maximum concurrent connections',
      String(DEFAULT_CONFIG.concurrency),
    )
    .option('-d, --duration <duration>', 'Test duration (e.g. 30s, 5m)', '10s')
    .option('--ramp-up <duration>', 'Ramp-up duration (e.g. 10s)', '0s')
    .option('--ramp-down <duration>', 'Ramp-down duration (e.g. 5s)', '0s')
    .option('--mode <mode>', 'Traffic mode (normal, stress, spike, custom)', 'normal')
    .option(
      '--concurrent',
      'Execute selected OpenAPI operations concurrently in one weighted pool',
      false,
    )
    .option('--delay <duration>', 'Fixed or minimum per-request delay (e.g. 50ms)', '0s')
    .option('--delay-max <duration>', 'Maximum bounded random per-request delay (e.g. 200ms)')
    .option('--payload-file <path>', 'External payload file (.json, .txt, .form, .urlencoded)')
    .option('--retries <number>', 'Maximum retries for safe/idempotent requests (max 5)')
    .option('--retry-backoff <duration>', 'Base exponential retry backoff (e.g. 100ms)')
    .option('--retry-unsafe', 'Allow retrying unsafe HTTP methods (POST/PUT/PATCH/DELETE)', false)
    .option('--bearer <token>', 'Bearer token for Authorization header (redacted from logs)')
    .option('--api-key <keyOrName=val>', 'API key header value or Name=Value (redacted from logs)')
    .option('--max-error-rate <percent>', 'CI gate: maximum allowed error rate percentage (0-100)')
    .option('--min-rps <rps>', 'CI gate: minimum achieved requests per second')
    .option('--max-avg-latency <duration>', 'CI gate: maximum average latency (e.g. 200ms)')
    .option('--max-p95 <duration>', 'CI gate: maximum P95 latency (e.g. 500ms)')
    .option('--max-p99 <duration>', 'CI gate: maximum P99 latency (e.g. 1s)')
    .option('--min-success <count>', 'CI gate: minimum successful requests')
    .option('--threshold-json', 'Print machine-readable JSON threshold evaluation', false)
    .option(
      '-n, --max-requests <number>',
      'Maximum total requests',
      String(DEFAULT_CONFIG.maxRequests),
    )
    .option('-t, --timeout <duration>', 'Per-request timeout (e.g. 10s)', '10s')
    .option(
      '--connect-timeout <duration>',
      'Independent connection-establishment timeout (e.g. 2s)',
    )
    .option('-m, --method <method>', 'HTTP method (GET, POST, PUT, PATCH, DELETE)', 'GET')
    .option('-H, --header <header...>', 'Custom HTTP header in "Name: Value" format (repeatable)')
    .option('-b, --body <json>', 'JSON request body string')
    .option(
      '--authorized',
      'Confirm you own or are authorized to test a non-localhost target',
      false,
    )
    .option(
      '--allow-private',
      'Allow testing private/internal IP ranges (requires --authorized; metadata remains blocked)',
      false,
    )
    .option('--env <environment>', 'Target environment (development, staging, production)')
    .option(
      '--confirm-production',
      'Explicitly confirm load testing against a production target',
      false,
    )
    .option('--no-progress', 'Disable the live terminal dashboard')
    .option(
      '--report [dir]',
      'Generate an offline HTML and JSON report (optional output directory)',
    )
    .option(
      '--report-zip',
      'Export a self-contained crowdly-report.zip bundle alongside the report',
      false,
    )
    .action(async (urlArg: string | undefined, options: TestCommandOptions, cmd: Command) => {
      try {
        const isCli = (name: string) => cmd.getOptionValueSource(name) === 'cli';
        let cfg = options.config
          ? (await loadConfigFile(options.config)).config
          : options.profile
            ? (await loadProfile(options.profile)).config
            : undefined;

        if (!options.spec && !urlArg && !cfg && (options.interactive || isInteractiveTty())) {
          if (!isInteractiveTty()) {
            throw new Error('Interactive wizard requires a TTY terminal.');
          }
          const wiz = await runInteractiveWizard();
          if (!wiz.confirmed) {
            console.log('Load test cancelled.');
            return;
          }
          cfg = wiz.config;
        }

        if (options.spec) {
          const cliHeaders = parseHeaders(options.header);
          const params = parseParams(options.param);
          let parsedBody: unknown = undefined;
          if (options.body !== undefined) {
            try {
              parsedBody = JSON.parse(options.body);
            } catch {
              parsedBody = options.body;
            }
          }

          const plan = await buildOpenApiTestPlan({
            specPath: options.spec,
            serverUrl: options.server ?? urlArg,
            tags: options.tag,
            include: options.include,
            exclude: options.exclude,
            params,
            headers: { ...(cfg?.target.headers ?? {}), ...cliHeaders },
            body: parsedBody,
          });

          console.log(
            `OpenAPI Plan: ${plan.specTitle} (v${plan.specVersion}) — ${plan.totalDiscovered} discovered, ${plan.selected.length} selected, ${plan.skipped.length} skipped`,
          );
          if (plan.selected.length > 1) {
            console.log(
              'Execution mode: sequential (each selected operation runs separately with the configured load profile).',
            );
          }
          for (const skippedOp of plan.skipped) {
            console.log(`  Skipped ${skippedOp.method} ${skippedOp.path}: ${skippedOp.reason}`);
          }
          if (plan.selected.length === 0) {
            console.error('Error: No OpenAPI operations matched or had all required inputs.');
            process.exitCode = 1;
            return;
          }

          const users = isCli('users')
            ? Number(options.users)
            : (cfg?.load.users ?? Number(options.users ?? DEFAULT_CONFIG.users));
          const rate = isCli('rate')
            ? Number(options.rate)
            : (cfg?.load.rps ?? Number(options.rate ?? DEFAULT_CONFIG.rate));
          const concurrency = isCli('concurrency')
            ? Number(options.concurrency)
            : (cfg?.load.concurrency ?? Number(options.concurrency ?? DEFAULT_CONFIG.concurrency));
          const durationMs = parseDurationMs(
            isCli('duration')
              ? (options.duration ?? '10s')
              : (cfg?.load.duration ?? options.duration ?? '10s'),
          );
          const rampUpMs = parseDurationMs(
            isCli('rampUp')
              ? (options.rampUp ?? '0s')
              : (cfg?.load.rampUp ?? options.rampUp ?? '0s'),
          );
          const rampDownMs = parseDurationMs(
            isCli('rampDown')
              ? (options.rampDown ?? '0s')
              : (cfg?.load.rampDown ?? options.rampDown ?? '0s'),
          );
          const mode = TestModeSchema.parse(
            (isCli('mode')
              ? (options.mode ?? 'normal')
              : (cfg?.load.mode ?? options.mode ?? 'normal')
            ).toLowerCase(),
          );
          const stages = cfg?.load.stages?.map((s) => ({
            durationMs: parseDurationMs(s.duration),
            targetRps: s.targetRps,
            targetUsers: s.targetUsers,
          }));
          const maxRequests = isCli('maxRequests')
            ? Number(options.maxRequests)
            : (cfg?.limits.maxRequests ??
              Number(options.maxRequests ?? DEFAULT_CONFIG.maxRequests));
          const timeoutMs = parseDurationMs(
            isCli('timeout')
              ? (options.timeout ?? '10s')
              : (cfg?.limits.timeout ?? options.timeout ?? '10s'),
          );
          const authorized = isCli('authorized')
            ? Boolean(options.authorized)
            : Boolean(cfg?.target.authorized ?? options.authorized);

          let cancelled = false;
          const runStartedAt = new Date();
          const executed: Array<{ operation: PlannedOperation; result: LoadTestResult }> = [];
          if (options.concurrent && plan.selected.length > 1) {
            const firstOp = plan.selected[0]!;
            const allSensitiveParams = plan.selected.flatMap((o) => o.sensitiveQueryParams ?? []);
            const engine = new LoadTestEngine({
              url: firstOp.url,
              method: firstOp.method,
              headers: firstOp.headers,
              body: firstOp.body,
              users,
              rate,
              concurrency,
              durationMs,
              rampUpMs,
              rampDownMs,
              mode,
              stages,
              endpoints: plan.selected.map((op) => ({
                url: op.url,
                method: op.method,
                headers: op.headers,
                body: op.body,
                weight: 1,
                sensitiveQueryParams: op.sensitiveQueryParams,
              })),
              maxRequests,
              timeoutMs,
              authorized,
            });
            const dashboard = new LiveDashboard({
              targetUrl: `${redactUrl(plan.baseUrl)} (${plan.selected.length} endpoints)`,
              method: firstOp.method,
              noProgress: options.progress === false,
            });
            const onSigInt = () => {
              cancelled = true;
              if (!dashboard.isEnabled()) {
                console.log('\nStopping concurrent OpenAPI load test gracefully...');
              }
              engine.stop();
            };
            process.once('SIGINT', onSigInt);
            if (!dashboard.isEnabled()) {
              console.log(
                `\nStarting Crowdly concurrent load test across ${plan.selected.length} OpenAPI operations`,
              );
            }
            dashboard.start();
            let result: LoadTestResult;
            try {
              result = await engine.run({
                onProgress: (progress) => dashboard.update(progress),
                progressIntervalMs: 500,
                sensitiveQueryParams: allSensitiveParams,
              });
            } finally {
              dashboard.stop();
              process.removeListener('SIGINT', onSigInt);
            }
            console.log(
              formatResult({
                ...result,
                config: { ...result.config, url: redactUrl(plan.baseUrl) },
              }),
            );
            executed.push({ operation: firstOp, result });
          } else {
            for (const op of plan.selected) {
              if (cancelled) {
                break;
              }
              const safeOpUrl = redactUrl(op.url, op.sensitiveQueryParams);
              const engine = new LoadTestEngine({
                url: op.url,
                method: op.method,
                headers: op.headers,
                body: op.body,
                users,
                rate,
                concurrency,
                durationMs,
                rampUpMs,
                rampDownMs,
                mode,
                stages,
                maxRequests,
                timeoutMs,
                authorized,
              });
              const dashboard = new LiveDashboard({
                targetUrl: safeOpUrl,
                method: op.method,
                noProgress: options.progress === false,
              });

              const onSigInt = () => {
                cancelled = true;
                if (!dashboard.isEnabled()) {
                  console.log('\nStopping OpenAPI load test gracefully...');
                }
                engine.stop();
              };
              process.once('SIGINT', onSigInt);

              if (!dashboard.isEnabled()) {
                console.log(`\nStarting Crowdly load test against ${op.method} ${safeOpUrl}`);
              }
              dashboard.start();
              let result: LoadTestResult;
              try {
                result = await engine.run({
                  onProgress: (progress) => dashboard.update(progress),
                  progressIntervalMs: 500,
                  sensitiveQueryParams: op.sensitiveQueryParams,
                });
              } finally {
                dashboard.stop();
                process.removeListener('SIGINT', onSigInt);
              }
              console.log(
                formatResult({ ...result, config: { ...result.config, url: safeOpUrl } }),
              );
              executed.push({ operation: op, result });
            }
          }

          const runEndedAt = new Date();
          if (executed.length > 0) {
            const combinedResult = combineOpenApiResults(plan, executed);
            if (executed.length > 1) {
              console.log('\n--- Combined OpenAPI Summary (sequential) ---');
              console.log(formatResult(combinedResult.combined));
            }

            const allSensitiveParams = plan.selected.flatMap((o) => o.sensitiveQueryParams ?? []);
            let reportPath: string | undefined;
            const reportEnabled = isCli('report')
              ? options.report !== undefined && options.report !== false
              : Boolean(cfg?.report.enabled);
            if (reportEnabled) {
              const outputDir = typeof options.report === 'string' ? options.report : undefined;
              try {
                const paths = await generateReport(combinedResult.combined, {
                  outputDir,
                  startedAt: runStartedAt,
                  endedAt: runEndedAt,
                  combinedOpenApi: combinedResult,
                  sensitiveQueryParams: allSensitiveParams,
                });
                reportPath = paths.indexHtmlPath;
                console.log(`\nReport generated: ${paths.indexHtmlPath}`);
              } catch (reportError) {
                const msg =
                  reportError instanceof Error ? reportError.message : String(reportError);
                console.error(`\nFailed to generate report: ${msg}`);
                process.exitCode = 1;
              }
            }

            try {
              await recordTestRun(combinedResult.combined, {
                reportPath,
                sensitiveQueryParams: allSensitiveParams,
              });
            } catch (histError) {
              const msg = histError instanceof Error ? histError.message : String(histError);
              console.warn(`Warning: Failed to save run history: ${msg}`);
            }
          }
          return;
        }

        const url = urlArg ?? cfg?.target.url;
        if (!url) {
          throw new Error(
            'Target URL is required (provide <url>, --config <path>, or --spec <path>).',
          );
        }

        const cliHeaders = parseHeaders(options.header);
        const headers = { ...(cfg?.target.headers ?? {}), ...cliHeaders };
        applyDirectAuthHeaders(headers, options);
        const rawMethod = isCli('method')
          ? (options.method ?? 'GET')
          : (cfg?.target.method ?? options.method ?? 'GET');
        const method = HttpMethodSchema.parse(rawMethod.toUpperCase());

        let parsedBody: unknown = cfg?.target.body ?? undefined;
        if (parsedBody === null) {
          parsedBody = undefined;
        }
        const payloadPath = isCli('payloadFile') ? options.payloadFile : cfg?.target.payloadFile;
        if (payloadPath) {
          const loadedPayload = await loadPayloadFile(payloadPath);
          parsedBody = loadedPayload.body;
          if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
            headers['Content-Type'] = loadedPayload.contentType;
          }
        }
        if (isCli('body') && options.body !== undefined) {
          try {
            parsedBody = JSON.parse(options.body);
          } catch {
            parsedBody = options.body;
          }
        }

        const users = isCli('users')
          ? Number(options.users)
          : (cfg?.load.users ?? Number(options.users ?? DEFAULT_CONFIG.users));
        const rate = isCli('rate')
          ? Number(options.rate)
          : (cfg?.load.rps ?? Number(options.rate ?? DEFAULT_CONFIG.rate));
        const concurrency = isCli('concurrency')
          ? Number(options.concurrency)
          : (cfg?.load.concurrency ?? Number(options.concurrency ?? DEFAULT_CONFIG.concurrency));
        const durationMs = parseDurationMs(
          isCli('duration')
            ? (options.duration ?? '10s')
            : (cfg?.load.duration ?? options.duration ?? '10s'),
        );
        const rampUpMs = parseDurationMs(
          isCli('rampUp') ? (options.rampUp ?? '0s') : (cfg?.load.rampUp ?? options.rampUp ?? '0s'),
        );
        const rampDownMs = parseDurationMs(
          isCli('rampDown')
            ? (options.rampDown ?? '0s')
            : (cfg?.load.rampDown ?? options.rampDown ?? '0s'),
        );
        const requestDelayMs = parseDurationMs(
          isCli('delay') ? (options.delay ?? '0s') : (cfg?.load.delay ?? options.delay ?? '0s'),
        );
        const rawDelayMax = isCli('delayMax') ? options.delayMax : cfg?.load.delayMax;
        const requestDelayMaxMs =
          rawDelayMax !== undefined ? parseDurationMs(rawDelayMax) : undefined;
        const mode = TestModeSchema.parse(
          (isCli('mode')
            ? (options.mode ?? 'normal')
            : (cfg?.load.mode ?? options.mode ?? 'normal')
          ).toLowerCase(),
        );
        const stages = cfg?.load.stages?.map((s) => ({
          durationMs: parseDurationMs(s.duration),
          targetRps: s.targetRps,
          targetUsers: s.targetUsers,
        }));
        const endpoints = cfg?.endpoints?.map((ep) => ({
          url: ep.url,
          method: ep.method,
          headers: ep.headers,
          body: ep.body === null ? undefined : ep.body,
          weight: ep.weight,
        }));
        const retry = buildRetryPolicy(options, cfg?.retry);
        const thresholds = buildThresholds(options, cfg?.thresholds);
        const maxRequests = isCli('maxRequests')
          ? Number(options.maxRequests)
          : (cfg?.limits.maxRequests ?? Number(options.maxRequests ?? DEFAULT_CONFIG.maxRequests));
        const timeoutMs = parseDurationMs(
          isCli('timeout')
            ? (options.timeout ?? '10s')
            : (cfg?.limits.timeout ?? options.timeout ?? '10s'),
        );
        const rawConnectTimeout = isCli('connectTimeout')
          ? options.connectTimeout
          : cfg?.limits.connectTimeout;
        const connectTimeoutMs =
          rawConnectTimeout !== undefined ? parseDurationMs(rawConnectTimeout) : undefined;
        const authorized = isCli('authorized')
          ? Boolean(options.authorized)
          : Boolean(cfg?.target.authorized ?? options.authorized);
        const allowPrivate = isCli('allowPrivate')
          ? Boolean(options.allowPrivate)
          : Boolean(cfg?.target.allowPrivate ?? options.allowPrivate);
        const environment = TargetEnvironmentSchema.parse(
          (isCli('env')
            ? (options.env ?? 'development')
            : (cfg?.target.environment ?? options.env ?? 'development')
          ).toLowerCase(),
        );
        const confirmProduction = isCli('confirmProduction')
          ? Boolean(options.confirmProduction)
          : Boolean(cfg?.target.confirmProduction ?? options.confirmProduction);

        const engine = new LoadTestEngine({
          url,
          method,
          headers,
          body: parsedBody,
          users,
          rate,
          concurrency,
          durationMs,
          rampUpMs,
          rampDownMs,
          requestDelayMs,
          requestDelayMaxMs,
          mode,
          stages,
          endpoints,
          workflow: cfg?.workflow,
          retry,
          thresholds,
          maxRequests,
          timeoutMs,
          connectTimeoutMs,
          authorized,
          allowPrivate,
          environment,
          confirmProduction,
        });

        const safeUrl = redactUrl(url);
        const dashboard = new LiveDashboard({
          targetUrl: safeUrl,
          method,
          noProgress: options.progress === false,
        });

        const safeHeaders = redactHeaders(headers);
        if (!dashboard.isEnabled()) {
          console.log(`Starting Crowdly load test against ${method} ${safeUrl}`);
          if (Object.keys(safeHeaders).length > 0) {
            console.log(`Headers: ${JSON.stringify(safeHeaders)}`);
          }
        }

        const onSigInt = () => {
          if (!dashboard.isEnabled()) {
            console.log('\nStopping load test gracefully...');
          }
          engine.stop();
        };
        process.once('SIGINT', onSigInt);

        dashboard.start();
        const startedAt = new Date();
        let result: LoadTestResult;
        try {
          result = await engine.run({
            onProgress: (progress) => dashboard.update(progress),
            progressIntervalMs: 500,
          });
          dashboard.stop();
          console.log(formatResult(result));
        } finally {
          dashboard.stop();
          process.removeListener('SIGINT', onSigInt);
        }
        const endedAt = new Date();

        const thresholdEvaluation: ThresholdEvaluation | undefined = thresholds
          ? evaluateThresholds(result.metrics, thresholds)
          : undefined;
        if (thresholdEvaluation) {
          if (options.thresholdJson) {
            console.log(JSON.stringify(thresholdEvaluation, null, 2));
          } else {
            console.log(`\nThreshold Gate: ${thresholdEvaluation.passed ? 'PASSED' : 'FAILED'}`);
            for (const check of thresholdEvaluation.checks) {
              console.log(`  [${check.passed ? 'PASS' : 'FAIL'}] ${check.message}`);
            }
          }
          if (
            !thresholdEvaluation.passed &&
            (process.exitCode === undefined || process.exitCode === 0)
          ) {
            process.exitCode = THRESHOLD_FAILED_EXIT_CODE;
          }
        }

        let reportPath: string | undefined;
        const reportEnabled = isCli('report')
          ? options.report !== undefined && options.report !== false
          : Boolean(cfg?.report.enabled);

        if (reportEnabled) {
          const outputDir =
            typeof options.report === 'string'
              ? options.report
              : !isCli('report')
                ? cfg?.report.output
                : undefined;
          try {
            const paths = await generateReport(result, {
              outputDir,
              startedAt,
              endedAt,
              thresholdEvaluation,
            });
            reportPath = paths.indexHtmlPath;
            console.log(`\nReport generated: ${paths.indexHtmlPath}`);
            if (options.reportZip) {
              const zipPath = await exportReportBundle(paths.outputDir);
              console.log(`Report bundle ZIP: ${zipPath}`);
            }
          } catch (reportError) {
            const msg = reportError instanceof Error ? reportError.message : String(reportError);
            console.error(`\nFailed to generate report: ${msg}`);
            process.exitCode = 1;
          }
        }

        try {
          await recordTestRun(result, { reportPath });
        } catch (histError) {
          const msg = histError instanceof Error ? histError.message : String(histError);
          console.warn(`Warning: Failed to save run history: ${msg}`);
        }
        if (thresholdEvaluation && !thresholdEvaluation.passed && !process.exitCode) {
          process.exitCode = THRESHOLD_FAILED_EXIT_CODE;
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Error: ${message}`);
        process.exitCode = 1;
      }
    });
}
