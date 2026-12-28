# Support

![Crowdly Project Governance](assets/project-governance.svg)

Need help configuring Crowdly, interpreting load-test results, or diagnosing an error?

---

## Self-Service Diagnostics

Before opening an issue, run through these checks:

1. **Browse the documentation:** Start with [docs/index.md](docs/index.md), [Getting Started](docs/getting-started.md), or [Troubleshooting](docs/troubleshooting.md).
2. **Verify Node.js version:** Crowdly requires Node.js `>= 20.0.0`:

```bash
node --version
```

3. **Validate configuration files:** If using `--config`, verify your `crowdly.config.json` against the Zod schema:

```bash
crowdly config validate crowdly.config.json
```

4. **Inspect OpenAPI specs:** If using `--spec`, confirm the specification passes validation and check resolved servers/security:

```bash
crowdly openapi inspect ./openapi.yaml
```

---

## Opening an Issue

If the issue persists, open an issue at [https://github.com/ma-nees/Crowdly/issues](https://github.com/ma-nees/Crowdly/issues) and include:

- Crowdly version (`crowdly --version`)
- Operating system and shell (e.g., Windows PowerShell 5.1, CMD, bash, zsh)
- Node.js version (`node --version`)
- Sanitized command or `crowdly.config.json` (redact any real API keys, tokens, or passwords; `crowdly config show` redacts secrets automatically)
- Complete error output and expected behavior

> [!CAUTION]
> For security-sensitive issues such as credential leakage or `$ref` path traversal, do **not** open a public issue. Follow [SECURITY.md](SECURITY.md) instead.
