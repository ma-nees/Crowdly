# Security Policy

![Crowdly Safety and Redaction Pipeline](assets/safety-pipeline.svg)

## Supported Versions

| Version | Status      | Notes                                    |
| ------- | ----------- | ---------------------------------------- |
| `1.0.x` | Supported   | Active bug and security fixes            |
| `< 1.0` | End-of-life | Upgrade to `1.0.x` for security coverage |

---

## Reporting a Vulnerability

If you discover a security vulnerability in Crowdly—such as secret leakage in reports, history, or terminal logs; OpenAPI `$ref` path traversal; HTML report XSS; or safety-control bypasses—**do not** open a public GitHub issue with exploit details.

Instead, report it privately via [GitHub Security Advisories](https://github.com/ma-nees/Crowdly/security/advisories/new) or direct maintainer contact.

Please include:

- A clear description of the vulnerability and the affected file(s) or module(s).
- Minimal reproduction steps or proof-of-concept input.
- Expected vs. actual behavior and potential security impact.

Maintainers aim to acknowledge private reports promptly and coordinate remediation and disclosure before public release.

---

## Security Architecture Summary

Crowdly enforces several defense-in-depth controls by design (see [docs/safety.md](docs/safety.md) for full details):

- **Target authorization gate:** Only `localhost`, `127.0.0.1`, `::1`, and `[::1]` are permitted without explicit `--authorized` (or `target.authorized: true`). Non-HTTP/HTTPS schemes are rejected.
- **Hard safety caps:** `SAFETY_LIMITS` in `src/config/defaults.ts` bounds users, RPS, concurrency, duration, request count, and timeouts in both CLI and config files.
- **OpenAPI isolation:** Remote specs and remote `$ref` URIs are rejected. Local `$ref` targets are verified lexically and via `realpath()` to prevent symlink traversal, and JSON Pointers use `Object.hasOwn()`.
- **Secret redaction:** Credentials in URLs, headers, error messages, terminal output, reports, and `~/.crowdly/history.json` are redacted automatically and never replayed.
- **XSS-safe offline reports:** HTML reports escape untrusted strings via `escapeHtml()` and embed JSON safely via `safeJsonForHtml()`.
