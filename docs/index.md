# Crowdly Documentation

Welcome to the official documentation for **Crowdly v0.2.0** — a developer-focused HTTP load-testing and OpenAPI performance-analysis CLI.

## Guides & References

| Document                          | Description                                                                                      |
| --------------------------------- | ------------------------------------------------------------------------------------------------ |
| [CLI Reference](cli-reference.md) | Complete reference for `init`, `test`, `config`, `history`, `replay`, and `openapi inspect`.     |
| [Configuration](configuration.md) | `crowdly.config.json` schema, Zod validation rules, duration formats, and override precedence.   |
| [OpenAPI Support](openapi.md)     | OpenAPI 3.0.x/3.1.x inspection, endpoint filtering, server precedence, and auth schemes.         |
| [Safety & Redaction](safety.md)   | `--authorized` target checks, `SAFETY_LIMITS`, local `$ref` containment, and secret redaction.   |
| [HTML & JSON Reports](reports.md) | Offline `index.html`, `report.json`, `failures.json`, `timeline.json`, and transactional writes. |
| [Architecture](architecture.md)   | Internal module design, bounded worker pool, metrics math, and data limits.                      |

## Related Project Files

- [README](../README.md) — Overview, quick start, and visual previews
- [CHANGELOG](../CHANGELOG.md) — Version history
- [V1.0 Roadmap](../V1.0-ROADMAP.md) — Planned v1.0.0 capabilities and audit
- [Contributing](../CONTRIBUTING.md) — Development setup and quality gates
- [Security Policy](../SECURITY.md) — Reporting vulnerabilities
