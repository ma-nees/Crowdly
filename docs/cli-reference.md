# CLI Reference

Crowdly exposes six top-level commands under `crowdly`:

```text
crowdly [options] [command]
  init      Create a default crowdly.config.json configuration file
  test      Run an HTTP load test against a target URL, config, or OpenAPI spec
  config    Validate and inspect Crowdly configuration files
  history   Show recent Crowdly load test runs
  replay    Reconstruct and optionally re-run a previous load test from history
  openapi   Import and inspect local OpenAPI 3.0.x / 3.1.x specifications
```

Global flags: `-v, --version`, `-h, --help`.

---

## `crowdly init`

Creates a default `crowdly.config.json` without overwriting existing files unless `--force` is passed.

```bash
crowdly init
crowdly init --output ./configs/api.config.json --force
```

| Option                | Default               | Description                              |
| --------------------- | --------------------- | ---------------------------------------- |
| `-f, --force`         | `false`               | Overwrite an existing configuration file |
| `-o, --output <path>` | `crowdly.config.json` | Destination file path                    |

---

## `crowdly test [url]`

Executes an HTTP load test against a URL, a `--config` file, or a local `--spec` OpenAPI file.

```bash
crowdly test http://localhost:3000/api/health --users 20 --rate 10 --duration 15s
crowdly test --config crowdly.config.json --rate 50 --report ./crowdly-reports/run-1
crowdly test --spec ./openapi.yaml --tag users --param limit=10 --no-progress
```

| Option                        | Default | Description                                                              |
| ----------------------------- | ------- | ------------------------------------------------------------------------ |
| `--config <path>`             | —       | Path to `crowdly.config.json`                                            |
| `--spec <path>`               | —       | Path to local OpenAPI 3.0.x/3.1.x JSON or YAML file                      |
| `--server <url>`              | —       | Override server base URL for OpenAPI load tests                          |
| `--tag <tag...>`              | —       | Filter OpenAPI operations by tag (repeatable)                            |
| `--include <selector...>`     | —       | Include operations (`path`, `operationId`, or `METHOD:path`)             |
| `--exclude <selector...>`     | —       | Exclude operations (`path`, `operationId`, or `METHOD:path`)             |
| `--param <name=value...>`     | —       | Parameter value for OpenAPI path, query, header, or cookie params        |
| `-u, --users <number>`        | `10`    | Ramped concurrency ceiling (virtual user slots; not persistent sessions) |
| `-r, --rate <number>`         | `10`    | Target requests per second (RPS)                                         |
| `-c, --concurrency <number>`  | `10`    | Maximum simultaneous in-flight connections                               |
| `-d, --duration <duration>`   | `10s`   | Test duration (`ms`, `s`, `m`, `h`)                                      |
| `--ramp-up <duration>`        | `0s`    | Ramp-up duration (`ms`, `s`, `m`, `h`)                                   |
| `-n, --max-requests <number>` | `10000` | Maximum total requests                                                   |
| `-t, --timeout <duration>`    | `10s`   | Per-request timeout                                                      |
| `-m, --method <method>`       | `GET`   | HTTP method (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`)                    |
| `-H, --header <header...>`    | —       | Custom HTTP header in `"Name: Value"` format (repeatable)                |
| `-b, --body <json>`           | —       | JSON request body string                                                 |
| `--authorized`                | `false` | Confirm authorization to test a non-localhost target                     |
| `--no-progress`               | `false` | Disable the live terminal dashboard                                      |
| `--report [dir]`              | —       | Generate offline HTML and JSON reports                                   |

---

## `crowdly config`

```bash
crowdly config validate [path]   # Defaults to crowdly.config.json
crowdly config show [path]       # Prints config with sensitive headers/URL credentials/body redacted
```

---

## `crowdly history`

Lists recent runs stored in `~/.crowdly/history.json` (or `CROWDLY_HISTORY_PATH`, capped at 50 entries).

```bash
crowdly history
crowdly history --limit 20
```

---

## `crowdly replay [id]`

Reconstructs a secret-free `crowdly test` command from history. Defaults to the most recent entry.

```bash
crowdly replay --dry-run
crowdly replay abc12345 --dry-run --shell powershell
crowdly replay abc12345 --execute --report ./crowdly-reports/replay-1
```

| Option            | Default | Description                                                |
| ----------------- | ------- | ---------------------------------------------------------- |
| `--dry-run`       | `false` | Print the reconstructed command without executing          |
| `--execute`       | `false` | Explicitly confirm execution                               |
| `--authorized`    | `false` | Freshly confirm authorization for non-localhost targets    |
| `--report <dir>`  | —       | Fresh report output directory                              |
| `--shell <shell>` | `posix` | Target shell quoting format (`posix`, `powershell`, `cmd`) |

---

## `crowdly openapi inspect <path>`

Validates and inspects a local OpenAPI 3.0.x or 3.1.x JSON/YAML specification.

```bash
crowdly openapi inspect ./openapi.yaml
crowdly openapi inspect ./openapi.yaml --json
```
