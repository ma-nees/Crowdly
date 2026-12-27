# Architecture

Crowdly is an ESM-first TypeScript CLI targeting Node.js `>=20.0.0` with three runtime dependencies (`commander`, `yaml`, `zod`).

![Crowdly Architecture](../assets/architecture.svg)

## Module Responsibilities

| Module               | Path                             | Responsibility                                                                                                                |
| -------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **CLI & Commands**   | `src/cli/`, `src/commands/`      | Commander program setup, flag parsing, config/OpenAPI wiring, SIGINT handling                                                 |
| **Configuration**    | `src/config/`                    | `DEFAULT_CONFIG`, `SAFETY_LIMITS`, `LoadTestConfigSchema`, `CrowdlyConfigFileSchema`, relative path resolution                |
| **Safety**           | `src/safety/validation.ts`       | HTTP/HTTPS check, localhost vs `--authorized` gate, header redaction                                                          |
| **Traffic Pacing**   | `src/traffic/rate-controller.ts` | Target RPS pacing and linear VU/rate ramp-up (starts at 10% floor at `t=0`)                                                   |
| **HTTP Engine**      | `src/engine/`                    | Bounded worker pool (`min(activeUsers, concurrency)`), `fetch` execution with `redirect: 'manual'` and `AbortSignal` timeouts |
| **Metrics**          | `src/metrics/`                   | Request counters, status/error categorization, nearest-rank percentiles (`min`, `max`, `avg`, `p50`, `p90`, `p95`, `p99`)     |
| **Dashboard**        | `src/dashboard/`                 | ANSI-aware terminal rendering, resize handling, `NO_COLOR`/`TERM=dumb` detection                                              |
| **OpenAPI**          | `src/openapi/`                   | Local JSON/YAML loading, structural validation, secure `$ref` resolution, inspection, and test-plan construction              |
| **Reports**          | `src/reports/`                   | Combined OpenAPI aggregation, evidence-backed insights, secret redaction, transactional HTML/JSON output                      |
| **History & Replay** | `src/history/`                   | Atomic `~/.crowdly/history.json` storage (max 50 entries) and cross-shell replay formatting (`posix`, `powershell`, `cmd`)    |

## Programmatic Exports

`src/index.ts` exports `createProgram`, `LoadTestEngine`, `LoadTestConfigSchema`, `MetricsCollector`, `computeLatencyStats`, `generateReport`, `combineOpenApiResults`, `inspectOpenApiSpec`, `buildOpenApiTestPlan`, `LocalRefResolver`, and related TypeScript types.
