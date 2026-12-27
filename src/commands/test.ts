import type { Command } from 'commander';
import { DEFAULT_CONFIG } from '../config/defaults.js';
import { loadConfigFile } from '../config/loader.js';
import { HttpMethodSchema, parseDurationMs } from '../config/schema.js';
import { LiveDashboard } from '../dashboard/dashboard.js';
import { LoadTestEngine, type LoadTestResult } from '../engine/engine.js';
import { recordTestRun } from '../history/recorder.js';
import { generateReport } from '../reports/report-generator.js';
import { redactUrl } from '../reports/serializers.js';
import { redactHeaders } from '../safety/validation.js';

interface TestCommandOptions {
  config?: string;
  users?: string;
  rate?: string;
  concurrency?: string;
  duration?: string;
  rampUp?: string;
  maxRequests?: string;
  timeout?: string;
  method?: string;
  header?: string[];
  body?: string;
  authorized?: boolean;
  progress?: boolean;
  report?: string | boolean;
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

  return lines.join('\n');
}

export function registerTestCommand(program: Command): void {
  program
    .command('test')
    .description('Run an HTTP load test against a target URL')
    .argument('[url]', 'Target HTTP or HTTPS URL (optional when --config is provided)')
    .option('--config <path>', 'Path to crowdly.config.json')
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
    .option(
      '-n, --max-requests <number>',
      'Maximum total requests',
      String(DEFAULT_CONFIG.maxRequests),
    )
    .option('-t, --timeout <duration>', 'Per-request timeout (e.g. 10s)', '10s')
    .option('-m, --method <method>', 'HTTP method (GET, POST, PUT, PATCH, DELETE)', 'GET')
    .option('-H, --header <header...>', 'Custom HTTP header in "Name: Value" format (repeatable)')
    .option('-b, --body <json>', 'JSON request body string')
    .option(
      '--authorized',
      'Confirm you own or are authorized to test a non-localhost target',
      false,
    )
    .option('--no-progress', 'Disable the live terminal dashboard')
    .option(
      '--report [dir]',
      'Generate an offline HTML and JSON report (optional output directory)',
    )
    .action(async (urlArg: string | undefined, options: TestCommandOptions, cmd: Command) => {
      try {
        const isCli = (name: string) => cmd.getOptionValueSource(name) === 'cli';
        const loaded = options.config ? await loadConfigFile(options.config) : undefined;
        const cfg = loaded?.config;

        const url = urlArg ?? cfg?.target.url;
        if (!url) {
          throw new Error('Target URL is required (provide <url> or --config <path>).');
        }

        const cliHeaders = parseHeaders(options.header);
        const headers = { ...(cfg?.target.headers ?? {}), ...cliHeaders };
        const rawMethod = isCli('method')
          ? (options.method ?? 'GET')
          : (cfg?.target.method ?? options.method ?? 'GET');
        const method = HttpMethodSchema.parse(rawMethod.toUpperCase());

        let parsedBody: unknown = cfg?.target.body ?? undefined;
        if (parsedBody === null) {
          parsedBody = undefined;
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
        const maxRequests = isCli('maxRequests')
          ? Number(options.maxRequests)
          : (cfg?.limits.maxRequests ?? Number(options.maxRequests ?? DEFAULT_CONFIG.maxRequests));
        const timeoutMs = parseDurationMs(
          isCli('timeout')
            ? (options.timeout ?? '10s')
            : (cfg?.limits.timeout ?? options.timeout ?? '10s'),
        );
        const authorized = isCli('authorized')
          ? Boolean(options.authorized)
          : Boolean(cfg?.target.authorized ?? options.authorized);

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
          maxRequests,
          timeoutMs,
          authorized,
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
            const paths = await generateReport(result, { outputDir, startedAt, endedAt });
            reportPath = paths.indexHtmlPath;
            console.log(`\nReport generated: ${paths.indexHtmlPath}`);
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
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Error: ${message}`);
        process.exitCode = 1;
      }
    });
}
