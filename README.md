<div align="center">

<img src="assets/crowdly-banner.svg" alt="Crowdly — HTTP Load Testing & OpenAPI Performance CLI" width="100%" />
<img src="assets/crowdly-banner.svg" alt="Crowdly — HTTP Load Testing &amp; OpenAPI Performance CLI" width="100%" />

<br />

<p>
  <img src="https://img.shields.io/badge/version-1.0.0-3B82F6?style=flat-square&labelColor=0B0E14" alt="Version 1.0.0" />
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
  A developer-focused HTTP load testing and OpenAPI performance-analysis CLI for local and authorized deployed APIs — with explicit traffic shaping, live terminal telemetry, transactional offline HTML/JSON reports, and strict secret redaction.
</p>

<p>
  <a href="#quick-start">Quick Start</a> ·
  <a href="docs/getting-started.md">Getting Started</a> ·
  <a href="docs/cli-reference.md">CLI Reference</a> ·
  <a href="docs/traffic-modes.md">Traffic Modes</a> ·
  <a href="docs/openapi.md">OpenAPI Guide</a> ·
  <a href="docs/reports.md">HTML Reports</a> ·
  <a href="docs/safety.md">Safety &amp; Redaction</a> ·
  <a href="ROADMAP.md">Roadmap</a> ·
  <a href="docs/index.md">All Docs</a>
</p>

</div>

---

## Why Crowdly?

Most load-testing tools either require heavy external runtimes or dump raw numbers into stdout without helping you inspect failures. Crowdly gives Node.js and API engineers a **zero-bloat, single-CLI workflow** from specification discovery to offline shareable reports:
Most load-testing tools either require heavy external runtimes or dump raw summary numbers into stdout without helping you inspect failures. Crowdly gives Node.js and API engineers a **single-CLI, zero-bloat workflow** from OpenAPI discovery to offline shareable reports:

- **Honest traffic semantics:** Virtual users (`--users`), target RPS (`--rate`), and connection concurrency (`--concurrency`) are independent, explicitly modeled controls.
- **OpenAPI-first testing:** Inspect local OpenAPI 3.0.x / 3.1.x JSON or YAML specs and execute load tests directly from them without hand-writing every URL.
- **Built-in safety & redaction:** Non-localhost targets require `--authorized`, redirects are never auto-followed, remote `$ref` URIs are blocked, and secrets are redacted across terminal, history, HTML, and JSON outputs.
- **Self-contained offline reports:** Generate a clean `file://`-ready HTML report plus structured `report.json`, `failures.json`, and `timeline.json` with zero CDN or network dependencies.
- **Explicit traffic semantics:** Virtual users (`--users`), target RPS (`--rate`), and connection concurrency (`--concurrency`) are independent controls, scheduled across `normal`, `stress`, `spike`, and `custom` stage profiles with configurable `--ramp-up` and `--ramp-down`.
- **OpenAPI-first testing:** Inspect local OpenAPI 3.0.x / 3.1.x JSON or YAML specifications and run load tests directly from them—either sequentially per operation or concurrently across a weighted pool (`--concurrent`).
- **Built-in safety and redaction:** Non-localhost targets require `--authorized`, redirects are never auto-followed (`redirect: 'manual'`), remote `$ref` URIs are blocked, and secrets are redacted across terminal output, history, HTML, and JSON artifacts.
- **Self-contained offline reports:** Generate a `file://`-ready `index.html` report alongside structured `report.json`, `failures.json`, and `timeline.json` with zero CDN or network dependencies.

---

## How Crowdly Works

<p align="center">
  <img src="assets/workflow.svg" alt="Crowdly End-to-End Workflow" width="100%" />
  <img src="assets/workflow.svg" alt="Crowdly End-to-End Testing Workflow" width="100%" />
</p>

1. **Configure:** Supply a target URL, a reusable `crowdly.config.json`, or a local OpenAPI `--spec` file.
2. **Validate:** Zod schemas enforce `SAFETY_LIMITS`; `validateTargetSafety()` verifies HTTP/HTTPS and `--authorized` for non-localhost endpoints.
3. **Execute:** `LoadTestEngine` coordinates a bounded worker pool (`min(activeUsers, concurrency)`) paced by `RateController`.
4. **Execute:** `LoadTestEngine` coordinates a bounded worker pool (`min(activeUsers, concurrency)`) paced by `RateController` and `WeightedEndpointSelector`.
5. **Monitor:** `LiveDashboard` renders live RPS, latency percentiles, status buckets, and progress in the terminal.
6. **Report:** `generateReport()` writes offline HTML and JSON artifacts transactionally, and `recordTestRun()` stores a secret-free entry in `~/.crowdly/history.json`.

---

## Architecture Overview

<p align="center">
  <img src="assets/architecture.svg" alt="Crowdly Modular Architecture" width="100%" />
</p>

Crowdly separates input parsing, safety validation, traffic scheduling, HTTP execution, metrics aggregation, terminal rendering, and report generation into independent ESM modules. See [docs/architecture.md](docs/architecture.md) for module details and programmatic TypeScript exports.
Crowdly separates input parsing, safety validation, traffic scheduling, HTTP execution, metrics aggregation, terminal rendering, and report generation into independent ESM modules. See [docs/architecture.md](docs/architecture.md) for module responsibilities, data flow, and programmatic TypeScript exports.

---

## Installation

**Requirements:** Node.js `>= 20.0.0`
**Prerequisites:** Node.js `>= 20.0.0` and `npm`.

