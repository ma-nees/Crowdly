# Support

Need help using Crowdly or diagnosing a load test issue?

## Before Opening an Issue

1. Check the documentation in [`docs/index.md`](docs/index.md) and the [CLI Reference](docs/cli-reference.md).
2. Verify your Node.js version is `>= 20.0.0` (`node --version`).
3. Validate your configuration file if using `--config`:

```bash
crowdly config validate crowdly.config.json
```

4. Inspect your OpenAPI file if using `--spec`:

```bash
crowdly openapi inspect ./openapi.yaml
```

## Reporting Bugs

Open an issue at `https://github.com/ma-nees/Crowdly/issues` and include:

- Crowdly version (`crowdly --version`)
- Operating system and shell (e.g., Windows PowerShell 5.1, bash, zsh)
- Node.js version (`node --version`)
- Sanitized command or `crowdly.config.json` (never include real API keys, tokens, or passwords)
- Actual error output and expected behavior
