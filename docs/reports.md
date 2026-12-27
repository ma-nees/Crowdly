# HTML & JSON Reports

Pass `--report [dir]` to `crowdly test` to generate four synchronized artifacts:

```text
crowdly-reports/report-<timestamp>-<id>/
├── index.html      # Self-contained offline HTML report (opens via file://)
├── report.json     # Schema v1.0 summary, latency percentiles, insights, and OpenAPI breakdown
├── failures.json   # Captured failure records with total/captured/omitted counts
└── timeline.json   # Recorded lifecycle events
```

## Key Features

- **Offline-first HTML:** Zero external fonts, scripts, or CDN dependencies. Supports dark and light theme toggling and one-click `report.json` download.
- **XSS-safe serialization:** All untrusted text is escaped with `escapeHtml()`, and embedded JSON uses `safeJsonForHtml()` (`src/reports/serializers.ts`).
- **Combined OpenAPI reports:** Multi-operation `--spec` runs produce one unified report with an **Operations Breakdown** table, **Skipped Operations** list, and **Execution Mode: Sequential** notice.
- **Failure investigation:** Interactive search, error-category filter, and HTTP status filter over captured failures.
- **Transactional writes:** `generateReport()` (`src/reports/report-generator.ts`) writes all four files into a temporary sibling directory using `Promise.allSettled()`, verifies all writes settle, and uses backup-and-restore on `overwrite: true` so a failed generation never destroys an existing valid report.

## Data Limits

- **Failures:** Engine retains up to `1,000` detailed failure records (`failures.json`); the HTML table renders up to `500` matching rows at a time and discloses total, captured, omitted, and displayed counts.
- **Timeline:** `timeline.json` records `Load test started` and `Load test finished` lifecycle events (`timelineKind: "lifecycle"`).
- **Latency samples:** Exact percentiles (`p50`, `p90`, `p95`, `p99`) are computed from per-request latency samples retained in memory.
