# Crowdly Documentation

![Crowdly Documentation Hub](../assets/docs-hub.svg)

Welcome to the official documentation for **Crowdly** — a developer-focused HTTP load testing and OpenAPI performance-analysis CLI for Node.js `>= 20.0.0`.

---

## Guides & References

| Document                                   | Audience              | Purpose                                                                                         |
| ------------------------------------------ | --------------------- | ----------------------------------------------------------------------------------------------- |
| [Getting Started](getting-started.md)      | New users             | Installation, first load test, reading terminal telemetry, and opening HTML reports             |
| [CLI Reference](cli-reference.md)          | All users             | Complete reference for `init`, `test`, `config`, `history`, `replay`, and `openapi inspect`     |
| [Traffic Modes & Pacing](traffic-modes.md) | Performance engineers | `normal`, `stress`, `spike`, `custom` stages, ramp curves, and `WeightedEndpointSelector`       |
| [Configuration](configuration.md)          | Teams & CI            | `crowdly.config.json` schema, `endpoints[]`, `stages[]`, `SAFETY_LIMITS`, and override rules    |
| [OpenAPI Support](openapi.md)              | API engineers         | OpenAPI 3.0.x/3.1.x inspection, filtering, `--concurrent`, server precedence, and auth          |
| [HTML & JSON Reports](reports.md)          | QA & SREs             | Offline `index.html`, `report.json`, `failures.json`, `timeline.json`, and transactional writes |
| [Safety & Redaction](safety.md)            | Security & platform   | `--authorized` gate, `SAFETY_LIMITS`, `LocalRefResolver`, and secret redaction                  |
| [Architecture](architecture.md)            | Contributors          | Module boundaries, execution lifecycle, metrics math, and TypeScript API exports                |
| [Troubleshooting](troubleshooting.md)      | All users             | Common errors, exit codes, OpenAPI diagnostics, Windows quoting, and CI usage                   |

---

## Related Project Files

- [README](../README.md) — Project overview, quick start, and visual previews
- [CHANGELOG](../CHANGELOG.md) — Version history and unreleased changes
- [Roadmap & Audits](../ROADMAP.md) — v1.0.0 capability audit, implementation phases, and v0.2.0 baseline audit
- [Contributing](../CONTRIBUTING.md) — Development setup, coding standards, and quality gates
- [Security Policy](../SECURITY.md) — Supported versions and private vulnerability reporting
- [Support](../SUPPORT.md) — Self-service diagnostics and issue reporting guidelines
