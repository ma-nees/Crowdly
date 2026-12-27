# Contributing to Crowdly

Thank you for your interest in contributing to Crowdly.

## Development Setup

Requirements:

- **Node.js 20+**
- **npm**

```bash
git clone https://github.com/ma-nees/Crowdly.git
cd Crowdly
npm install
npm run build
```

## Quality Gates

All pull requests must pass the full local verification suite and the 6-job GitHub Actions CI matrix (`ubuntu-latest`, `windows-latest`, `macos-latest` × Node `20` and `22`):

```bash
npm run format:check
npm run typecheck
npm run lint
npm test
npm run build
```

To auto-format code with Prettier:

```bash
npm run format
```

## Engineering Guidelines

- **Accuracy over marketing:** Never document or advertise unimplemented capabilities.
- **Safety first:** Never weaken HTTP/HTTPS-only checks, `--authorized` gates, `SAFETY_LIMITS`, local-only `$ref` containment, or secret redaction.
- **Cross-platform compatibility:** Ensure paths, CLI quoting, and tests work on Windows (including PowerShell 5.1 and CMD), macOS, and Linux.
- **Minimal dependencies:** Avoid adding runtime dependencies unless strictly necessary.
- **Tests:** Add unit or integration tests under `tests/unit/` or `tests/integration/` for every bug fix or feature.

## Submitting Changes

1. Fork the repository and create a focused branch from `main`.
2. Make your changes with clear, modular TypeScript.
3. Run all quality checks listed above.
4. Open a pull request describing the problem, solution, and verification results.
