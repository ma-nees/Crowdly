import { escapeHtml, safeJsonForHtml } from '../serializers.js';
import type { CombinedOpenApiResult } from '../combined.js';
import type { FailureRecord, ReportData, TimelineBucket, TimelineEvent } from '../types.js';
import { renderPerformanceCharts } from './charts.js';
import { REPORT_SCRIPTS } from './scripts.js';
import { REPORT_STYLES } from './styles.js';

function renderBar(label: string, value: number, max: number): string {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return `<div class="bar-row">
    <span class="bar-label">${escapeHtml(label)}</span>
    <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
    <span class="bar-val">${escapeHtml(String(value))}</span>
  </div>`;
}

/**
 * Renders a self-contained, offline-ready HTML report.
 */
export function renderHtmlReport(
  report: ReportData,
  failures: FailureRecord[],
  timeline: TimelineEvent[],
  combinedOpenApi?: CombinedOpenApiResult,
  timeBuckets: readonly TimelineBucket[] = [],
): string {
  const embeddedPayload = safeJsonForHtml({ report, failures, timeline, timeBuckets });
  const statusEntries = Object.entries(report.statusCodes);
  const maxStatus = statusEntries.reduce((m, [, v]) => Math.max(m, v), 0);

  const errorEntries = Object.entries(report.errors).filter(
    (entry): entry is [string, number] => typeof entry[1] === 'number' && entry[1] > 0,
  );
  const maxError = errorEntries.reduce((m, [, v]) => Math.max(m, v), 0);

  const categories = Array.from(new Set(failures.map((f) => f.errorCategory)));
  const statuses = Array.from(
    new Set(failures.map((f) => f.statusCode).filter((s): s is number => s !== undefined)),
  );

  return `<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Crowdly Report — ${escapeHtml(report.target.method)} ${escapeHtml(report.target.url)}</title>
  <style>${REPORT_STYLES}</style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <h1>Crowdly Load Test Report</h1>
        <div class="meta">Target: <strong>${escapeHtml(report.target.method)} ${escapeHtml(report.target.url)}</strong></div>
        <div class="meta">Started: ${escapeHtml(report.metadata.startedAt)} | Ended: ${escapeHtml(report.metadata.endedAt)} | Duration: ${(report.metadata.durationMs / 1000).toFixed(2)}s</div>
        <div class="meta">Termination: ${escapeHtml(report.termination.reason)} | Generated: ${escapeHtml(report.metadata.generatedAt)}</div>
        ${combinedOpenApi ? `<div class="meta">Execution Mode: <strong>Sequential</strong> (${escapeHtml(combinedOpenApi.specTitle)} v${escapeHtml(combinedOpenApi.specVersion)})</div>` : ''}
      </div>
      <div class="actions">
        <button id="toggle-theme" type="button">Toggle Theme</button>
        <button id="download-json" type="button">Download JSON</button>
      </div>
    </header>

    <h2>Key Performance Metrics</h2>
    <div class="grid">
      <div class="metric"><div class="label">Total Requests</div><div class="value">${report.summary.totalRequests}</div></div>
      <div class="metric"><div class="label">Successful</div><div class="value ok">${report.summary.successfulRequests}</div></div>
      <div class="metric"><div class="label">Failed</div><div class="value ${report.summary.failedRequests > 0 ? 'err' : ''}">${report.summary.failedRequests}</div></div>
      <div class="metric"><div class="label">Requests / sec</div><div class="value">${report.summary.requestsPerSecond.toFixed(2)}</div></div>
      <div class="metric"><div class="label">Error Rate</div><div class="value">${report.summary.errorRatePercent.toFixed(1)}%</div></div>
      <div class="metric"><div class="label">Avg Latency</div><div class="value">${report.latency.avgMs.toFixed(1)}ms</div></div>
      <div class="metric"><div class="label">Min / Max</div><div class="value">${report.latency.minMs.toFixed(1)} / ${report.latency.maxMs.toFixed(1)}ms</div></div>
      <div class="metric"><div class="label">P50 / P90</div><div class="value">${report.latency.p50Ms.toFixed(1)} / ${report.latency.p90Ms.toFixed(1)}ms</div></div>
      <div class="metric"><div class="label">P95 / P99</div><div class="value">${report.latency.p95Ms.toFixed(1)} / ${report.latency.p99Ms.toFixed(1)}ms</div></div>
    </div>
    ${
      report.latency.isApproximate
        ? `<div class="meta" style="margin-top:8px;">Note: Percentiles are approximated via bounded reservoir sampling (${report.latency.sampleCount ?? 0} sampled of ${report.latency.totalCount ?? 0} total requests); min, max, and average remain exact.</div>`
        : ''
    }

    <h2>Performance Charts</h2>
    ${renderPerformanceCharts(timeBuckets, combinedOpenApi?.operations)}

    <h2>Traffic &amp; Status Distribution</h2>
    ${statusEntries.length > 0 ? statusEntries.map(([code, count]) => renderBar(`HTTP ${code}`, count, maxStatus)).join('') : '<div class="empty">No HTTP status codes recorded.</div>'}

    <h2>Error Categories</h2>
    ${errorEntries.length > 0 ? errorEntries.map(([cat, count]) => renderBar(cat, count, maxError)).join('') : '<div class="empty">No errors recorded.</div>'}

    ${
      combinedOpenApi
        ? `<h2>Operations Breakdown</h2>
    ${
      combinedOpenApi.operations.length > 0
        ? `<table>
      <thead><tr><th>Method</th><th>Path</th><th>Operation ID</th><th>Total</th><th>Successful</th><th>Failed</th><th>RPS</th><th>Avg</th><th>P95</th></tr></thead>
      <tbody>
        ${combinedOpenApi.operations
          .map(
            (op) => `<tr>
          <td>${escapeHtml(op.method)}</td>
          <td>${escapeHtml(op.path)}</td>
          <td>${escapeHtml(op.operationId ?? '-')}</td>
          <td>${op.totalRequests}</td>
          <td class="ok">${op.successfulRequests}</td>
          <td class="${op.failedRequests > 0 ? 'err' : ''}">${op.failedRequests}</td>
          <td>${op.requestsPerSecond.toFixed(2)}</td>
          <td>${op.latency.avgMs.toFixed(1)}ms</td>
          <td>${op.latency.p95Ms.toFixed(1)}ms</td>
        </tr>`,
          )
          .join('')}
      </tbody>
    </table>`
        : '<div class="empty">No operations executed.</div>'
    }

    <h2>Skipped Operations</h2>
    ${
      combinedOpenApi.skipped.length > 0
        ? `<table>
      <thead><tr><th>Method</th><th>Path</th><th>Operation ID</th><th>Reason</th></tr></thead>
      <tbody>
        ${combinedOpenApi.skipped
          .map(
            (s) => `<tr>
          <td>${escapeHtml(s.method)}</td>
          <td>${escapeHtml(s.path)}</td>
          <td>${escapeHtml(s.operationId ?? '-')}</td>
          <td>${escapeHtml(s.reason)}</td>
        </tr>`,
          )
          .join('')}
      </tbody>
    </table>`
        : '<div class="empty">No skipped operations.</div>'
    }`
        : ''
    }

    ${
      report.thresholdEvaluation
        ? `<h2>CI / SLO Threshold Evaluation (${report.thresholdEvaluation.passed ? 'PASS' : 'FAIL'})</h2>
    <table>
      <thead><tr><th>Metric</th><th>Condition</th><th>Actual</th><th>Status</th></tr></thead>
      <tbody>
        ${report.thresholdEvaluation.checks
          .map(
            (c) => `<tr>
          <td>${escapeHtml(c.metric)}</td>
          <td>${escapeHtml(`${c.operator} ${c.threshold}`)}</td>
          <td>${escapeHtml(c.actual.toFixed(2))}</td>
          <td class="${c.passed ? 'ok' : 'err'}">${c.passed ? 'PASS' : 'FAIL'}</td>
        </tr>`,
          )
          .join('')}
      </tbody>
    </table>`
        : ''
    }

    <h2>Performance Insights</h2>
    ${report.insights
      .map(
        (i) => `<div class="insight ${escapeHtml(i.severity)}">
      <strong>${escapeHtml(i.title)}</strong>
      <div>Observation: ${escapeHtml(i.observation)}</div>
      ${i.hypothesis ? `<div class="meta">Hypothesis: ${escapeHtml(i.hypothesis)}</div>` : ''}
    </div>`,
      )
      .join('')}

    ${
      report.breakingPoint
        ? `<h2>Breaking-Point Analysis</h2>
    <div class="insight ${report.breakingPoint.status === 'detected' ? 'warning' : ''}">
      <strong>Status: ${escapeHtml(report.breakingPoint.status)}</strong>
      <div>${escapeHtml(report.breakingPoint.summary)}</div>
    </div>
    ${report.breakingPoint.signals
      .map(
        (s) => `<div class="insight warning">
      <strong>${escapeHtml(s.kind)}</strong>
      <div>Observed fact: ${escapeHtml(s.observedFact)}</div>
      <div class="meta">Inferred hypothesis: ${escapeHtml(s.inferredHypothesis)}</div>
    </div>`,
      )
      .join('')}`
        : ''
    }

    <h2>Failure Analysis</h2>
    <div id="failures-summary" class="meta" style="margin-bottom:10px;"></div>
    <div class="filters">
      <input id="failure-search" type="search" placeholder="Search endpoint or error..." />
      <select id="failure-category">
        <option value="">All Categories</option>
        ${categories.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('')}
      </select>
      <select id="failure-status">
        <option value="">All Statuses</option>
        ${statuses.map((s) => `<option value="${s}">${s}</option>`).join('')}
      </select>
    </div>
    <table>
      <thead><tr><th>Timestamp</th><th>Method</th><th>Endpoint</th><th>Status</th><th>Category</th><th>Message</th><th>Latency</th></tr></thead>
      <tbody id="failures-body"></tbody>
    </table>
    <div id="failures-empty" class="empty" style="display:none;">No matching failure records.</div>

    <h2>Configuration Summary</h2>
    <table>
      <tbody>
        <tr><th>Virtual Users</th><td>${report.configuration.users}</td><th>Target RPS</th><td>${report.configuration.rate}</td></tr>
        <tr><th>Concurrency</th><td>${report.configuration.concurrency}</td><th>Duration</th><td>${report.configuration.durationMs}ms</td></tr>
        <tr><th>Ramp-up</th><td>${report.configuration.rampUpMs}ms</td><th>Timeout</th><td>${report.configuration.timeoutMs}ms</td></tr>
      </tbody>
    </table>
  </div>
  <script id="crowdly-report-data" type="application/json">${embeddedPayload}</script>
  <script>${REPORT_SCRIPTS}</script>
</body>
</html>`;
}
