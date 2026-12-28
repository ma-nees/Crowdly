import type { OperationResultSummary } from '../combined.js';
import { escapeHtml } from '../serializers.js';
import type { TimelineBucket } from '../types.js';

interface SeriesSpec {
  label: string;
  color: string;
  dashed?: boolean;
  values: number[];
}

function buildPolylinePoints(
  values: readonly number[],
  maxVal: number,
  width: number,
  height: number,
  padLeft: number,
  padTop: number,
): string {
  const safeMax = maxVal > 0 ? maxVal : 1;
  const count = values.length;
  return values
    .map((val, idx) => {
      const x = count <= 1 ? padLeft : padLeft + (idx / (count - 1)) * width;
      const y = padTop + height - (Math.max(0, val) / safeMax) * height;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

function renderMultiLineChart(
  title: string,
  unit: string,
  buckets: readonly TimelineBucket[],
  series: readonly SeriesSpec[],
): string {
  if (buckets.length < 2) {
    return `<div class="chart-card">
      <h3>${escapeHtml(title)}</h3>
      <div class="empty">Requires at least 2 time buckets for trend visualization (${buckets.length} recorded).</div>
    </div>`;
  }

  let maxVal = 0;
  for (const s of series) {
    for (const v of s.values) {
      if (Number.isFinite(v) && v > maxVal) maxVal = v;
    }
  }
  const safeMax = maxVal > 0 ? maxVal : 1;

  const svgW = 600;
  const svgH = 190;
  const padLeft = 52;
  const padRight = 16;
  const padTop = 16;
  const padBottom = 28;
  const plotW = svgW - padLeft - padRight;
  const plotH = svgH - padTop - padBottom;

  const gridLines = [0, 0.5, 1]
    .map((ratio) => {
      const y = padTop + plotH - ratio * plotH;
      const label = (safeMax * ratio).toFixed(safeMax >= 10 ? 0 : 1);
      return `<line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${svgW - padRight}" y2="${y.toFixed(1)}" stroke="var(--border)" stroke-dasharray="3 3" />
      <text x="${padLeft - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="var(--muted)">${escapeHtml(label)}</text>`;
    })
    .join('');

  const startSec = (buckets[0]!.elapsedMs / 1_000).toFixed(1);
  const endSec = (buckets[buckets.length - 1]!.elapsedMs / 1_000).toFixed(1);

  const linesSvg = series
    .map((s) => {
      const pts = buildPolylinePoints(s.values, safeMax, plotW, plotH, padLeft, padTop);
      const dash = s.dashed ? ' stroke-dasharray="5 4"' : '';
      return `<polyline fill="none" stroke="${escapeHtml(s.color)}" stroke-width="2"${dash} points="${pts}" />`;
    })
    .join('');

  const legend = series
    .map((s) => {
      const last = s.values[s.values.length - 1] ?? 0;
      const peak = s.values.reduce((m, v) => Math.max(m, v), 0);
      return `<span class="legend-item"><i style="background:${escapeHtml(s.color)}"></i>${escapeHtml(s.label)}: peak ${peak.toFixed(1)}${escapeHtml(unit)} (end ${last.toFixed(1)}${escapeHtml(unit)})</span>`;
    })
    .join('');

  return `<div class="chart-card">
    <h3>${escapeHtml(title)}</h3>
    <svg viewBox="0 0 ${svgW} ${svgH}" class="chart-svg" role="img" aria-label="${escapeHtml(title)}">
      <title>${escapeHtml(title)}</title>
      <desc>${escapeHtml(series.map((s) => `${s.label} (${buckets.length} samples)`).join(', '))}</desc>
      ${gridLines}
      ${linesSvg}
      <text x="${padLeft}" y="${svgH - 6}" font-size="10" fill="var(--muted)">${escapeHtml(startSec)}s</text>
      <text x="${svgW - padRight}" y="${svgH - 6}" text-anchor="end" font-size="10" fill="var(--muted)">${escapeHtml(endSec)}s</text>
    </svg>
    <div class="legend">${legend}</div>
  </div>`;
}

function renderEndpointComparisonChart(operations: readonly OperationResultSummary[]): string {
  if (operations.length < 2) {
    return '';
  }

  const maxRps = operations.reduce((m, op) => Math.max(m, op.requestsPerSecond), 1);
  const maxP95 = operations.reduce((m, op) => Math.max(m, op.latency.p95Ms), 1);

  const rows = operations
    .map((op) => {
      const rpsPct = Math.min(100, Math.round((op.requestsPerSecond / maxRps) * 100));
      const p95Pct = Math.min(100, Math.round((op.latency.p95Ms / maxP95) * 100));
      const label = `${op.method} ${op.path}`;
      return `<div class="cmp-row">
        <div class="cmp-label">${escapeHtml(label)}</div>
        <div class="cmp-bars">
          <div class="bar-row"><span class="bar-label">RPS</span><div class="bar-track"><div class="bar-fill" style="width:${rpsPct}%"></div></div><span class="bar-val">${op.requestsPerSecond.toFixed(1)}</span></div>
          <div class="bar-row"><span class="bar-label">P95 (ms)</span><div class="bar-track"><div class="bar-fill warn-fill" style="width:${p95Pct}%"></div></div><span class="bar-val">${op.latency.p95Ms.toFixed(1)}</span></div>
        </div>
      </div>`;
    })
    .join('');

  return `<div class="chart-card full-span">
    <h3>Endpoint Comparison (RPS vs P95 Latency)</h3>
    ${rows}
  </div>`;
}

/**
 * Renders all offline SVG performance charts for the HTML report.
 */
export function renderPerformanceCharts(
  buckets: readonly TimelineBucket[],
  operations?: readonly OperationResultSummary[],
): string {
  const rpsChart = renderMultiLineChart('Throughput (Target vs Achieved RPS)', ' rps', buckets, [
    {
      label: 'Target RPS',
      color: '#94a3b8',
      dashed: true,
      values: buckets.map((b) => b.targetRps),
    },
    { label: 'Achieved RPS', color: '#3b82f6', values: buckets.map((b) => b.achievedRps) },
  ]);

  const latencyChart = renderMultiLineChart('Latency Trends (Avg / P95 / P99)', 'ms', buckets, [
    { label: 'Avg', color: '#22c55e', values: buckets.map((b) => b.latency.avgMs) },
    { label: 'P95', color: '#d97706', values: buckets.map((b) => b.latency.p95Ms) },
    { label: 'P99', color: '#ef4444', values: buckets.map((b) => b.latency.p99Ms) },
  ]);

  const outcomeChart = renderMultiLineChart('Success vs Failed Requests per Bucket', '', buckets, [
    { label: 'Successful', color: '#22c55e', values: buckets.map((b) => b.successfulRequests) },
    { label: 'Failed', color: '#ef4444', values: buckets.map((b) => b.failedRequests) },
  ]);

  const errorRateChart = renderMultiLineChart('Error Rate Trend (%)', '%', buckets, [
    { label: 'Error Rate', color: '#ef4444', values: buckets.map((b) => b.errorRatePercent) },
  ]);

  const endpointChart = operations ? renderEndpointComparisonChart(operations) : '';

  return `<div class="chart-grid">
    ${rpsChart}
    ${latencyChart}
    ${outcomeChart}
    ${errorRateChart}
    ${endpointChart}
  </div>`;
}
