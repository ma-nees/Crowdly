# Contributing to Crowdly

![Crowdly End-to-End Workflow](assets/workflow.svg)

Thank you for your interest in contributing to Crowdly. This guide covers the local development workflow, engineering standards, quality gates, and pull request expectations.

---

## Development Environment

### Prerequisites

- **Node.js:** `>= 20.0.0` (CI tests on Node.js `20` and `22`)
- **npm:** Included with Node.js
- **Git:** For branching and patch management

### Local Setup

```bash
git clone https://github.com/ma-nees/Crowdly.git
cd Crowdly
npm install
npm run build
```

Run the CLI locally from the compiled output:

```bash
node dist/cli/index.js --help
```

---

## Project Structure

```text
crowdly/
├── assets/                 # Static SVG branding, architecture, and preview visuals
├── docs/                   # User and architecture documentation
├── src/
│   ├── cli/                # Commander program setup and binary entrypoint
│   ├── commands/           # init, test, config, history, replay, openapi
│   ├── config/             # Defaults, SAFETY_LIMITS, Zod schemas, file loader
│   ├── dashboard/          # ANSI-safe terminal dashboard and formatters
│   ├── engine/             # LoadTestEngine and HTTP request executor
│   ├── history/            # Atomic history storage, recorder, and shell replay
│   ├── metrics/            # MetricsCollector and nearest-rank percentiles
│   ├── openapi/            # Spec loader, validator, LocalRefResolver, inspector, planner
│   ├── reports/            # Combined aggregation, insights, serializers, HTML/JSON writers
│   ├── safety/             # Target safety validation and header redaction
│   └── traffic/            # RateController and WeightedEndpointSelector
└── tests/
    ├── unit/               # Unit tests (schemas, safety, OpenAPI, reports, dashboard)
    └── integration/        # End-to-end CLI, engine, dashboard, and report tests
```

---

## Coding Standards

- **TypeScript ESM:** Crowdly uses `"type": "module"` and strict TypeScript (`tsconfig.json`). Use explicit `.js` extensions on relative imports as required by Node ESM resolution.
- **Accuracy over marketing:** Never document, log, or advertise unimplemented features.
- **Safety invariants:** Never weaken HTTP/HTTPS-only checks, `--authorized` gates, `SAFETY_LIMITS`, local-only `$ref` containment (`realpath` + lexical checks), `Object.hasOwn()` pointer traversal, or secret redaction.
- **Cross-platform compatibility:** Ensure file paths, line endings, CLI quoting, and tests work across Linux, macOS, and Windows (PowerShell 5.1 and CMD).
- **Minimal dependencies:** Crowdly intentionally keeps runtime dependencies minimal (`commander`, `yaml`, `zod`). Do not add runtime dependencies without a clear architectural justification.

---

## Quality Gates

All pull requests must pass the full local verification suite and the 6-job GitHub Actions CI matrix (`ubuntu-latest`, `windows-latest`, `macos-latest` × Node.js `20` and `22`):

| Check        | Command                | Purpose                                       |
| ------------ | ---------------------- | --------------------------------------------- |
| Format check | `npm run format:check` | Verify Prettier formatting                    |
| Typecheck    | `npm run typecheck`    | Run `tsc --noEmit` across `src/` and `tests/` |
| Lint         | `npm run lint`         | Run ESLint with TypeScript rules              |
| Tests        | `npm test`             | Execute the Vitest unit and integration suite |
| Build        | `npm run build`        | Compile TypeScript output to `dist/`          |

To auto-format files with Prettier before committing:

```bash
npm run format
```

---

## Testing Expectations

- Add or update unit tests under `tests/unit/` for schema, safety, parsing, math, or formatting changes.
- Add or update integration tests under `tests/integration/` for CLI commands, engine behavior, OpenAPI workflows, or report generation.
- Keep tests deterministic and self-contained using local ephemeral HTTP servers rather than external network calls.

---

## Pull Request Process

1. Fork the repository and create a focused branch from `main`.
2. Keep changes scoped to one feature, fix, or documentation improvement.
3. Update relevant documentation under `docs/` or `README.md` if CLI flags, config fields, or behaviors change.
4. Run all five quality checks locally (`format:check`, `typecheck`, `lint`, `test`, `build`) and confirm they pass.
5. Open a pull request describing the problem, design approach, and verification results.
