# HTML & JSON Reports

![Crowdly Transactional Report Artifacts](../assets/reports-artifacts.svg)

Passing `--report [dir]` to `crowdly test` generates four synchronized artifacts inside the target directory (or an auto-named `./crowdly-reports/report-<timestamp>-<id>/` directory when `dir` is omitted):

```text
crowdly-reports/report-<timestamp>-<id>/
├── index.html      # Self-contained offline HTML report (opens via file://)
├── report.json     # Schema v1.0 summary, latency percentiles, insights, and OpenAPI breakdown
├── failures.json   # Captured failure records with total, captured, and omitted counts
└── timeline.json   # Recorded lifecycle and stage-transition events
```

---

## Key Capabilities

- **Offline-first HTML:** Zero external fonts, scripts, or CDN dependencies. Opens directly via `file://` with dark/light theme toggling and one-click `report.json` export.
- **XSS-safe serialization:** Untrusted strings are escaped via `escapeHtml()`, and embedded JSON payloads use `safeJsonForHtml()` (`src/reports/serializers.ts`).
- **Evidence-backed insights:** `generateInsights()` (`src/reports/report-builder.ts`) surfaces actionable observations based on error rate, tail latency, and status distribution.
- **Combined OpenAPI reports:** Multi-operation sequential `--spec` runs produce a unified report containing an **Operations Breakdown** table, **Skipped Operations** list, and an explicit **Execution Mode: Sequential** disclosure.
- **Interactive failure filtering:** Filter captured failures in `index.html` by search query, error category (`http_3xx`, `http_4xx`, `http_5xx`, `timeout`, `connection_refused`, `dns_error`, `tls_error`), or HTTP status code.

---

## Transactional Write Guarantees

`generateReport()` (`src/reports/report-generator.ts`) writes all four files atomically:

1. Stages all four files in a temporary sibling directory using `Promise.allSettled()`.
2. Verifies every file write succeeded before promoting the output directory.
3. When `overwrite: true` is used, backs up any existing target directory and restores it if promotion fails—ensuring a partial failure never corrupts an existing report.

---

## Data Limits & Disclosures

| Artifact                   | Limit / Behavior             | Notes                                                                                                  |
| -------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------ |
| `failures.json`            | Max `1,000` captured records | `total`, `captured`, and `omitted` counts are recorded explicitly                                      |
| `index.html` failure table | Max `500` rendered rows      | Displays matching subset with total/displayed count disclosure                                         |
| `timeline.json`            | Max `500` events             | Records `Load test started`, `Stage N started`, and `Load test finished` (`timelineKind: "lifecycle"`) |
| Latency percentiles        | In-memory sample array       | Exact nearest-rank `min`, `max`, `avg`, `p50`, `p90`, `p95`, `p99`; memory scales with total requests  |
