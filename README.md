# Crowdly

> Push your application. Find its breaking point. Understand every failure.

A powerful, developer-friendly load testing CLI to simulate traffic, stress-test APIs, detect performance bottlenecks, and generate detailed HTML reports for local and deployed applications.

## Status

Crowdly is currently in early development (`v0.1.0`).

## Requirements

- Node.js 20+

## Development

```bash
npm install
npm run typecheck
npm run lint
npm test
npm run build
```

## CLI Usage

```bash
node dist/cli/index.js --help
node dist/cli/index.js --version
node dist/cli/index.js test http://localhost:3000 --users 20 --rate 10 --duration 10s
node dist/cli/index.js test http://localhost:3000 --report ./crowdly-reports/my-run
```

## HTML & JSON Reports

Pass `--report [dir]` to `crowdly test` to generate a self-contained, offline-ready report:

```text
crowdly-reports/report-<timestamp>/
├── index.html      # Self-contained offline HTML dashboard (opens via file://)
├── report.json     # Versioned (1.0) machine-readable summary, latency, and insights
├── failures.json   # Recorded failure details
└── timeline.json   # Recorded timeline events
```

### Security & Redaction

- Sensitive headers (`Authorization`, `X-API-Key`, `Cookie`, etc.) and sensitive URL query parameters (`token`, `api_key`, `secret`, etc.) are automatically redacted.
- All untrusted strings are HTML-escaped and JSON is safely serialized to prevent script injection.
- Reports are completely offline with zero external network dependencies.

### Known Limitations & Data Limits

- **Failure capture & display limits:** The engine retains up to **1,000** detailed failure records (`capturedRecords`) in memory and exports all of them to `failures.json`. The HTML report table displays up to **500** matching records at a time and discloses total, captured, omitted, and displayed counts.
- **Overwrite behavior:** Existing non-empty report directories are never overwritten by default. When `overwrite: true` is used programmatically, reports are generated in a temporary sibling directory and swapped via backup-and-replace.
- **Timeline:** `timeline.json` currently records test lifecycle events (`Load test started`, `Load test finished`), not periodic throughput or latency samples.
- **Connection timeout:** Connection-only timeout is shared with the per-request `timeoutMs` via Node's native `fetch` `AbortSignal`.

## License

MIT
