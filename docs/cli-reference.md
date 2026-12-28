# CLI Reference (Crowdly v1.0.0)

Crowdly exposes ten top-level commands under `crowdly`:

```text
crowdly [options] [command]
  init [options]           Create a default crowdly.config.json configuration file
  test [options] [url]     Run an HTTP load test against a target URL, config, profile, or OpenAPI spec
  config                   Validate, inspect, export, and generate commands from configuration files
  history [options]        Show recent Crowdly load test runs
  replay [options] [id]    Reconstruct and optionally re-run a previous load test from history
  openapi                  Import and inspect local OpenAPI 3.0.x / 3.1.x specifications
  profile                  Manage named Crowdly test configuration profiles
  docs [options] [topic]   Browse bundled offline documentation topics
  analyze [options] <file> Analyze a generated report.json (optional AI provider, offline fallback)
  distribute               Run distributed HTTP load tests using a coordinator and workers
```

Global flags: `-v, --version` (outputs `1.0.0`), `-h, --help`.

---

## Exit Codes

| Code | Meaning                                                                                                                   |
| ---- | ------------------------------------------------------------------------------------------------------------------------- |
| `0`  | Success (all configured CI/SLO thresholds passed, or no thresholds configured).                                           |
| `1`  | Execution error (invalid configuration/flags, safety/SSRF rejection, missing OpenAPI parameter, or report-write failure). |
| `2`  | Performance threshold failure (`THRESHOLD_FAILED_EXIT_CODE`: test completed, but one or more CI/SLO gates failed).        |

---

## `crowdly init`

Creates a default `crowdly.config.json` without overwriting existing files unless `--force` is passed.

```bash
crowdly init
crowdly init --interactive
crowdly init --output ./configs/api.config.json --force
```

| Option                | Default               | Description                                     |
| --------------------- | --------------------- | ----------------------------------------------- |
| `-f, --force`         | `false`               | Overwrite an existing configuration file        |
| `-o, --output <path>` | `crowdly.config.json` | Destination file path                           |
| `-i, --interactive`   | `false`               | Launch the interactive TTY configuration wizard |

---

## `crowdly test [url]`

Executes an HTTP load test against a target URL, `--config` file, `--profile`, or local OpenAPI `--spec` file. When invoked with no target arguments on an interactive TTY (outside CI), Crowdly launches the guided wizard.

### Target & Mode Options

| Option                    | Default | Description                                                           |
| ------------------------- | ------- | --------------------------------------------------------------------- |
| `--config <path>`         | —       | Path to `crowdly.config.json`                                         |
| `--profile <name>`        | —       | Load a saved configuration profile by name                            |
| `-i, --interactive`       | `false` | Launch the interactive guided test wizard                             |
| `--spec <path>`           | —       | Path to local OpenAPI 3.0.x / 3.1.x JSON or YAML specification        |
| `--server <url>`          | —       | Override server base URL for OpenAPI load tests                       |
| `--tag <tag...>`          | —       | Filter OpenAPI operations by tag (repeatable)                         |
| `--include <selector...>` | —       | Include operations (`path`, `operationId`, or `METHOD:path`)          |
| `--exclude <selector...>` | —       | Exclude operations (`path`, `operationId`, or `METHOD:path`)          |
| `--param <name=value...>` | —       | Parameter value for OpenAPI path, query, header, or cookie params     |
| `--concurrent`            | `false` | Execute selected OpenAPI operations concurrently in one weighted pool |

### Traffic, Delay & Retry Options

| Option                         | Default  | Description                                                      |
| ------------------------------ | -------- | ---------------------------------------------------------------- |
| `-u, --users <number>`         | `10`     | Ramped concurrency ceiling (virtual user slots; max `5,000`)     |
| `-r, --rate <number>`          | `10`     | Target requests per second (RPS; max `5,000`)                    |
| `-c, --concurrency <number>`   | `10`     | Maximum simultaneous in-flight connections (max `1,000`)         |
| `-d, --duration <duration>`    | `10s`    | Test duration (`ms`, `s`, `m`, `h`; max `1h`)                    |
| `--ramp-up <duration>`         | `0s`     | Ramp-up duration (`0 <= rampUp + rampDown <= duration`)          |
| `--ramp-down <duration>`       | `0s`     | Ramp-down duration                                               |
| `--mode <mode>`                | `normal` | Traffic mode: `normal`, `stress`, `spike`, or `custom`           |
| `--delay <duration>`           | `0s`     | Fixed or minimum per-request delay (max `60s`)                   |
| `--delay-max <duration>`       | —        | Maximum bounded random per-request delay                         |
| `-n, --max-requests <number>`  | `10000`  | Maximum total requests (max `1,000,000`)                         |
| `-t, --timeout <duration>`     | `10s`    | Per-request total timeout (`100ms`–`120s`)                       |
| `--connect-timeout <duration>` | —        | Independent connection-establishment timeout (`100ms`–`120s`)    |
| `--retries <number>`           | `0`      | Maximum retries for safe/idempotent requests (max `5`)           |
| `--retry-backoff <duration>`   | `100ms`  | Base exponential retry backoff                                   |
| `--retry-unsafe`               | `false`  | Allow retrying unsafe methods (`POST`, `PUT`, `PATCH`, `DELETE`) |

