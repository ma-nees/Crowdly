<div align="center">

<img src="assets/crowdly-banner.svg" alt="Crowdly — HTTP Load Testing & OpenAPI Performance CLI" width="100%" />

<br />

<p>
  <img src="https://img.shields.io/badge/version-0.2.0-3B82F6?style=flat-square&labelColor=0B0E14" alt="Version 0.2.0" />
  <img src="https://img.shields.io/badge/node-%3E%3D20.0.0-10B981?style=flat-square&labelColor=0B0E14" alt="Node.js 20+" />
  <img src="https://img.shields.io/badge/license-MIT-CBD5E1?style=flat-square&labelColor=0B0E14" alt="MIT License" />
  <a href="https://github.com/ma-nees/Crowdly/actions/workflows/ci.yml">
    <img src="https://github.com/ma-nees/Crowdly/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI Status" />
  </a>
</p>

<p>
  <strong>Push your application. Find its breaking point. Understand every failure.</strong>
</p>

<p>
  A developer-focused HTTP load testing and OpenAPI performance analysis CLI for local and authorized deployed APIs — with live terminal telemetry, transactional offline HTML/JSON reports, reusable configs, and strict secret redaction.
</p>

<p>
  <a href="#quick-start">Quick Start</a> ·
  <a href="docs/cli-reference.md">CLI Reference</a> ·
  <a href="docs/openapi.md">OpenAPI Guide</a> ·
  <a href="docs/reports.md">HTML Reports</a> ·
  <a href="docs/safety.md">Safety &amp; Redaction</a> ·
  <a href="V1.0-ROADMAP.md">Roadmap</a>
</p>

</div>

---

## Why Crowdly?

Most load-testing tools either require heavy external runtimes or dump raw numbers into stdout without helping you inspect failures. Crowdly gives Node.js and API engineers a **zero-bloat, single-CLI workflow** from specification discovery to offline shareable reports:

- **Honest traffic semantics:** Virtual users (`--users`), target RPS (`--rate`), and connection concurrency (`--concurrency`) are independent, explicitly modeled controls.
- **OpenAPI-first testing:** Inspect local OpenAPI 3.0.x / 3.1.x JSON or YAML specs and execute load tests directly from them without hand-writing every URL.
- **Built-in safety & redaction:** Non-localhost targets require `--authorized`, redirects are never auto-followed, remote `$ref` URIs are blocked, and secrets are redacted across terminal, history, HTML, and JSON outputs.
- **Self-contained offline reports:** Generate a clean `file://`-ready HTML report plus structured `report.json`, `failures.json`, and `timeline.json` with zero CDN or network dependencies.

---

## How Crowdly Works

<p align="center">
  <img src="assets/workflow.svg" alt="Crowdly End-to-End Workflow" width="100%" />
</p>

1. **Configure:** Supply a target URL, a reusable `crowdly.config.json`, or a local OpenAPI `--spec` file.
2. **Validate:** Zod schemas enforce `SAFETY_LIMITS`; `validateTargetSafety()` verifies HTTP/HTTPS and `--authorized` for non-localhost endpoints.
3. **Execute:** `LoadTestEngine` coordinates a bounded worker pool (`min(activeUsers, concurrency)`) paced by `RateController`.
4. **Monitor:** `LiveDashboard` renders live RPS, latency percentiles, status buckets, and progress in the terminal.
5. **Report:** `generateReport()` writes offline HTML and JSON artifacts transactionally, and `recordTestRun()` stores a secret-free entry in `~/.crowdly/history.json`.

---

## Architecture Overview

<p align="center">
  <img src="assets/architecture.svg" alt="Crowdly Modular Architecture" width="100%" />
</p>

Crowdly separates input parsing, safety validation, traffic scheduling, HTTP execution, metrics aggregation, terminal rendering, and report generation into independent ESM modules. See [docs/architecture.md](docs/architecture.md) for module details and programmatic TypeScript exports.

---

## Installation

**Requirements:** Node.js `>= 20.0.0`

```bash
git clone https://github.com/ma-nees/Crowdly.git
cd Crowdly
npm install
npm run build
```

Run via the built CLI:

```bash
node dist/cli/index.js --help
node dist/cli/index.js --version
```

---

## Quick Start

### 1. Run a direct load test

```bash
node dist/cli/index.js test http://localhost:3000/api/health \
  --users 20 \
  --rate 10 \
  --duration 15s \
  --report ./crowdly-reports/health-check
```

### 2. Use a reusable configuration file

```bash
node dist/cli/index.js init
node dist/cli/index.js config validate crowdly.config.json
node dist/cli/index.js test --config crowdly.config.json --rate 25
```

### 3. Inspect and load-test an OpenAPI specification

```bash
node dist/cli/index.js openapi inspect ./openapi.yaml
node dist/cli/index.js test --spec ./openapi.yaml --tag users --param limit=10 --report
```

---

## Live Terminal Dashboard

Crowdly renders a real-time, flicker-free terminal dashboard that handles narrow terminals, resize events, `NO_COLOR`, and `TERM=dumb` (or pass `--no-progress` for CI logs).

<p align="center">
  <img src="assets/terminal-preview.svg" alt="Crowdly Live Terminal Dashboard" width="88%" />
</p>

---

## Offline HTML & JSON Reports

Passing `--report [dir]` generates four synchronized files (`index.html`, `report.json`, `failures.json`, `timeline.json`) using a transactional temporary-directory write and backup-and-replace strategy:

