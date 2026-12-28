# Configuration (`crowdly.config.json`)

![Crowdly CLI Command Deck](../assets/cli-command-deck.svg)

Crowdly supports reusable, Zod-validated configuration files (`version: 1`) generated with `crowdly init` and validated with `crowdly config validate`.

---

## Default Configuration

```json
{
  "version": 1,
  "name": "API Load Test",
  "target": {
    "url": "http://localhost:3000/api/health",
    "method": "GET",
    "headers": {},
    "body": null,
    "authorized": false
  },
  "load": {
    "mode": "normal",
    "users": 10,
    "rps": 10,
    "concurrency": 10,
    "duration": "30s",
    "rampUp": "5s",
    "rampDown": "0s"
  },
  "limits": {
    "maxRequests": 10000,
    "timeout": "10s"
  },
  "report": {
    "enabled": false
  }
}
```

---

## Schema Reference

`CrowdlyConfigFileSchema` (`src/config/file-schema.ts`) uses `.strict()` at every level, rejecting unknown keys or unsupported `version` numbers.

### Top-Level Fields

| Field       | Type     | Required | Description                                               |
| ----------- | -------- | -------- | --------------------------------------------------------- |
| `version`   | `1`      | Yes      | Schema version; must be `1`                               |
| `name`      | `string` | No       | Human-readable test name (default: `"Crowdly Load Test"`) |
| `target`    | `object` | Yes      | Primary HTTP target configuration                         |
| `endpoints` | `array`  | No       | Optional weighted multi-endpoint pool (`min(1)`)          |
| `load`      | `object` | No       | Traffic mode, rate, concurrency, duration, and stages     |
| `limits`    | `object` | No       | `maxRequests` and per-request `timeout`                   |
| `report`    | `object` | No       | `enabled` boolean and optional `output` directory         |

### `target` & `endpoints[]`

- `target.url`: Valid `http:` or `https:` URL.
- `target.method`: `GET`, `POST`, `PUT`, `PATCH`, or `DELETE` (default: `GET`).
- `target.headers`: Key-value map of HTTP headers.
- `target.body`: Optional JSON value or `null`.
- `target.authorized`: Boolean confirming authorization for non-localhost targets (default: `false`).
- `endpoints[]`: Each entry accepts `url`, `method`, `headers`, `body`, and `weight` (integer `1`–`1,000`, default `1`). When present, `WeightedEndpointSelector` distributes traffic across the pool.

### `load` & `stages[]`

- `load.mode`: `"normal"` (default), `"stress"`, `"spike"`, or `"custom"`.
- `load.duration`, `load.rampUp`, `load.rampDown`: Duration strings (`500ms`, `30s`, `5m`, `1h`).
- **Constraint:** `parseDurationMs(load.rampUp) + parseDurationMs(load.rampDown) <= parseDurationMs(load.duration)`.
- `load.stages`: Array of `{ duration, targetRps, targetUsers? }`. Required when `load.mode === "custom"`. Total stage duration cannot exceed `1h` (`3,600,000ms`).

---

## Safety Limits (`SAFETY_LIMITS`)

All CLI flags and `crowdly.config.json` values are bounded by `SAFETY_LIMITS` (`src/config/defaults.ts`):

| Parameter             | Minimum | Maximum              |
| --------------------- | ------- | -------------------- |
| `users`               | `1`     | `5,000`              |
| `rps` (`--rate`)      | `> 0`   | `5,000`              |
| `concurrency`         | `1`     | `1,000`              |
| `duration`            | `100ms` | `3,600,000ms` (`1h`) |
| `rampUp` / `rampDown` | `0ms`   | `load.duration`      |
| `maxRequests`         | `1`     | `1,000,000`          |
| `timeout`             | `100ms` | `120,000ms` (`2m`)   |

---

## Precedence & Path Resolution

- **CLI overrides:** Any flag explicitly passed on the command line to `crowdly test --config` overrides the corresponding field in `crowdly.config.json`.
- **Relative report paths:** `report.output` is resolved relative to the directory containing the configuration file (`src/config/loader.ts`), not the current working directory.
- **Secret hygiene:** Never commit real API keys or tokens into `crowdly.config.json`. Use `crowdly config show` to inspect a config file with sensitive headers, URL credentials, and bodies redacted.
