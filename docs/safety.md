# Safety & Redaction

Crowdly is designed to prevent accidental abuse, credential leakage, and unsafe filesystem operations.

## Target & Traffic Safety

- **HTTP/HTTPS only:** Non-HTTP protocols (`file:`, `ftp:`, etc.) are rejected by `validateTargetSafety()` (`src/safety/validation.ts`).
- **Explicit authorization gate:** Only `localhost`, `127.0.0.1`, `::1`, and `[::1]` are trusted automatically. Any other hostname or IP requires `--authorized` (or `target.authorized: true`).
- **Manual redirects:** `executeHttpRequest()` sets `redirect: 'manual'` (`src/engine/request-executor.ts:70`) and classifies 3xx responses as `http_3xx` rather than following redirects automatically.
- **Hard limits (`SAFETY_LIMITS`):** Both CLI and `crowdly.config.json` reject values exceeding `5,000` users, `5,000` RPS, `1,000` concurrency, `1h` duration, `1,000,000` max requests, or `100ms`–`120s` timeouts.

## OpenAPI `$ref` Security

`LocalRefResolver` (`src/openapi/ref-resolver.ts`):

- Rejects all remote URI schemes (`http:`, `https:`, `file:`, `data:`, etc.) and protocol-relative refs (`//host/...`).
- Enforces both lexical path containment and `realpath()` containment so symlinks cannot escape the specification directory.
- Uses `Object.hasOwn()` for JSON Pointer traversal to prevent prototype-chain (`constructor`, `toString`, `__proto__`) resolution.
- Detects and rejects circular `$ref` chains safely.

## Secret Redaction

Secrets are redacted before rendering or persisting terminal output, `LiveDashboard`, `report.json`, `failures.json`, `timeline.json`, `index.html`, and `~/.crowdly/history.json`:

- **Headers:** `Authorization`, `Cookie`, and any header containing `token`, `secret`, `key`, `password`, `credential`, or `session` (`redactHeaders()`).
- **URLs & errors:** Userinfo (`user:pass@`), Bearer/Basic tokens, standard sensitive query parameters (`token`, `api_key`, `client_secret`, `password`, `signature`, etc.), and dynamic OpenAPI query `apiKey` parameter names (including URL-encoded and regex-metacharacter names such as `$access`, `client.secret`, `internal+key`, `partner[key]`, `token(name)`).
- **History & replay:** `history.json` never stores headers, request bodies, or `--authorized` flags, and `crowdly replay` validates shell-safe quoting for `posix`, `powershell`, and `cmd`.