### HTTP & Authentication Options

| Option                      | Default | Description                                                                     |
| --------------------------- | ------- | ------------------------------------------------------------------------------- |
| `-m, --method <method>`     | `GET`   | HTTP method (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`)                           |
| `-H, --header <header...>`  | —       | Custom HTTP header in `"Name: Value"` format (repeatable)                       |
| `-b, --body <json>`         | —       | JSON request body string                                                        |
| `--payload-file <path>`     | —       | External payload file (`.json`, `.txt`, `.form`, `.urlencoded`; max `5 MB`)     |
| `--bearer <token>`          | —       | Bearer token for `Authorization` header (redacted from logs/history)            |
| `--api-key <keyOrName=val>` | —       | API key header value (`X-API-Key`) or `Name=Value` (redacted from logs/history) |

### Safety & Production Safeguards

| Option                 | Default       | Description                                                                                    |
| ---------------------- | ------------- | ---------------------------------------------------------------------------------------------- |
| `--authorized`         | `false`       | Confirm authorization to test a non-localhost target                                           |
| `--allow-private`      | `false`       | Permit private/internal IP ranges (requires `--authorized`; cloud metadata IPs remain blocked) |
| `--env <environment>`  | `development` | Target environment (`development`, `staging`, `production`)                                    |
| `--confirm-production` | `false`       | Required alongside `--authorized` when `--env production` is set                               |

### CI/SLO Threshold Gates & Output Options

| Option                         | Default | Description                                                                    |
| ------------------------------ | ------- | ------------------------------------------------------------------------------ |
| `--max-error-rate <percent>`   | —       | Fail with exit code `2` if error rate exceeds percent (`0`–`100`)              |
| `--min-rps <rps>`              | —       | Fail with exit code `2` if achieved RPS is below value                         |
| `--max-avg-latency <duration>` | —       | Fail with exit code `2` if average latency exceeds duration                    |
| `--max-p95 <duration>`         | —       | Fail with exit code `2` if P95 latency exceeds duration                        |
| `--max-p99 <duration>`         | —       | Fail with exit code `2` if P99 latency exceeds duration                        |
| `--min-success <count>`        | —       | Fail with exit code `2` if successful requests are below count                 |
| `--threshold-json`             | `false` | Print machine-readable JSON threshold evaluation                               |
| `--no-progress`                | `false` | Disable the live terminal dashboard                                            |
| `--report [dir]`               | —       | Generate offline `index.html`, `report.json`, `failures.json`, `timeline.json` |
| `--report-zip`                 | `false` | Package the report directory into `crowdly-report.zip`                         |

---

## `crowdly config`

```bash
crowdly config validate [path]
crowdly config show [path]
crowdly config export <output> [--config <path> | --profile <name>] [--force]
crowdly config command [path] [--shell posix|powershell|cmd] [--copy]
```

- `export` validates the config and strips secrets by default.
- `command` emits a reproducible, secret-free CLI command using `$CROWDLY_BEARER_TOKEN` / `$CROWDLY_API_KEY` placeholders and optionally copies it to the system clipboard.

---

## `crowdly profile`

Manage named configurations stored in `~/.crowdly/profiles/` (override with `CROWDLY_PROFILES_DIR`). Secrets are redacted automatically when saving.

```bash
crowdly profile save staging-api --config crowdly.config.json [--force]
crowdly profile save local-smoke --url http://localhost:3000/health --method GET
crowdly profile list
crowdly profile show staging-api
crowdly profile delete staging-api
```

---

## `crowdly history` & `crowdly replay`

```bash
crowdly history [--limit 10]
crowdly replay [id] --dry-run [--shell posix|powershell|cmd] [--copy]
crowdly replay [id] --execute [--authorized] [--report <dir>]
```

History is stored in `~/.crowdly/history.json` (override with `CROWDLY_HISTORY_PATH`, capped at 50 entries) and never stores headers, bodies, or `--authorized` flags.

---

## `crowdly openapi inspect`

```bash
crowdly openapi inspect ./openapi.yaml
crowdly openapi inspect ./openapi.yaml --json
```

Validates local OpenAPI 3.0.x / 3.1.x JSON or YAML specifications while rejecting remote `$ref` URIs and symlink escapes.

## `crowdly docs [topic]`

Browse bundled offline Markdown documentation topics without leaving the terminal.

- `-l, --list` — List all available documentation topics.
- `--path` — Print the resolved path to the docs directory or topic file.

## `crowdly analyze <reportFile>`

Analyze a generated `report.json` file. Disabled by default (offline evidence/hypothesis fallback); set `CROWDLY_AI_API_KEY` to enable an OpenAI-compatible provider.

- `--model <model>` — AI model name (defaults to `CROWDLY_AI_MODEL` or `gpt-4o-mini`).
- `--endpoint <url>` — OpenAI-compatible endpoint URL (defaults to `CROWDLY_AI_ENDPOINT`).
- `--json` — Emit structured JSON output.
