# Troubleshooting

![Crowdly Safety and Redaction Pipeline](../assets/safety-pipeline.svg)

This guide covers common errors, exit behavior, OpenAPI diagnostics, and platform-specific tips when running Crowdly.

---

## Target & Safety Errors

### `Target URL requires --authorized`

- **Cause:** The target hostname is not `localhost`, `127.0.0.1`, `::1`, or `[::1]`.
- **Fix:** Confirm you own or have explicit permission to test the target, then pass `--authorized` (or set `"authorized": true` in `crowdly.config.json`).

### `Unsupported protocol`

- **Cause:** Crowdly only accepts `http:` and `https:` URLs.
- **Fix:** Ensure the URL or OpenAPI `servers` entry starts with `http://` or `https://`.

### `SAFETY_LIMITS` validation failure

- **Cause:** A numeric or duration parameter exceeds Crowdly's built-in caps (`5,000` users, `5,000` RPS, `1,000` concurrency, `1h` duration, `1,000,000` requests, `100ms`–`120s` timeout), or `rampUp + rampDown > duration`.
- **Fix:** Adjust the values within `SAFETY_LIMITS` and run `crowdly config validate crowdly.config.json` if using a config file.

---

## OpenAPI (`--spec`) Diagnostics

### `Remote $ref URIs are not supported` or path traversal error

- **Cause:** `LocalRefResolver` blocks `http:`, `https:`, `file:`, `data:`, protocol-relative refs (`//...`), and symlinks or `..` segments that escape the spec's directory.
- **Fix:** Bundle or vendor referenced schemas locally inside the same directory tree as your OpenAPI file.

### Operations skipped due to missing `securitySchemes` or credentials

- **Cause:** Crowdly never fails open on OpenAPI `security` requirements. If `components.securitySchemes` is missing or credentials (`CROWDLY_BEARER_TOKEN`, `CROWDLY_BASIC_AUTH`, `CROWDLY_API_KEY`, `--param`, or `--header`) are not supplied, the operation is skipped.
- **Fix:** Run `crowdly openapi inspect ./openapi.yaml` to view required schemes, then supply the matching environment variable or CLI flag.

### `oauth2` / `openIdConnect` scheme rejected

- **Cause:** Crowdly supports `http` (`bearer`, `basic`) and `apiKey` (`header`, `query`, `cookie`) schemes; OAuth2/OIDC flows are not supported automatically.
- **Fix:** Obtain a bearer token externally and pass it via `CROWDLY_BEARER_TOKEN` or `--header "Authorization: Bearer <token>"` if the spec permits it, or test the endpoint directly via URL/`crowdly.config.json`.

---

## Terminal, CI & Shell Quoting

### Garbled or noisy CI logs

- **Fix:** Pass `--no-progress` in CI pipelines (or set `NO_COLOR=1` / `TERM=dumb`) to disable live ANSI cursor updates and emit clean final summaries.

### Windows PowerShell 5.1 / CMD quoting issues with `replay`

- **Fix:** Pass `--shell powershell` or `--shell cmd` to `crowdly replay` so arguments are quoted safely for your shell.

### Lower-than-expected RPS

- **Cause:** `LoadTestEngine` caps in-flight requests at `min(activeUsers, concurrency)`. If average server response time is `500ms` and `--concurrency` is `10`, maximum throughput is `20 RPS` regardless of `--rate`.
- **Fix:** Increase `--users` and `--concurrency` (within `SAFETY_LIMITS`) to match the concurrency required by your target latency.
