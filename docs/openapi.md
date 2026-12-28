# OpenAPI Support

![Crowdly OpenAPI Pipeline](../assets/openapi-pipeline.svg)

Crowdly supports local **OpenAPI 3.0.x** and **3.1.x** specifications in **JSON** and **YAML**, allowing you to validate API contracts and run load tests directly from your spec without manually transcribing URLs.

---

## Inspecting a Specification

```bash
crowdly openapi inspect ./openapi.yaml
crowdly openapi inspect ./openapi.yaml --json
```

`inspectOpenApiSpec()` (`src/openapi/inspector.ts`) validates:

- Supported `openapi` version (`3.0.x` or `3.1.x`), `info.title`, `info.version`, `paths`, `servers`, `tags`, and `security`.
- Strict Path Item and Operation fields (preserving `x-` vendor extensions).
- Required `responses` objects on every operation, valid status keys (`100`–`599`, `1XX`–`5XX`, `default`), and response `description` strings.
- Parameter uniqueness by `(in, name)` and `required: true` on path parameters.

---

## Running Load Tests from OpenAPI

```bash
# Sequential execution (default): runs each matched operation one after another
crowdly test --spec ./openapi.yaml --tag users --param limit=10 --users 20 --duration 30s

# Concurrent weighted pool: distributes traffic across all matched operations simultaneously
crowdly test --spec ./openapi.yaml --tag users --param limit=10 --concurrent --users 20 --duration 30s
```

### Endpoint Filtering

- `--tag <tag...>`: Include operations matching any given tag.
- `--include <selector...>`: Match by path (`/users`), `operationId` (`listUsers`), or `METHOD:path` (`GET:/users`).
- `--exclude <selector...>`: Exclude matching operations.
- Operations using unsupported HTTP methods (such as `HEAD` or `OPTIONS`) or non-JSON required request bodies are skipped with explicit reasons in the execution plan and report.

### Execution Modes: Sequential vs. `--concurrent`

- **Sequential (default):** Each selected operation executes in its own `LoadTestEngine` run. Multi-operation results are merged via `combineOpenApiResults()` (`src/reports/combined.ts`), which merges raw `latenciesMs` rather than averaging endpoint percentiles.
- **Concurrent (`--concurrent`):** Selected operations are placed into a single `WeightedEndpointSelector` pool (equal weight `1` per operation) inside one `LoadTestEngine` run.

---

## Server Precedence & Variables

Target base URLs are resolved in strict priority order:

1. CLI `--server <url>` (or positional `[url]` argument)
2. Operation-level `servers`
3. Path-level `servers`
4. Root-level `servers`

Server URL template variables (`{var}`) are substituted using their OpenAPI `default` values. Unresolved template variables or non-`http:` / `https:` protocols are rejected before any request is sent.

---

## Authentication & Security Semantics

Crowdly enforces OpenAPI `security` requirements strictly so missing credentials never fail open:

- **Inheritance & overrides:** Operation `security` overrides root `security`; `security: []` disables inherited authentication; `{}` allows unauthenticated access as an OR alternative.
- **OR / AND evaluation:** Requirement objects in `security: [...]` are evaluated with OR semantics (first satisfied object wins); multiple schemes within a single object use AND semantics.
- **Missing or undefined schemes:** If `components.securitySchemes` is missing, empty, or lacks a referenced scheme, the operation is skipped with an actionable error—never executed unauthenticated.

| OpenAPI Scheme             | Supported Flows / Locations | Credential Inputs                                                                 |
| -------------------------- | --------------------------- | --------------------------------------------------------------------------------- |
| `http` (`bearer`)          | `Authorization: Bearer ...` | `CROWDLY_BEARER_TOKEN` or `--header "Authorization: Bearer <token>"`              |
| `http` (`basic`)           | `Authorization: Basic ...`  | `CROWDLY_BASIC_AUTH` (`user:pass`) or `--header "Authorization: Basic <encoded>"` |
| `apiKey`                   | `header`, `query`, `cookie` | `CROWDLY_API_KEY`, `--param <name>=<value>`, or `--header "<name>: <value>"`      |
| `oauth2` / `openIdConnect` | Not supported               | Rejected with an actionable diagnostic message                                    |

> [!NOTE]
> Crowdly never invents missing required parameters or request bodies. If a required parameter or JSON body is not provided, the operation is skipped with an explicit reason.

---

## Local `$ref` Isolation

`LocalRefResolver` (`src/openapi/ref-resolver.ts`) blocks all remote `$ref` URIs (`http:`, `https:`, `file:`, `data:`, protocol-relative `//...`), enforces lexical and `realpath()` symlink containment within the specification directory, and uses `Object.hasOwn()` for JSON Pointer resolution. See [Safety & Redaction](safety.md).