<p align="center">
  <img src="assets/report-preview.svg" alt="Crowdly Offline HTML Report Preview" width="92%" />
</p>

- **Zero external dependencies:** Opens directly via `file://` with dark/light theme support and one-click JSON export.
- **Combined OpenAPI reports:** Multi-operation `--spec` runs include an **Operations Breakdown**, **Skipped Operations**, and an explicit **Execution Mode: Sequential** disclosure.
- **Failure investigation:** Filter captured failures by search query, error category (`http_3xx`, `http_4xx`, `http_5xx`, `timeout`, `connection_refused`, `dns_error`, `tls_error`), or HTTP status code.

---

## CLI Commands & Capabilities

| Command                           | Purpose                                                        | Documentation                                            |
| --------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------- |
| `crowdly init`                    | Create a default `crowdly.config.json` (`--force`, `--output`) | [CLI Reference](docs/cli-reference.md#crowdly-init)      |
| `crowdly test [url]`              | Run an HTTP load test via URL, `--config`, or `--spec`         | [CLI Reference](docs/cli-reference.md#crowdly-test-url)  |
| `crowdly config validate \| show` | Validate config schema or inspect with secrets redacted        | [Configuration](docs/configuration.md)                   |
| `crowdly history`                 | List recent runs from `~/.crowdly/history.json`                | [CLI Reference](docs/cli-reference.md#crowdly-history)   |
| `crowdly replay [id]`             | Reconstruct safe `posix`, `powershell`, or `cmd` commands      | [CLI Reference](docs/cli-reference.md#crowdly-replay-id) |
| `crowdly openapi inspect <path>`  | Validate and inspect local OpenAPI 3.0.x / 3.1.x specs         | [OpenAPI Guide](docs/openapi.md)                         |

Supported HTTP methods: `GET`, `POST`, `PUT`, `PATCH`, `DELETE` (with custom headers, JSON bodies, manual redirect handling, and per-request timeouts).

---

## Safety Mechanisms & Known Limitations

Crowdly enforces strict guardrails by default ([docs/safety.md](docs/safety.md)):

- **Authorization gate:** Only `localhost`, `127.0.0.1`, `::1`, and `[::1]` run without `--authorized`.
- **Hard limits (`SAFETY_LIMITS`):** Caps at `5,000` users, `5,000` RPS, `1,000` concurrency, `1h` duration, `1,000,000` requests, and `100ms`–`120s` timeouts.
- **OpenAPI isolation:** Rejects remote specs/refs, enforces lexical + `realpath` symlink containment, and uses `Object.hasOwn()` for JSON Pointers.
- **Secret redaction:** Redacts sensitive headers, URL userinfo, Bearer/Basic tokens, and standard or custom query `apiKey` names across logs, dashboard, reports, and history.

### Known Limitations

- **Latency sample retention:** Exact latency percentiles (`avg`, `p50`, `p90`, `p95`, `p99`) retain per-request latency samples in memory, so memory usage increases with total requests. Failure (`1,000` captured / `500` HTML table rows) and timeline (`500` events) limits are separate.
- **Sequential OpenAPI execution:** Multi-operation `--spec` runs execute operations sequentially rather than concurrently.
- **Lifecycle timeline:** `timeline.json` records start and finish lifecycle events rather than periodic time-series samples.
- **Shared timeout:** Connection timeout shares `timeoutMs` via Node's native `fetch` `AbortSignal`.

---

## Project Structure

```text
crowdly/
├── assets/                 # SVG branding, architecture, and preview visuals
├── docs/                   # Detailed CLI, config, OpenAPI, safety, and report guides
├── src/
│   ├── cli/                # Commander program and entrypoint
│   ├── commands/           # init, test, config, history, replay, openapi
│   ├── config/             # Defaults, SAFETY_LIMITS, Zod schemas, loader
│   ├── dashboard/          # ANSI-safe terminal dashboard and formatters
│   ├── engine/             # LoadTestEngine and HTTP request executor
│   ├── history/            # History storage, recorder, and cross-shell replay
│   ├── metrics/            # MetricsCollector and nearest-rank percentiles
│   ├── openapi/            # Loader, validator, LocalRefResolver, inspector, planner
│   ├── reports/            # Combined results, insights, serializers, transactional HTML/JSON
│   ├── safety/             # Target safety validation and header redaction
│   └── traffic/            # RateController (RPS pacing and VU ramp-up)
├── tests/                  # Unit and integration test suites (Vitest)
├── CHANGELOG.md
├── CONTRIBUTING.md
├── SECURITY.md
└── V1.0-ROADMAP.md
```

---

## Development & Quality Checks

```bash
npm run format:check
npm run typecheck
npm run lint
npm test
npm run build
```

All pull requests are verified on GitHub Actions across `ubuntu-latest`, `windows-latest`, and `macos-latest` on Node.js `20` and `22`.

---

## Roadmap, Contributing & License

- **Roadmap:** See [V1.0-ROADMAP.md](V1.0-ROADMAP.md) for the v1.0.0 feature audit and phased plan (stress/spike modes, time-series charts, breaking-point detection, stateful workflows, and CI threshold gates).
- **Contributing:** See [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
- **Security & Support:** See [SECURITY.md](SECURITY.md) and [SUPPORT.md](SUPPORT.md).
- **License:** [MIT](LICENSE) — Maintained by [ma-nees](https://github.com/ma-nees/Crowdly).
