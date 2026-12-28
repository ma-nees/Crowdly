# Changelog

![Crowdly Banner](assets/crowdly-banner.svg)

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-12-28

### Added

- Stage-aware traffic modes (`--mode normal|stress|spike|custom`) and `--ramp-down` scheduling in `RateController`, `LoadTestConfigSchema`, and `CrowdlyConfigFileSchema`.
- Custom multi-stage traffic profiles via `load.stages` in `crowdly.config.json`.
- Weighted multi-endpoint traffic distribution via `WeightedEndpointSelector` (smooth weighted round-robin), `endpoints[]` in configuration files, and `--concurrent` execution for OpenAPI `--spec` runs.
- Continuous time-series metric buckets in `timeline.json` (`timelineKind: "time_series"`, `sampleIntervalMs`, `buckets[]`) alongside stage transition and lifecycle events.
- Bounded-memory latency sampling (`BoundedLatencySampler`, Algorithm R reservoir) in `MetricsCollector` with exact `min`/`max`/`avg` and disclosed approximate percentiles above `10,000` samples.
- Self-contained offline SVG performance charts (throughput, latency trends, success/failure, error rate, endpoint comparisons) and evidence-based breaking-point analysis (`analyzeBreakingPoint`) in HTML/JSON reports.
- Live dashboard enhancements: dedicated `Error Rate`, RPS sparkline, and recent sanitized error stream.
- Stateful multi-step HTTP workflows (`workflow[]` / `executeWorkflowIteration`) with isolated per-VU cookies, tokens, and JSON/header/cookie extraction.
- Fixed and bounded random per-request delays (`--delay`, `--delay-max`) and workflow think-time.
- External payload file support (`--payload-file`, `target.payloadFile`) for `.json`, `.txt`, `.form`, and `.urlencoded` with a `5 MB` cap.
- Configurable retry policies (`--retries`, `--retry-backoff`, `--retry-unsafe`) with bounded exponential backoff, jitter, and unsafe-method safeguards.
- Direct CLI authentication conveniences (`--bearer`, `--api-key`) with automatic secret redaction.
- CI/SLO threshold gates (`--max-error-rate`, `--min-rps`, `--max-avg-latency`, `--max-p95`, `--max-p99`, `--min-success`, `--threshold-json`) returning exit code `2` on breach.
- Interactive TTY guided wizard (`crowdly init --interactive`, `crowdly test --interactive`), named configuration profiles (`crowdly profile <save|list|show|delete>`), standalone config export (`crowdly config export`), cross-platform clipboard copy & secret-free command generation (`config command --copy`, `replay --copy`), print CSS, and PKZIP report bundles (`--report-zip`).
- Independent connection-establishment timeout (`--connect-timeout`, `limits.connectTimeout`) via Node's native `node:http` / `node:https` transport.
- OpenAPI non-JSON request body support for `application/x-www-form-urlencoded`, `text/plain`, and `multipart/form-data` (via native `FormData` without manual boundaries).

### Security

- DNS-pinned `node:http` / `node:https` socket lookup (`createPinnedLookup`) eliminating DNS rebinding TOCTOU gaps while preserving HTTP `Host` headers, TLS SNI, and manual redirects.
- Explicit production target confirmation (`--env production --confirm-production`), cloud metadata blocking (`169.254.169.254`, `metadata.google.internal`, `::ffff:169.254.169.254`), private/link-local IP gating (`--allow-private`), and redirect revalidation (`revalidateRedirectLocation`).

### Changed

- Updated `RateController` ramp-up and ramp-down minimum rate floor to `5%` (`0.05`) of target RPS to prevent division-by-zero intervals while preserving smooth scaling.

## [0.2.0] - 2026-12-28

### Added

- OpenAPI 3.0.x and 3.1.x JSON/YAML specification import and inspection (`crowdly openapi inspect`).
- OpenAPI-driven load testing (`crowdly test --spec`) with tag/include/exclude endpoint selection, parameter/body mapping, server precedence (`--server` > operation > path > root), and server URL variable substitution.
- OpenAPI authentication support for HTTP Bearer, HTTP Basic, and header/query/cookie API keys with OR/AND/`{}`/`security: []` semantics.
- Combined sequential multi-operation HTML and JSON reports with per-operation breakdowns and skipped-operation disclosures.
- Live terminal dashboard with ANSI-aware truncation, resize handling, `NO_COLOR`/`TERM=dumb` support, and `--no-progress` mode.
- Transactional HTML/JSON report generation (`index.html`, `report.json`, `failures.json`, `timeline.json`) with offline `file://` support.
- Reusable `crowdly.config.json` workflows (`crowdly init`, `crowdly config validate/show`, `crowdly test --config`) and secret-safe run history/replay (`crowdly history`, `crowdly replay`).

### Security

- Strict local `$ref` resolution with URI-scheme rejection, lexical/realpath symlink-traversal prevention, and own-property JSON Pointer checks.
- Strict OpenAPI security-scheme enforcement preventing fail-open execution when `components.securitySchemes` is missing, empty, or lacks a referenced scheme.
- Comprehensive redaction of sensitive headers, URL credentials, and standard or custom API-key query parameters (including URL-encoded and regex-metacharacter names) across terminal output, timeline, failures, reports, and history.

## [0.1.0] - Unreleased

### Added

- Initial project foundation, TypeScript ESM setup, and CLI entry point (`--help`, `--version`).
- Vitest, ESLint, Prettier, and GitHub Actions CI configuration.
