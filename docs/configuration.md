# Configuration (`crowdly.config.json`)

Crowdly supports reusable, Zod-validated configuration files (`version: 1`) created with `crowdly init`.

## Default Schema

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
    "users": 10,
    "rps": 10,
    "concurrency": 10,
    "duration": "30s",
    "rampUp": "5s"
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

## Field Rules & Precedence

- **Strict validation:** Unknown keys and unsupported `version` values are rejected by `CrowdlyConfigFileSchema` (`src/config/file-schema.ts`).
- **Duration format:** Strings like `500ms`, `30s`, `5m`, `1h` (parsed by `parseDurationMs()`).
- **Safety limits:** All numeric/duration fields are checked against `SAFETY_LIMITS`:
  - `users`: `1` – `5,000`
  - `rps`: `> 0` – `5,000`
  - `concurrency`: `1` – `1,000`
  - `duration`: `100ms` – `3,600,000ms` (1 hour)
  - `rampUp`: `0ms` – `load.duration`
  - `maxRequests`: `1` – `1,000,000`
  - `timeout`: `100ms` – `120,000ms` (2 minutes)
- **Relative paths:** `report.output` is resolved relative to the configuration file's directory (`src/config/loader.ts`).
- **CLI precedence:** Explicit CLI flags passed to `crowdly test --config` always override values from `crowdly.config.json`.
- **Credential safety:** Never commit real secrets into `crowdly.config.json`. Use `crowdly config show` to inspect files with sensitive headers, URL credentials, and request bodies redacted.
