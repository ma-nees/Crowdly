# Security Policy

## Supported Versions

| Version | Supported                                  |
| ------- | ------------------------------------------ |
| `0.2.x` | Yes                                        |
| `0.1.x` | Security fixes only via upgrade to `0.2.x` |

## Reporting a Vulnerability

If you discover a security vulnerability in Crowdly—such as secret leakage in reports/history/logs, OpenAPI `$ref` path traversal, or safety-control bypasses—please **do not** open a public GitHub issue with exploit details.

Instead, report it privately to the repository maintainer via GitHub Security Advisories (`https://github.com/ma-nees/Crowdly/security/advisories/new`) or direct maintainer contact, including:

- A clear description of the vulnerability and affected files.
- Minimal reproduction steps or proof-of-concept input.
- Potential impact (e.g., credential disclosure, filesystem traversal, XSS).

## Security Design Principles in Crowdly

- **Authorization gate:** Non-localhost targets require explicit `--authorized` (or `target.authorized: true`).
- **Hard safety caps:** `SAFETY_LIMITS` in `src/config/defaults.ts` cap users, RPS, concurrency, duration, request count, and timeouts.
- **OpenAPI isolation:** Remote specs and remote `$ref` URIs are rejected; local `$ref` paths are validated both lexically and via `realpath` against symlink escapes.
- **Secret redaction:** Credentials in URLs, headers, error messages, terminal output, reports, and history are automatically redacted and never replayed.
