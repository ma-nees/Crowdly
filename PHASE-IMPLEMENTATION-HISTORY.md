# Crowdly — Phase Implementation History

This document records the verifiable implementation sequence of Crowdly from `v0.1.0` through `v1.0.0` on `main`.

## Summary of Phases

| Phase                  | Focus                                                                                                                                 | Key Commit(s)                                                    | Status    |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | --------- |
| v0.1 Foundation & Core | Engine, rate controller, live dashboard, HTML/JSON reports, config, history/replay                                                    | `719a080`, `6b0538b`, `34435dc`, `32de935`, `ecc7608`            | Completed |
| v0.2 API Intelligence  | OpenAPI 3.0/3.1 inspection, strict validation, `$ref` hardening, secret redaction, metadata                                           | `0194ac1`, `8f2b5cd`, `072ae5e`, `0562e14`, `bc90f5f`, `807aff0` | Completed |
| Phase 1 (v1.0)         | Traffic profiles (`normal`, `stress`, `spike`, `custom`), `rampDownMs`, `WeightedEndpointSelector`                                    | `8a80abf` / `d97b1a6` (committed alongside docs)                 | Completed |
| Phase 2 (v1.0)         | Continuous `timeline.json` buckets, `BoundedLatencySampler`, offline SVG charts, `analyzeBreakingPoint()`, dashboard sparkline/errors | `f47abce`                                                        | Completed |
| Phase 3 (v1.0)         | Stateful per-VU workflows, delay/think-time, payload files, retry/backoff, `--bearer`/`--api-key`, CI threshold gates (exit code `2`) | `08fa1c4`                                                        | Completed |
| Phase 4 (v1.0)         | Interactive TTY wizard, named profiles, clipboard & command generation, config export, production/SSRF gates, print CSS, ZIP bundles  | `08fa1c4`                                                        | Completed |
| Phase 5 (v1.0)         | Independent `connectTimeoutMs`, DNS-pinned `node:http`/`node:https` transport, non-JSON OpenAPI bodies                                | `cdf7d6f`                                                        | Completed |
| Phase 6 (v1.0)         | Final integration, 6-job CI matrix verification, v1.0.0 metadata & docs reconciliation                                                | `301176f`, `af233fd`, `7ec7759`, `10fd317`                       | Completed |

## Verification Notes

- All 6 GitHub Actions CI matrix jobs (`ubuntu-latest`, `windows-latest`, `macos-latest` × Node `20` and `22`) passed on `cdf7d6f` (run [`52286527120`](https://github.com/ma-nees/Crowdly/actions/runs/52286527120)).
- All local quality gates (`format:check`, `typecheck`, `lint`, `test` — 23 files / 135 tests, `build`, `npm pack --dry-run`, `git diff --check`) passed on `301176f`.
