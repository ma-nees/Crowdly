# Architecture

Crowdly is an ESM-first TypeScript CLI targeting Node.js `>= 20.0.0` with three runtime dependencies: `commander`, `yaml`, and `zod`.

![Crowdly Modular Architecture](../assets/architecture.svg)

---

## Execution Lifecycle

```mermaid
flowchart LR
  Input["CLI / Config / OpenAPI Spec"] --> Validate["Zod Schemas & validateTargetSafety()"]
  Validate --> Plan["RateController & WeightedEndpointSelector"]
  Plan --> Engine["LoadTestEngine (min(activeUsers, concurrency))"]
  Engine --> Exec["executeHttpRequest() (fetch + AbortSignal)"]
  Exec --> Metrics["MetricsCollector (nearest-rank percentiles)"]
  Engine --> Dash["LiveDashboard (ANSI-safe TTY)"]
  Metrics --> Report["generateReport() (HTML + JSON)"]
  Metrics --> History["recordTestRun() (~/.crowdly/history.json)"]
```

1. **Input & Validation:** `src/commands/` parses CLI flags, loads `crowdly.config.json` (`src/config/loader.ts`), or compiles an OpenAPI plan (`src/openapi/planner.ts`). `LoadTestConfigSchema` enforces `SAFETY_LIMITS`, and `validateTargetSafety()` enforces HTTP/HTTPS and `--authorized`.
2. **Traffic Scheduling:** `RateController` (`src/traffic/rate-controller.ts`) compiles `normal`, `stress`, `spike`, or `custom` stages and paces request slots. When multiple endpoints are active, `WeightedEndpointSelector` (`src/traffic/weighted-selector.ts`) selects the next endpoint using smooth weighted round-robin.
3. **Bounded Execution:** `LoadTestEngine` (`src/engine/engine.ts`) maintains at most `min(activeUsers, concurrency)` in-flight `fetch` calls via `executeHttpRequest()` (`src/engine/request-executor.ts`) with `redirect: 'manual'` and `AbortSignal` timeouts.
4. **Metrics & Reporting:** `MetricsCollector` (`src/metrics/collector.ts`) records latencies, status codes, and categorized errors; `generateReport()` (`src/reports/report-generator.ts`) writes `index.html`, `report.json`, `failures.json`, and `timeline.json` transactionally.

---

## Module Responsibilities

| Module               | Path                        | Responsibility                                                                                                            |
| -------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **CLI & Commands**   | `src/cli/`, `src/commands/` | Commander program setup, flag parsing, config/OpenAPI wiring, `SIGINT` handling                                           |
| **Configuration**    | `src/config/`               | `DEFAULT_CONFIG`, `SAFETY_LIMITS`, `LoadTestConfigSchema`, `CrowdlyConfigFileSchema`, relative path resolution            |
| **Safety**           | `src/safety/validation.ts`  | HTTP/HTTPS check, localhost vs. `--authorized` gate, header redaction                                                     |
| **Traffic Pacing**   | `src/traffic/`              | Stage-aware `RateController` (`5%` ramp floor) and `WeightedEndpointSelector`                                             |
| **HTTP Engine**      | `src/engine/`               | Bounded worker pool, `fetch` execution with `redirect: 'manual'` and `AbortSignal` timeouts                               |
| **Metrics**          | `src/metrics/`              | Request counters, status/error categorization, nearest-rank percentiles (`min`, `max`, `avg`, `p50`, `p90`, `p95`, `p99`) |
| **Dashboard**        | `src/dashboard/`            | ANSI-aware terminal rendering, resize handling, `NO_COLOR`/`TERM=dumb` detection                                          |
| **OpenAPI**          | `src/openapi/`              | Local JSON/YAML loading, structural validation, `LocalRefResolver`, inspection, and test-plan construction                |
| **Reports**          | `src/reports/`              | Combined OpenAPI aggregation, insights, secret redaction, transactional HTML/JSON output                                  |
| **History & Replay** | `src/history/`              | Atomic `~/.crowdly/history.json` storage (max `50` entries) and cross-shell replay (`posix`, `powershell`, `cmd`)         |

---

## Programmatic TypeScript Exports

`src/index.ts` exports the public programmatic API for embedding or testing Crowdly in TypeScript/ESM projects:

- **CLI & Engine:** `createProgram`, `LoadTestEngine`, `executeHttpRequest`
- **Config & Safety:** `DEFAULT_CONFIG`, `SAFETY_LIMITS`, `LoadTestConfigSchema`, `CrowdlyConfigFileSchema`, `parseDurationMs`, `validateTargetSafety`, `redactHeaders`
- **Metrics & Reports:** `MetricsCollector`, `computeLatencyStats`, `computePercentile`, `generateReport`, `buildReportData`, `combineOpenApiResults`
- **OpenAPI:** `inspectOpenApiSpec`, `buildOpenApiTestPlan`, `LocalRefResolver`
- **Traffic & History:** `RateController`, `WeightedEndpointSelector`, `recordTestRun`, `buildReplayCommand`
