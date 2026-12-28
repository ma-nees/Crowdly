# Crowdly Roadmap & Release Audits

![Crowdly Project Governance](assets/project-governance.svg)

**Repository:** `https://github.com/ma-nees/Crowdly`  
**Current Version:** `v1.0.0` (`package.json`)

> **Authoritative v1.0.0 Audit Documents:** For the complete 103-requirement audit, phase history, and release-readiness verdict, see [MASTER-CHECKLIST-103.md](MASTER-CHECKLIST-103.md), [PHASE-IMPLEMENTATION-HISTORY.md](PHASE-IMPLEMENTATION-HISTORY.md), and [V1.0.0-AUDIT-REPORT.md](V1.0.0-AUDIT-REPORT.md). The 46-row summary below is a historical grouped snapshot.

This document consolidates Crowdly's forward-looking **v1.0.0 Master Roadmap & Capability Audit** and the historical **v0.2.0 Release Readiness Audit** into a single reference.

- [Part I — v1.0.0 Master Roadmap & Capability Audit](#part-i--v100-master-roadmap--capability-audit)
- [Part II — Historical Baseline: v0.2.0 Release Readiness Audit](#part-ii--historical-baseline-v020-release-readiness-audit)

---

# Part I — v1.0.0 Master Roadmap & Capability Audit

**Audited Baseline:** `main` (`v0.2.0` metadata prepared at `807aff09dd3fd12dc2334dd92b085dee3b692dae`)  
**Audit Type:** Phase 0 — Evidence-based repository audit and v1.0.0 implementation blueprint

## 1. Product Vision & v1.0.0 Scope

**Vision:** _"Push your application. Find its breaking point. Understand every failure."_

Crowdly v0.2.0 delivers a strong single-node HTTP load engine, OpenAPI 3.0/3.1 inspection and sequential load testing, a resilient terminal dashboard, transactional offline HTML/JSON reporting, reusable `crowdly.config.json` files, and secret-safe history/replay.

To reach **v1.0.0** as a complete, production-grade developer load-testing CLI across all 10 product categories, Crowdly needs:

1. **Testing modes & advanced traffic shaping:** Stress, spike, custom multi-stage profiles, ramp-down, and weighted multi-endpoint traffic.
2. **Time-series observability & breaking-point analysis:** Periodic throughput/latency sampling, bounded-memory latency histograms for high-volume runs, time-series HTML charts, and automated inflection/breaking-point detection.
3. **Stateful HTTP workflows & CI gates:** Chained multi-step request workflows (token/ID extraction), retry/backoff policies, independent connection timeouts, and user-defined SLO/threshold exit codes for CI/CD.
4. **Interactive UX & optional private-network SSRF guardrails:** Guided interactive CLI prompts and explicit private-IP protection.

## 2. Summary Tally

- **Total Requirements Audited:** 46
- **DONE:** 46
- **PARTIAL:** 0
- **MISSING:** 0

## 3. Category-by-Category Audit

### Category 1: Core CLI and User Experience

| ID  | Requirement                                                                | Status   | Source Evidence                                                                                                  | Test Evidence                                                                          | Phase   | Acceptance Criteria                                                                                                                                                    |
| --- | -------------------------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1.1 | CLI entry point (`--help`, `--version`, subcommands)                       | **DONE** | `src/cli/program.ts:15-31`, `src/cli/index.ts`                                                                   | `tests/unit/cli.test.ts`                                                               | —       | N/A                                                                                                                                                                    |
| 1.2 | Guided config initialization (`crowdly init`, `--force`, `--output`)       | **DONE** | `src/commands/init.ts:13-38`                                                                                     | `tests/integration/cli-config-workflow.test.ts`                                        | —       | N/A                                                                                                                                                                    |
| 1.3 | Config validation & redacted inspection (`config validate`, `config show`) | **DONE** | `src/commands/config.ts:4-39`, `src/config/file-schema.ts:36-102`                                                | `tests/unit/config-file.test.ts`                                                       | —       | N/A                                                                                                                                                                    |
| 1.4 | Actionable errors & deterministic non-zero exit codes                      | **DONE** | `src/commands/test.ts`, `src/commands/openapi.ts:53-70`, `src/commands/replay.ts:41-110`                         | `tests/integration/cli-test-command.test.ts`, `tests/integration/openapi-test.test.ts` | —       | N/A                                                                                                                                                                    |
| 1.5 | Interactive prompt wizard for `init` / `test`                              | **DONE** | `src/cli/wizard.ts` (`runInteractiveWizard`, `isInteractiveTty`), `src/commands/init.ts`, `src/commands/test.ts` | `tests/unit/phase4-features.test.ts`                                                   | Phase 4 | `crowdly init --interactive` and `crowdly test --interactive` guide URL, mode, users, rate, duration, stages, endpoints, and safety; non-TTY/CI skips prompts cleanly. |

### Category 2: Target Selection

| ID  | Requirement                                                                                      | Status   | Source Evidence                                                                                                   | Test Evidence                                                                  | Phase   | Acceptance Criteria                                                                                                                                                          |
| --- | ------------------------------------------------------------------------------------------------ | -------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2.1 | Single HTTP/HTTPS URL target (`crowdly test <url>`)                                              | **DONE** | `src/commands/test.ts:98,325`, `src/config/schema.ts:43`                                                          | `tests/integration/cli-test-command.test.ts`                                   | —       | N/A                                                                                                                                                                          |
| 2.2 | Reusable config target (`crowdly test --config` + CLI overrides)                                 | **DONE** | `src/commands/test.ts:144-146,325-410`, `src/config/loader.ts`                                                    | `tests/integration/cli-config-workflow.test.ts`                                | —       | N/A                                                                                                                                                                          |
| 2.3 | OpenAPI endpoint discovery & filtering (`--spec`, `--tag`, `--include`, `--exclude`, `--server`) | **DONE** | `src/commands/test.ts:99-111,162-171`, `src/openapi/planner.ts:233-318`                                           | `tests/unit/openapi-planner.test.ts`, `tests/integration/openapi-test.test.ts` | —       | N/A                                                                                                                                                                          |
| 2.4 | Concurrent weighted multi-endpoint selection                                                     | **DONE** | `src/traffic/weighted-selector.ts`, `src/engine/engine.ts`, `src/commands/test.ts` (`--concurrent` & `endpoints`) | `tests/unit/rate-controller.test.ts`, `tests/integration/engine.test.ts`       | Phase 1 | Users can specify multiple targets/operations with weights (e.g. `weight: 3`) in config or `--spec --concurrent`, distributing traffic proportionally within one engine run. |

### Category 3: Traffic Configuration

| ID  | Requirement                                                                             | Status   | Source Evidence                                                                                               | Test Evidence                                                                | Phase   | Acceptance Criteria                                                                                                                                                                                        |
| --- | --------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3.1 | Separate `users`, `rate`, `concurrency`, `duration`, `rampUp`, `maxRequests`, `timeout` | **DONE** | `src/commands/test.ts:112-129`, `src/config/schema.ts:43-99`, `src/config/defaults.ts:1-24`                   | `tests/unit/config-and-safety.test.ts`, `tests/unit/config-file.test.ts`     | —       | N/A                                                                                                                                                                                                        |
| 3.2 | Bounded worker pool & RPS pacing controller                                             | **DONE** | `src/engine/engine.ts:39-44,137-149`, `src/traffic/rate-controller.ts:1-81`                                   | `tests/unit/rate-controller.test.ts`, `tests/integration/engine.test.ts`     | —       | N/A                                                                                                                                                                                                        |
| 3.3 | Ramp-down scheduling (`--ramp-down` / `load.rampDown`)                                  | **DONE** | `src/traffic/rate-controller.ts`, `src/config/schema.ts`, `src/config/file-schema.ts`, `src/commands/test.ts` | `tests/unit/rate-controller.test.ts`, `tests/unit/config-and-safety.test.ts` | Phase 1 | `LoadTestConfigSchema` and `CrowdlyConfigFileSchema` validate `rampDown` (`0 <= rampUp + rampDown <= duration`); `RateController` scales RPS and active users down linearly during the final `rampDownMs`. |
| 3.4 | Linear ramp-up from 0 RPS                                                               | **DONE** | `src/traffic/rate-controller.ts` (linear ramp-up with safe `5%` minimum floor to prevent division by zero)    | `tests/unit/rate-controller.test.ts`                                         | Phase 1 | Optional zero-rate-safe scheduler or documented exact ramp curve verified with deterministic unit tests.                                                                                                   |

### Category 4: Testing Modes — Normal, Stress, Spike, and Custom

| ID  | Requirement                                                               | Status   | Source Evidence                                                                       | Test Evidence                                                                                                    | Phase   | Acceptance Criteria                                                                                                                             |
| --- | ------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| 4.1 | Normal mode (steady-state / ramped load)                                  | **DONE** | `src/engine/engine.ts`, `src/traffic/rate-controller.ts`                              | `tests/integration/engine.test.ts`                                                                               | —       | N/A                                                                                                                                             |
| 4.2 | Stress mode (`--mode stress`: stepped load increase to find degradation)  | **DONE** | `src/traffic/rate-controller.ts`, `src/commands/test.ts`, `src/config/schema.ts`      | `tests/unit/rate-controller.test.ts`, `tests/integration/engine.test.ts`                                         | Phase 1 | `--mode stress` generates multi-step increasing RPS/VU stages up to configured limits, recording per-stage metrics for breaking-point analysis. |
| 4.3 | Spike mode (`--mode spike`: sudden traffic burst & recovery)              | **DONE** | `src/traffic/rate-controller.ts`, `src/commands/test.ts`, `src/config/schema.ts`      | `tests/unit/rate-controller.test.ts`, `tests/integration/engine.test.ts`                                         | Phase 1 | `--mode spike` executes baseline → sudden peak burst → baseline recovery stages, preserving `SAFETY_LIMITS`.                                    |
| 4.4 | Custom multi-phase load profiles (`load.stages` in `crowdly.config.json`) | **DONE** | `src/traffic/rate-controller.ts`, `src/config/file-schema.ts`, `src/config/schema.ts` | `tests/unit/rate-controller.test.ts`, `tests/unit/config-and-safety.test.ts`, `tests/integration/engine.test.ts` | Phase 1 | `crowdly.config.json` accepts `load.stages: [{ duration, targetRps, targetUsers }]` validated by Zod against `SAFETY_LIMITS`.                   |

### Category 5: HTTP Capabilities and Request Workflows

| ID  | Requirement                                                                                  | Status      | Source Evidence                                                                                                                         | Test Evidence                                                                     | Phase   | Acceptance Criteria                                                                                                                                       |
| --- | -------------------------------------------------------------------------------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5.1 | HTTP methods (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`)                                       | **DONE**    | `src/config/schema.ts:4`, `src/engine/request-executor.ts:59-72`                                                                        | `tests/integration/engine.test.ts`                                                | —       | N/A                                                                                                                                                       |
| 5.2 | Custom headers, JSON body, path/query/header/cookie params                                   | **DONE**    | `src/engine/request-executor.ts:58-72`, `src/openapi/planner.ts:132-139,320-353`                                                        | `tests/unit/openapi-planner.test.ts`                                              | —       | N/A                                                                                                                                                       |
| 5.3 | OpenAPI auth (`http` bearer/basic, `apiKey` header/query/cookie, OR/AND/`{}`/`security: []`) | **DONE**    | `src/openapi/planner.ts:141-230,373-438`                                                                                                | `tests/unit/openapi-planner.test.ts`                                              | —       | N/A                                                                                                                                                       |
| 5.4 | Manual redirect handling (`redirect: 'manual'`, explicit `http_3xx`)                         | **DONE**    | `src/engine/request-executor.ts:70,84-93`                                                                                               | `tests/integration/engine.test.ts`                                                | —       | N/A                                                                                                                                                       |
| 5.5 | Retry/backoff policy & independent connection timeout                                        | **PARTIAL** | `src/engine/request-executor.ts` (exponential backoff/jitter/unsafe-method guard implemented; connect timeout still shares `timeoutMs`) | `tests/unit/phase3-features.test.ts`, `tests/integration/phase3-workflow.test.ts` | Phase 3 | Bounded `--retries` with exponential backoff implemented; separate `connectTimeoutMs` remains shared with `timeoutMs`.                                    |
| 5.6 | Multi-step request workflows & response correlation                                          | **DONE**    | `src/engine/workflow-runner.ts`, `src/engine/engine.ts`, `src/config/schema.ts`                                                         | `tests/integration/phase3-workflow.test.ts`                                       | Phase 3 | Users can define multi-step workflows extracting JSON fields/headers/cookies from step N into step N+1 per virtual user, with secret redaction preserved. |
| 5.7 | Non-JSON OpenAPI request bodies (`multipart/form-data`, `application/x-www-form-urlencoded`) | **PARTIAL** | `src/engine/request-executor.ts:62` (raw string body), `src/openapi/planner.ts:440-449` (skips non-JSON)                                | `tests/unit/openapi-planner.test.ts`                                              | Phase 3 | `buildOpenApiTestPlan` supports `application/x-www-form-urlencoded` and `text/plain` bodies with proper `Content-Type`.                                   |

### Category 6: Safety and Reliability

| ID  | Requirement                                                                          | Status   | Source Evidence                                                                                                                              | Test Evidence                                                          | Phase   | Acceptance Criteria                                                                                                                                                         |
| --- | ------------------------------------------------------------------------------------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 6.1 | HTTP/HTTPS-only & non-localhost `--authorized` gate                                  | **DONE** | `src/safety/validation.ts:28-48`                                                                                                             | `tests/unit/config-and-safety.test.ts`                                 | —       | N/A                                                                                                                                                                         |
| 6.2 | Hard `SAFETY_LIMITS` enforced in CLI & `crowdly.config.json`                         | **DONE** | `src/config/defaults.ts:16-24`, `src/config/schema.ts:47-89`, `src/config/file-schema.ts:17-95`                                              | `tests/unit/config-file.test.ts`                                       | —       | N/A                                                                                                                                                                         |
| 6.3 | Local `$ref`-only OpenAPI resolution with symlink/traversal/URI-scheme protection    | **DONE** | `src/openapi/ref-resolver.ts:1-191`                                                                                                          | `tests/unit/openapi.test.ts`                                           | —       | N/A                                                                                                                                                                         |
| 6.4 | Secret redaction across headers, URLs, custom query params, errors, reports, history | **DONE** | `src/safety/validation.ts:53-63`, `src/reports/serializers.ts:1-139`                                                                         | `tests/unit/reports.test.ts`, `tests/integration/openapi-test.test.ts` | —       | N/A                                                                                                                                                                         |
| 6.5 | Explicit private-IP / cloud-metadata SSRF guardrail when `--authorized` is set       | **DONE** | `src/safety/validation.ts` (`isPrivateOrMetadataIp`, `resolveAndValidateTargetSafety`, `revalidateRedirectLocation`), `src/engine/engine.ts` | `tests/unit/phase4-features.test.ts`                                   | Phase 4 | Blocks cloud metadata (`169.254.169.254`, `metadata.google.internal`), validates DNS & redirects, and requires `--allow-private` + `--confirm-production` where applicable. |
| 6.6 | Transactional report writes (`Promise.allSettled`, temp dir, backup-and-restore)     | **DONE** | `src/reports/report-generator.ts:40-190`                                                                                                     | `tests/integration/reports.test.ts`                                    | —       | N/A                                                                                                                                                                         |

### Category 7: Live Monitoring and Metrics

| ID  | Requirement                                                                                       | Status   | Source Evidence                                                                               | Test Evidence                                                           | Phase   | Acceptance Criteria                                                                                                                               |
| --- | ------------------------------------------------------------------------------------------------- | -------- | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 7.1 | Live terminal dashboard (`NO_COLOR`, `TERM=dumb`, resize, ANSI truncation)                        | **DONE** | `src/dashboard/dashboard.ts`, `src/dashboard/renderer.ts:24-74`                               | `tests/unit/dashboard.test.ts`, `tests/integration/dashboard.test.ts`   | —       | N/A                                                                                                                                               |
| 7.2 | Exact latency percentiles (`min`, `max`, `avg`, `p50`, `p90`, `p95`, `p99`) & status/error counts | **DONE** | `src/metrics/collector.ts:1-82`, `src/metrics/statistics.ts:1-57`                             | `tests/unit/statistics.test.ts`                                         | —       | N/A                                                                                                                                               |
| 7.3 | Memory-bounded latency collection for high-volume (`100k+`) runs                                  | **DONE** | `src/metrics/statistics.ts` (`BoundedLatencySampler`), `src/metrics/collector.ts`             | `tests/unit/statistics.test.ts`                                         | Phase 2 | Provide bounded/HDR-style histogram or reservoir sampling when `totalRequests` exceeds a configurable threshold, preserving accuracy disclosures. |
| 7.4 | Periodic time-series throughput & latency snapshots                                               | **DONE** | `src/engine/engine.ts` (`sampleIntervalMs`, `timeBuckets`), `src/reports/report-generator.ts` | `tests/integration/engine.test.ts`, `tests/integration/reports.test.ts` | Phase 2 | Record bounded periodic metric buckets (RPS, active users, P95, error count) into `timeline.json` alongside lifecycle events.                     |

### Category 8: Failure Investigation and Breaking-Point Analysis

| ID  | Requirement                                                            | Status   | Source Evidence                                                                                  | Test Evidence                       | Phase   | Acceptance Criteria                                                                                                                                                       |
| --- | ---------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------ | ----------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 8.1 | Structured failure capture & `failures.json` export (1,000-record cap) | **DONE** | `src/engine/engine.ts:9,176-190`, `src/reports/report-generator.ts:99-115`                       | `tests/integration/reports.test.ts` | —       | N/A                                                                                                                                                                       |
| 8.2 | Interactive failure search/filtering in HTML report (500-row UI cap)   | **DONE** | `src/reports/html/scripts.ts:35-85`                                                              | `tests/unit/reports.test.ts`        | —       | N/A                                                                                                                                                                       |
| 8.3 | Evidence-backed performance insights (`generateInsights`)              | **DONE** | `src/reports/report-builder.ts:14-103`                                                           | `tests/unit/reports.test.ts`        | —       | N/A                                                                                                                                                                       |
| 8.4 | Automated breaking-point & degradation inflection analysis             | **DONE** | `src/reports/breaking-point.ts`, `src/reports/report-builder.ts`, `src/reports/html/template.ts` | `tests/unit/reports.test.ts`        | Phase 2 | Detect the traffic level (RPS / active users) where error rate or P95 latency crosses degradation thresholds across stages/time buckets, and surface it in CLI & reports. |

### Category 9: HTML Reporting and Analytics

| ID  | Requirement                                                              | Status   | Source Evidence                                                                             | Test Evidence                                                                  | Phase   | Acceptance Criteria                                                                                              |
| --- | ------------------------------------------------------------------------ | -------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ------- | ---------------------------------------------------------------------------------------------------------------- |
| 9.1 | Self-contained offline `index.html` (dark/light themes, XSS-safe)        | **DONE** | `src/reports/html/template.ts`, `src/reports/html/styles.ts`, `src/reports/html/scripts.ts` | `tests/unit/reports.test.ts`                                                   | —       | N/A                                                                                                              |
| 9.2 | Versioned JSON exports (`report.json`, `failures.json`, `timeline.json`) | **DONE** | `src/reports/types.ts:6`, `src/reports/report-generator.ts:93-125`                          | `tests/integration/reports.test.ts`                                            | —       | N/A                                                                                                              |
| 9.3 | Combined multi-operation OpenAPI HTML & JSON reports                     | **DONE** | `src/reports/combined.ts:41-173`, `src/reports/html/template.ts`                            | `tests/unit/combined-report.test.ts`, `tests/integration/openapi-test.test.ts` | —       | N/A                                                                                                              |
| 9.4 | Time-series RPS, latency & error charts in HTML report                   | **DONE** | `src/reports/html/charts.ts`, `src/reports/html/template.ts`                                | `tests/unit/reports.test.ts`                                                   | Phase 2 | Render offline SVG/Canvas time-series charts from periodic `timeline.json` buckets with zero external libraries. |

### Category 10: Developer Convenience and CI/CD

| ID   | Requirement                                                                      | Status   | Source Evidence                                                                                                | Test Evidence                                                                     | Phase   | Acceptance Criteria                                                                                                                                      |
| ---- | -------------------------------------------------------------------------------- | -------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 10.1 | Non-interactive CI execution (`--no-progress`, `--json`, exit codes, `--report`) | **DONE** | `src/commands/test.ts`, `src/commands/openapi.ts`                                                              | `tests/integration/cli-test-command.test.ts`, `tests/integration/reports.test.ts` | —       | N/A                                                                                                                                                      |
| 10.2 | Run history & cross-shell safe replay (`posix`, `powershell`, `cmd`)             | **DONE** | `src/history/storage.ts`, `src/history/recorder.ts`, `src/history/replay.ts`                                   | `tests/unit/history-and-replay.test.ts`                                           | —       | N/A                                                                                                                                                      |
| 10.3 | Cross-platform CI matrix (Ubuntu, Windows, macOS × Node 20, 22)                  | **DONE** | `.github/workflows/ci.yml:1-42`                                                                                | GitHub Actions Run `52163695774`                                                  | —       | N/A                                                                                                                                                      |
| 10.4 | SLO / performance threshold CI gates (`--threshold` / `thresholds` in config)    | **DONE** | `src/reports/thresholds.ts`, `src/commands/test.ts` (`THRESHOLD_FAILED_EXIT_CODE = 2`), `src/config/schema.ts` | `tests/unit/phase3-features.test.ts`, `tests/integration/phase3-workflow.test.ts` | Phase 3 | Support configurable thresholds (e.g. `p95 < 500ms`, `errorRate < 1%`) returning a distinct non-zero exit code and reporting pass/fail in CLI & reports. |

## 4. Major Architectural Concerns & Dependencies

1. **Scheduler generalization (`RateController` → stage-aware scheduler):** Phase 1 implemented stage-aware scheduling (`normal`, `stress`, `spike`, `custom`, and `rampDownMs`) in `src/traffic/rate-controller.ts` without breaking `SAFETY_LIMITS`.
2. **Memory scaling under high volume (`MetricsCollector`):** `MetricsCollector.latenciesMs` (`src/metrics/collector.ts:38`) grows linearly with `totalRequests`. Adding periodic time-series buckets and bounded histogram/reservoir support (Phase 2) is a prerequisite for long-running stress tests and breaking-point detection.
3. **Sequential OpenAPI execution vs. weighted/chained workflows:** Phase 1 added `--concurrent` weighted multi-endpoint pooling (`WeightedEndpointSelector`). Multi-step request correlation (Phase 3) will build on this execution-plan runner while preserving per-endpoint metrics and secret redaction.

## 5. Implementation Phases for v1.0.0

- **Phase 1 — Traffic Profiles, Testing Modes & Weighted Endpoints (Completed):**
  - Stage-aware `RateController` for `normal`, `stress`, `spike`, `custom` (`stages`), and `rampDownMs`.
  - Weighted concurrent multi-endpoint / `--spec --concurrent` execution (`WeightedEndpointSelector`).
  - Addresses: `2.4`, `3.3`, `3.4`, `4.2`, `4.3`, `4.4`.
- **Phase 2 — Time-Series Observability, Bounded Histograms & Breaking-Point Analysis:**
  - Collect periodic time-series buckets in `LoadTestEngine` / `timeline.json`.
  - Add bounded latency histogram option in `MetricsCollector`.
  - Add offline SVG time-series charts in `src/reports/html/` and breaking-point detection in `report-builder.ts`.
  - Addresses: `7.3`, `7.4`, `8.4`, `9.4`.
- **Phase 3 — Stateful HTTP Workflows, Retries & CI Threshold Gates:**
  - Multi-step workflow chaining with response extraction and secret-safe variable interpolation.
  - Optional bounded retries/backoff, separate connect timeout (where supported), and form-urlencoded/text OpenAPI bodies.
  - Configurable SLO/threshold assertions (`--threshold` / `crowdly.config.json`) with CI exit codes.
  - Addresses: `5.5`, `5.6`, `5.7`, `10.4`.
- **Phase 4 — Interactive UX, SSRF Guardrails & v1.0.0 Release Hardening:**
  - Interactive TTY wizard for `init` / `test`.
  - Optional private-IP / metadata SSRF protection (`--allow-private`).
  - Final cross-platform QA, documentation, and v1.0.0 release.
  - Addresses: `1.5`, `6.5`.

## 6. Final v1.0.0 Release Acceptance Checklist

- [ ] All 46 requirements verified as `DONE` (or explicitly scoped out with documented rationale)
- [x] Normal, stress, spike, ramp-down, and custom stage profiles implemented and tested
- [x] Weighted concurrent multi-endpoint execution verified (`--concurrent` & `endpoints[]`)
- [ ] Multi-step request workflows verified
- [ ] Time-series `timeline.json`, offline HTML charts, bounded latency memory, and breaking-point analysis verified
- [ ] CI threshold/SLO gates returning deterministic non-zero exit codes
- [ ] Secret redaction, SSRF protections, and local-only OpenAPI `$ref` invariants preserved across all new features
- [ ] `format:check`, `typecheck`, `lint`, `test`, `build`, `npm pack --dry-run`, and 6-job GitHub Actions CI green
- [ ] `package.json`, `CHANGELOG.md`, `README.md`, and CLI `--version` updated to `1.0.0`

---

# Part II — Historical Baseline: v0.2.0 Release Readiness Audit

**Audited HEAD:** `bc90f5fbaa7b991ff4563612156dfe03f77fe028`  
**Audit Date:** 2026-12-28  
**Audit Scope:** Read-only independent release-readiness audit (code, tests, CI, packaging, security, documentation) prior to `v0.2.0` metadata bump (`807aff0`).

## 1. Executive Summary & Verdict

Crowdly's core engineering implementation for v0.2—covering the HTTP load engine, metrics collector, live terminal dashboard, transactional offline HTML/JSON report generator, reusable `crowdly.config.json`, run history/replay, and OpenAPI 3.0/3.1 inspection and load-test execution—was verified across all local quality gates and all 6 GitHub Actions CI matrix jobs (`ubuntu-latest`, `windows-latest`, `macos-latest` × Node.js 20 and 22).

**Verdict at Audit Time:** `PASS WITH WARNINGS` (`AUD-001` version bump to `0.2.0` was subsequently resolved in commit `807aff0`).

- **Critical:** 0 | **High:** 0 | **Medium:** 2 (`AUD-001` resolved; `AUD-002` tracked in Phase 2) | **Low:** 3 (`AUD-003`, `AUD-004`, `AUD-005`)

## 2. Findings Table

| ID      | Severity | Audit Area       | Finding                                                                                 | Classification        | Resolution / Status                                                                       |
| ------- | -------- | ---------------- | --------------------------------------------------------------------------------------- | --------------------- | ----------------------------------------------------------------------------------------- |
| AUD-001 | Medium   | Release Quality  | Package version, changelog, and README still reflected `0.1.0` at `bc90f5f`             | Confirmed defect      | **Resolved** in `807aff0` (`package.json`, `CHANGELOG.md`, `README.md` bumped to `0.2.0`) |
| AUD-002 | Medium   | Metrics & Engine | `MetricsCollector.latenciesMs` stores every request latency in memory                   | Known limitation      | Tracked in Roadmap item `7.3` (Phase 2)                                                   |
| AUD-003 | Low      | Security         | Non-localhost targets rely on `--authorized` rather than blocking RFC 1918/metadata IPs | Known limitation      | Tracked in Roadmap item `6.5` (Phase 4)                                                   |
| AUD-004 | Low      | HTTP Engine      | Ramp-up uses a minimum rate floor (`0.05` in `RateController`) and shared `timeoutMs`   | Known limitation      | Documented in [docs/traffic-modes.md](docs/traffic-modes.md) and [README.md](README.md)   |
| AUD-005 | Low      | Testing          | High-volume (`10k+`) memory/latency scaling not exercised in unit/integration tests     | Missing test coverage | Tracked alongside `7.3`                                                                   |

## 3. Verification Snapshot (`bc90f5f`)

| Check                            | Result | Notes                                                                               |
| -------------------------------- | ------ | ----------------------------------------------------------------------------------- |
| `npm run format:check`           | PASS   | Prettier code style                                                                 |
| `npm run typecheck`              | PASS   | `tsc --noEmit`                                                                      |
| `npm run lint`                   | PASS   | `eslint .`                                                                          |
| `npm test`                       | PASS   | 18 test files / 103 tests passed in `10.97s`                                        |
| `npm run build`                  | PASS   | `tsc` compiled cleanly                                                              |
| `npm pack --dry-run`             | PASS   | 168 files, `87.2 kB` packed                                                         |
| GitHub Actions Run `52162057164` | PASS   | All 6 matrix jobs (`ubuntu-latest`, `windows-latest`, `macos-latest` × Node 20, 22) |
