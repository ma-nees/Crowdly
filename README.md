# Crowdly

> Push your application. Find its breaking point. Understand every failure.

A powerful, developer-friendly load testing CLI to simulate traffic, stress-test APIs, detect performance bottlenecks, and generate detailed HTML reports for local and deployed applications.

## Status

Crowdly is currently at `v0.2.0`.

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
node dist/cli/index.js init
node dist/cli/index.js config validate crowdly.config.json
node dist/cli/index.js config show crowdly.config.json
node dist/cli/index.js test --config crowdly.config.json
node dist/cli/index.js test http://localhost:3000 --users 20 --rate 10 --duration 10s
node dist/cli/index.js test http://localhost:3000 --report ./crowdly-reports/my-run
node dist/cli/index.js history --limit 10
node dist/cli/index.js replay --dry-run
```

## Reusable Configuration (`crowdly.config.json`)

Run `crowdly init` to create a default `crowdly.config.json` (use `--force` to overwrite).

- **Precedence:** Explicit CLI flags always override values loaded from `--config`.
- **Relative paths:** `report.output` is resolved relative to the configuration file's directory.
- **Validation & inspection:** Use `crowdly config validate` to check schema validity and `crowdly config show` to inspect the configuration with sensitive headers, URL credentials, and bodies redacted.

## Test History & Replay

Crowdly stores non-sensitive run metadata in `~/.crowdly/history.json` (capped at 50 entries; overrideable via `CROWDLY_HISTORY_PATH`).

- `crowdly history` lists recent runs with timestamp, target, request count, success rate, duration, and report path.
- `crowdly replay [id] --dry-run` reconstructs a safe `crowdly test` command without storing or restoring credentials, headers, or request bodies. Pass `--execute` to run it.

## OpenAPI Inspection & Load Testing

Crowdly supports local OpenAPI 3.0.x and 3.1.x JSON/YAML specifications (remote specs and remote `$ref` URLs are rejected for security).

```bash
node dist/cli/index.js openapi inspect ./openapi.yaml
node dist/cli/index.js openapi inspect ./openapi.yaml --json
node dist/cli/index.js test --spec ./openapi.yaml --server http://127.0.0.1:3000 --tag users --param limit=10
```

- **Server precedence:** `--server` > operation `servers` > path `servers` > root `servers` (supports server URL variables with defaults).
- **Authentication:** Supports `http` (`bearer`, `basic`) and `apiKey` (`header`, `query`, `cookie`) schemes via `CROWDLY_BEARER_TOKEN`, `CROWDLY_BASIC_AUTH`, `CROWDLY_API_KEY`, `--header`, or `--param`. Alternative security requirement objects use OR semantics (first satisfied alternative wins).
- **Execution mode:** Multi-operation `--spec` runs execute selected operations **sequentially** through the load-test engine and never invent missing required parameters or request bodies.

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

- **Latency sample retention:** Exact latency percentiles (`avg`, `p50`, `p90`, `p95`, `p99`) retain per-request latency samples in memory, so memory usage increases with the total number of requests. Failure and timeline retention limits are separate.
- **Failure capture & display limits:** The engine retains up to **1,000** detailed failure records (`capturedRecords`) in memory and exports all of them to `failures.json`. The HTML report table displays up to **500** matching records at a time and discloses total, captured, omitted, and displayed counts.
- **Overwrite behavior:** Existing non-empty report directories are never overwritten by default. When `overwrite: true` is used programmatically, reports are generated in a temporary sibling directory and swapped via backup-and-replace.
- **Timeline:** `timeline.json` currently records test lifecycle events (`Load test started`, `Load test finished`), not periodic throughput or latency samples.
- **Connection timeout:** Connection-only timeout is shared with the per-request `timeoutMs` via Node's native `fetch` `AbortSignal`.

## License

MIT
