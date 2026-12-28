# CLI Reference

![Crowdly CLI Command Deck](../assets/cli-command-deck.svg)

Crowdly exposes six top-level commands under `crowdly` (or `node dist/cli/index.js` when running from a local build):

```text
crowdly [options] [command]
  init      Create a default crowdly.config.json configuration file
  test      Run an HTTP load test against a target URL, config, or OpenAPI spec
  config    Validate and inspect Crowdly configuration files
  history   Show recent Crowdly load test runs
  replay    Reconstruct and optionally re-run a previous load test from history
  openapi   Import and inspect local OpenAPI 3.0.x / 3.1.x specifications
```

Global options: `-v, --version`, `-h, --help`.

---

## `crowdly init`

Creates a default `crowdly.config.json` without overwriting an existing file unless `--force` is passed.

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

Executes an HTTP load test against a direct URL, a `--config` file, or a local OpenAPI `--spec` file.

```bash
# Direct URL test
crowdly test http://localhost:3000/api/health --users 20 --rate 10 --duration 15s

# Config-driven test with CLI overrides
crowdly test --config crowdly.config.json --mode stress --rate 50 --report ./crowdly-reports/run-1

# Concurrent OpenAPI test
crowdly test --spec ./openapi.yaml --tag users --param limit=10 --concurrent --no-progress
```

### Target & OpenAPI Options

| Option                    | Default | Description                                                           |
| ------------------------- | ------- | --------------------------------------------------------------------- |
| `--config <path>`         | —       | Path to `crowdly.config.json`                                         |
| `--spec <path>`           | —       | Path to local OpenAPI 3.0.x / 3.1.x JSON or YAML file                 |
| `--server <url>`          | —       | Override server base URL for OpenAPI load tests                       |
| `--tag <tag...>`          | —       | Filter OpenAPI operations by tag (repeatable)                         |
| `--include <selector...>` | —       | Include operations (`path`, `operationId`, or `METHOD:path`)          |
| `--exclude <selector...>` | —       | Exclude operations (`path`, `operationId`, or `METHOD:path`)          |
| `--param <name=value...>` | —       | Parameter value for OpenAPI path, query, header, or cookie parameters |
| `--concurrent`            | `false` | Execute selected OpenAPI operations concurrently in one weighted pool |

### Load & Traffic Options

| Option                        | Default  | Description                                                              |
| ----------------------------- | -------- | ------------------------------------------------------------------------ |
| `-u, --users <number>`        | `10`     | Ramped concurrency ceiling (virtual user slots; not persistent sessions) |
| `-r, --rate <number>`         | `10`     | Target requests per second (RPS)                                         |
| `-c, --concurrency <number>`  | `10`     | Maximum simultaneous in-flight connections                               |
| `-d, --duration <duration>`   | `10s`    | Test duration (`ms`, `s`, `m`, `h`)                                      |
| `--ramp-up <duration>`        | `0s`     | Linear ramp-up duration (`ms`, `s`, `m`, `h`)                            |
| `--ramp-down <duration>`      | `0s`     | Linear ramp-down duration (`ms`, `s`, `m`, `h`)                          |
| `--mode <mode>`               | `normal` | Traffic mode: `normal`, `stress`, `spike`, or `custom`                   |
| `-n, --max-requests <number>` | `10000`  | Maximum total requests                                                   |
| `-t, --timeout <duration>`    | `10s`    | Per-request timeout                                                      |

### HTTP, Safety & Output Options

| Option                     | Default | Description                                               |
| -------------------------- | ------- | --------------------------------------------------------- |
| `-m, --method <method>`    | `GET`   | HTTP method (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`)     |
| `-H, --header <header...>` | —       | Custom HTTP header in `"Name: Value"` format (repeatable) |
| `-b, --body <json>`        | —       | Request body string (parsed as JSON when valid)           |
| `--authorized`             | `false` | Confirm authorization to test a non-localhost target      |
| `--no-progress`            | `false` | Disable the live terminal dashboard                       |
| `--report [dir]`           | —       | Generate offline HTML and JSON reports                    |

---

## `crowdly config`

Validates or inspects `crowdly.config.json` files (defaults to `crowdly.config.json` in the current directory).

```bash
crowdly config validate [path]
crowdly config show [path]
```

`crowdly config show` automatically redacts sensitive headers, URL userinfo/query secrets, and request bodies before printing.

---

## `crowdly history`

Lists recent runs stored in `~/.crowdly/history.json` (or `CROWDLY_HISTORY_PATH`, capped at `50` entries).

```bash
crowdly history
crowdly history --limit 20
```

| Option                 | Default | Description                                  |
| ---------------------- | ------- | -------------------------------------------- |
| `-l, --limit <number>` | `10`    | Maximum number of history entries to display |

---

## `crowdly replay [id]`

Reconstructs a secret-free `crowdly test` command from history. Defaults to the most recent entry when `[id]` is omitted.

```bash
crowdly replay --dry-run
crowdly replay abc12345 --dry-run --shell powershell
crowdly replay abc12345 --execute --authorized --report ./crowdly-reports/replay-1
```

| Option            | Default | Description                                                |
| ----------------- | ------- | ---------------------------------------------------------- |
| `--dry-run`       | `false` | Print the reconstructed command without executing          |
| `--execute`       | `false` | Explicitly confirm execution                               |
| `--authorized`    | `false` | Freshly confirm authorization for non-localhost targets    |
| `--report <dir>`  | —       | Fresh report output directory                              |
| `--shell <shell>` | `posix` | Target shell quoting format (`posix`, `powershell`, `cmd`) |

> [!IMPORTANT]
> History never stores headers, request bodies, or `--authorized` flags. Replaying a non-localhost or authenticated target requires passing `--authorized` and any credentials freshly.

---

## `crowdly openapi inspect <path>`

Validates and inspects a local OpenAPI 3.0.x or 3.1.x JSON or YAML specification.

```bash
crowdly openapi inspect ./openapi.yaml
crowdly openapi inspect ./openapi.yaml --json
```

| Option   | Default | Description                            |
| -------- | ------- | -------------------------------------- |
| `--json` | `false` | Emit structured JSON inspection output |
