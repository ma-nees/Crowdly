# OpenAPI Support

Crowdly supports local **OpenAPI 3.0.x** and **3.1.x** specifications in **JSON** and **YAML**.

## Inspecting a Specification

```bash
crowdly openapi inspect ./openapi.yaml
crowdly openapi inspect ./openapi.yaml --json
```

Inspection validates:

- Supported `openapi` version (`3.0.x` / `3.1.x`), `info.title`, `info.version`, `paths`, `servers`, `tags`, and `security`.
- Strict Path Item and Operation fields (preserving `x-` vendor extensions).
- Required `responses` objects on every operation, valid status keys (`100`–`599`, `1XX`–`5XX`, `default`), and response `description` strings.
- Parameter uniqueness by `(in, name)` and `required: true` on path parameters.

## Running Load Tests from OpenAPI

```bash
crowdly test --spec ./openapi.yaml --tag users --param limit=10 --users 20 --duration 30s
```

### Endpoint Selection

- `--tag <tag...>`: Include operations matching any given tag.
- `--include <selector...>`: Match by path (`/users`), `operationId` (`listUsers`), or `METHOD:path` (`GET:/users`).
- `--exclude <selector...>`: Exclude matching operations.
- Operations with unsupported HTTP methods (e.g., `HEAD`, `OPTIONS`) or non-JSON required request bodies are skipped with explicit reasons in the plan and report.

### Server Precedence & Variables

Resolved in strict order:

1. CLI `--server <url>` (or positional `[url]`)
2. Operation-level `servers`
3. Path-level `servers`
4. Root-level `servers`

Server URL template variables (`{var}`) are substituted using their OpenAPI `default` values; unresolved variables or non-`http:`/`https:` protocols are rejected.

### Authentication & Security Semantics

Crowdly enforces OpenAPI `security` requirements strictly:

- **Inheritance & overrides:** Operation `security` overrides root `security`; `security: []` disables inherited authentication; `{}` allows unauthenticated access as an OR alternative.
- **OR / AND evaluation:** Requirement objects in `security: [...]` are evaluated with OR semantics (first satisfied object wins); multiple schemes within one object use AND semantics.
- **Missing/undefined schemes:** If `components.securitySchemes` is missing, empty, or lacks a referenced scheme, the operation is skipped with an actionable error—never executed unauthenticated.
- **Supported schemes:**
  - `http` (`bearer`): `CROWDLY_BEARER_TOKEN` or `--header "Authorization: Bearer <token>"`
  - `http` (`basic`): `CROWDLY_BASIC_AUTH` (`user:pass`) or `--header "Authorization: Basic <encoded>"`
  - `apiKey` (`header`, `query`, `cookie`): `CROWDLY_API_KEY`, `--param <name>=<value>`, or `--header "<name>: <value>"`
- **Unsupported schemes:** `oauth2` and `openIdConnect` are rejected with actionable messages.

### Sequential Execution Model

Multi-operation `--spec` runs execute selected operations **sequentially** through `LoadTestEngine` and merge observations via `combineOpenApiResults()` (`src/reports/combined.ts`). Crowdly never invents missing required parameters or request bodies.
