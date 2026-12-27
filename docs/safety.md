# Safety & Redaction

Crowdly enforces defense-in-depth guardrails to prevent accidental traffic against unauthorized targets, unsafe OpenAPI `$ref` traversal, and credential leakage in logs, reports, or command history.

![Crowdly Safety and Redaction Pipeline](../assets/safety-pipeline.svg)

---

## Target & Traffic Safety

- **HTTP/HTTPS only:** Non-HTTP schemes (`file:`, `ftp:`, `javascript:`, etc.) are rejected by `validateTargetSafety()` (`src/safety/validation.ts`).
- **Localhost vs. `--authorized`:** Only `localhost`, `127.0.0.1`, `::1`, and `[::1]` are permitted automatically. Any other hostname or IP address requires `--authorized` (or `target.authorized: true` in `crowdly.config.json`).
- **Manual redirects:** `executeHttpRequest()` sets `redirect: 'manual'` (`src/engine/request-executor.ts`) and records 3xx responses explicitly as `http_3xx` rather than following redirects to unintended hosts.
- **Hard `SAFETY_LIMITS`:** Both CLI flags and `crowdly.config.json` reject values exceeding `5,000` users, `5,000` RPS, `1,000` concurrency, `1h` duration, `1,000,000` requests, or `100ms`–`120s` timeouts.

> [!WARNING]
> In shared CI runners or automated pipelines, never pass `--authorized` against untrusted user-supplied URLs.

---

## OpenAPI `$ref` Containment

`LocalRefResolver` (`src/openapi/ref-resolver.ts`) isolates specification parsing to the local filesystem:

- **URI-scheme rejection:** Rejects remote schemes (`http:`, `https:`, `file:`, `data:`, etc.) and protocol-relative refs (`//host/...`).
- **Symlink & traversal prevention:** Enforces both lexical path containment and `realpath()` containment so symlinks cannot escape the specification's base directory.
- **Prototype-pollution protection:** Uses `Object.hasOwn()` during JSON Pointer traversal to prevent resolving `constructor`, `toString`, or `__proto__`.
- **Cycle detection:** Tracks active resolution chains and rejects circular `$ref` graphs cleanly.

---

## Secret Redaction

Secrets are redacted across terminal output, `LiveDashboard`, `report.json`, `failures.json`, `timeline.json`, `index.html`, `crowdly config show`, and `~/.crowdly/history.json`:

- **Headers:** `Authorization`, `Cookie`, and any header name containing `token`, `secret`, `key`, `password`, `credential`, or `session` (`redactHeaders()`).
- **URLs & error messages:** `redactUrl()` and `sanitizeErrorMessage()` (`src/reports/serializers.ts`) strip URL userinfo (`user:pass@`), Bearer/Basic tokens, standard sensitive query parameters (`token`, `api_key`, `client_secret`, `password`, `signature`, etc.), and dynamic OpenAPI query `apiKey` parameter names—including URL-encoded and regex-metacharacter names (e.g., `$access`, `client.secret`, `internal+key`, `partner[key]`, `token(name)`).
- **History & replay:** `history.json` never persists headers, request bodies, or `--authorized` flags. `crowdly replay` validates shell-safe quoting for `posix`, `powershell`, and `cmd`.
