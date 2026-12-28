export const REPORT_STYLES = `
:root {
  --bg: #111315;
  --surface: #181b1f;
  --border: #2a2f36;
  --text: #f3f4f6;
  --muted: #9ca3af;
  --accent: #3b82f6;
  --ok: #22c55e;
  --warn: #d97706;
  --err: #ef4444;
}
[data-theme="light"] {
  --bg: #f9fafb;
  --surface: #ffffff;
  --border: #e5e7eb;
  --text: #111827;
  --muted: #4b5563;
  --accent: #2563eb;
  --ok: #15803d;
  --warn: #b45309;
  --err: #dc2626;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
  background: var(--bg);
  color: var(--text);
  line-height: 1.5;
}
.container { max-width: 1120px; margin: 0 auto; padding: 24px 16px; }
header {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 16px;
  border-bottom: 1px solid var(--border);
  padding-bottom: 16px;
  margin-bottom: 24px;
}
h1 { margin: 0 0 6px; font-size: 1.5rem; }
h2 { margin: 28px 0 12px; font-size: 1.15rem; border-bottom: 1px solid var(--border); padding-bottom: 6px; }
.meta { color: var(--muted); font-size: 0.9rem; }
.actions { display: flex; gap: 8px; flex-wrap: wrap; }
button, input, select {
  background: var(--surface);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 6px 12px;
  font-size: 0.875rem;
}
button { cursor: pointer; }
button:hover { border-color: var(--accent); }
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
  gap: 12px;
}
.metric {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 12px 14px;
}
.metric .label { color: var(--muted); font-size: 0.8rem; text-transform: uppercase; }
.metric .value { font-size: 1.35rem; font-weight: 600; margin-top: 4px; }
.ok { color: var(--ok); }
.warn { color: var(--warn); }
.err { color: var(--err); }
table {
  width: 100%;
  border-collapse: collapse;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
  font-size: 0.875rem;
}
th, td { padding: 8px 10px; text-align: left; border-bottom: 1px solid var(--border); }
th { color: var(--muted); font-weight: 600; }
.bar-row { display: flex; align-items: center; gap: 10px; margin: 6px 0; }
.bar-label { width: 110px; font-size: 0.875rem; color: var(--muted); }
.bar-track { flex: 1; height: 12px; background: var(--surface); border: 1px solid var(--border); border-radius: 6px; overflow: hidden; }
.bar-fill { height: 100%; background: var(--accent); }
.bar-val { width: 70px; text-align: right; font-size: 0.875rem; }
.insight {
  background: var(--surface);
  border-left: 4px solid var(--accent);
  border-top: 1px solid var(--border);
  border-right: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
  border-radius: 6px;
  padding: 10px 14px;
  margin-bottom: 10px;
}
.insight.warning { border-left-color: var(--warn); }
.insight.critical { border-left-color: var(--err); }
.filters { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
.empty { color: var(--muted); font-style: italic; padding: 12px 0; }
.chart-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
  gap: 14px;
}
.chart-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 12px 14px;
}
.chart-card.full-span { grid-column: 1 / -1; }
.chart-card h3 { margin: 0 0 8px; font-size: 0.95rem; color: var(--text); }
.chart-svg { width: 100%; height: auto; display: block; }
.legend { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 8px; font-size: 0.78rem; color: var(--muted); }
.legend-item { display: inline-flex; align-items: center; gap: 5px; }
.legend-item i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; }
.warn-fill { background: var(--warn); }
.cmp-row { margin: 10px 0; }
.cmp-label { font-size: 0.85rem; font-weight: 600; margin-bottom: 4px; }
@media print {
  body { background: #ffffff; color: #000000; }
  .actions, .filters { display: none; }
  .metric, .insight, .chart-card, table, tr { break-inside: avoid; page-break-inside: avoid; }
}
`;