```bash
git clone https://github.com/ma-nees/Crowdly.git
cd Crowdly
npm install
npm run build
```

Run via the built CLI:
Verify the built CLI:

```bash
node dist/cli/index.js --help
node dist/cli/index.js --version
```

> [!TIP]
> You can also link the binary globally during local development with `npm link` to invoke `crowdly` directly instead of `node dist/cli/index.js`.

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

### 2. Run a stepped stress or spike test

```bash
node dist/cli/index.js test http://localhost:3000/api/orders \
  --mode stress \
  --users 40 \
  --rate 50 \
  --duration 60s \
  --ramp-down 10s
```

### 3. Use a reusable configuration file

```bash
node dist/cli/index.js init
node dist/cli/index.js config validate crowdly.config.json
node dist/cli/index.js test --config crowdly.config.json --rate 25
```

### 3. Inspect and load-test an OpenAPI specification

### 4. Inspect and load-test an OpenAPI specification

```bash
node dist/cli/index.js openapi inspect ./openapi.yaml
node dist/cli/index.js test --spec ./openapi.yaml --tag users --param limit=10 --report
node dist/cli/index.js test --spec ./openapi.yaml --tag users --param limit=10 --concurrent --report
```

For a complete walkthrough, see [docs/getting-started.md](docs/getting-started.md).

---

## Live Terminal Dashboard

Crowdly renders a real-time, flicker-free terminal dashboard that handles narrow terminals, resize events, `NO_COLOR`, and `TERM=dumb` (or pass `--no-progress` for CI logs).

<p align="center">
  <img src="assets/terminal-preview.svg" alt="Crowdly Live Terminal Dashboard" width="88%" />
</p>

---

## Offline HTML & JSON Reports

Passing `--report [dir]` generates four synchronized files (`index.html`, `report.json`, `failures.json`, `timeline.json`) using a transactional temporary-directory write and backup-and-replace strategy:
Passing `--report [dir]` generates four synchronized files (`index.html`, `report.json`, `failures.json`, `timeline.json`) using a transactional temporary-directory write and backup-and-restore strategy:

<p align="center">
  <img src="assets/report-preview.svg" alt="Crowdly Offline HTML Report Preview" width="92%" />
</p>

- **Zero external dependencies:** Opens directly via `file://` with dark/light theme support and one-click JSON export.
- **Combined OpenAPI reports:** Multi-operation `--spec` runs include an **Operations Breakdown**, **Skipped Operations**, and an explicit **Execution Mode: Sequential** disclosure.
- **Zero external dependencies:** Opens directly via `file://` with dark/light theme support and one-click `report.json` export.
- **Combined OpenAPI reports:** Multi-operation sequential `--spec` runs include an **Operations Breakdown**, **Skipped Operations**, and an explicit **Execution Mode: Sequential** disclosure.
- **Failure investigation:** Filter captured failures by search query, error category (`http_3xx`, `http_4xx`, `http_5xx`, `timeout`, `connection_refused`, `dns_error`, `tls_error`), or HTTP status code.

---

## CLI Commands & Capabilities

## CLI Commands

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

## Safety Guardrails & Known Limitations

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
- **Sequential default for OpenAPI:** Multi-operation `--spec` runs execute sequentially by default unless `--concurrent` is passed.
- **Lifecycle & stage timeline:** `timeline.json` records start, stage transition, and finish events rather than periodic time-series metric buckets.
- **Shared timeout:** Connection and response timeout share `timeoutMs` via Node's native `fetch` `AbortSignal`.

---

## Project Structure

## Documentation Map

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
└── ROADMAP.md
```

| Guide                                      | Audience              | Summary                                                                      |
| ------------------------------------------ | --------------------- | ---------------------------------------------------------------------------- |
| [Documentation Index](docs/index.md)       | All users             | Complete navigation map across guides and references                         |
| [Getting Started](docs/getting-started.md) | New users             | Installation, first load test, reading metrics, and opening HTML reports     |
| [Traffic Modes](docs/traffic-modes.md)     | Performance engineers | `normal`, `stress`, `spike`, `custom` stages, ramp curves, and weights       |
| [CLI Reference](docs/cli-reference.md)     | All users             | All commands, flags, defaults, and shell examples                            |
| [Configuration](docs/configuration.md)     | Teams & CI            | `crowdly.config.json` schema, `endpoints[]`, `stages[]`, and `SAFETY_LIMITS` |
| [OpenAPI Support](docs/openapi.md)         | API engineers         | Spec validation, filtering, server precedence, auth schemes, and `$ref`      |
| [HTML & JSON Reports](docs/reports.md)     | QA & SREs             | Offline report artifacts, transactional writes, and data caps                |
| [Safety & Redaction](docs/safety.md)       | Security & platform   | Target gates, `LocalRefResolver`, and secret redaction rules                 |
| [Architecture](docs/architecture.md)       | Contributors          | Module boundaries, execution lifecycle, and TypeScript API exports           |
| [Troubleshooting](docs/troubleshooting.md) | All users             | Common errors, exit codes, OpenAPI failures, and Windows shell quoting       |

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

- **Roadmap:** See [ROADMAP.md](ROADMAP.md) for the v1.0.0 feature audit, phased plan, and v0.2.0 release audit.
- **Contributing:** See [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
- **Security & Support:** See [SECURITY.md](SECURITY.md) and [SUPPORT.md](SUPPORT.md).
- **License:** [MIT](LICENSE) — Maintained by [ma-nees](https://github.com/ma-nees/Crowdly).
