# Getting Started

![Crowdly End-to-End Testing Workflow](../assets/workflow.svg)

This guide walks you through installing Crowdly, running your first HTTP load test against a local server, interpreting the terminal summary, and opening an offline HTML report.

---

## Prerequisites

- **Node.js `>= 20.0.0`** (verified via `node --version`)
- **npm** (bundled with Node.js)
- A local HTTP/HTTPS service to test (or an authorized remote endpoint with `--authorized`)

---

## Installation

Clone the repository, install dependencies, and compile the TypeScript source:

```bash
git clone https://github.com/ma-nees/Crowdly.git
cd Crowdly
npm install
npm run build
```

Verify the compiled CLI:

```bash
node dist/cli/index.js --version
node dist/cli/index.js --help
```

> [!TIP]
> Run `npm link` inside the repository root if you want to invoke `crowdly` directly on your `PATH` instead of `node dist/cli/index.js`.

---

## Step 1: Run Your First Load Test

Start a local API server (for example, on `http://localhost:3000/api/health`) and run a 15-second test with 20 virtual user slots targeting 10 requests per second:

```bash
node dist/cli/index.js test http://localhost:3000/api/health \
  --users 20 \
  --rate 10 \
  --duration 15s \
  --report ./crowdly-reports/first-run
```

### What Happens During Execution

1. **Safety check:** `validateTargetSafety()` confirms the URL uses `http:` or `https:` and is a localhost address (`localhost`, `127.0.0.1`, `::1`, or `[::1]`).
2. **Schema validation:** `LoadTestConfigSchema` validates all parameters against `SAFETY_LIMITS`.
3. **Live dashboard:** In interactive terminals, `LiveDashboard` renders real-time elapsed time, progress, target vs. achieved RPS, active users, in-flight requests, status code buckets, and latency percentiles.
4. **Summary & artifacts:** When the run completes, Crowdly prints the summary to stdout, writes the report directory, and records a secret-free entry in `~/.crowdly/history.json`.

---

## Step 2: Interpret the Summary

```text
--- Crowdly Load Test Summary ---
Target:             GET http://localhost:3000/api/health
Termination:        duration_reached
Duration:           15.01s
Total Requests:     150
Successful:         150
Failed:             0
Actual RPS:         9.99
Latency (ms):       min=1.2 avg=4.8 p50=4.1 p90=8.3 p95=10.4 p99=14.9 max=18.2
Status Codes:       {"200":150}
```

Key fields to inspect:

- **Termination:** `duration_reached`, `max_requests_reached`, or `cancelled` (if interrupted via `Ctrl+C` / `SIGINT`).
- **Actual RPS vs. Target Rate:** If Actual RPS is significantly lower than `--rate`, either your server latency is saturating the `--concurrency` / `--users` pool, or `--max-requests` was reached early.
- **Latency Percentiles:** Nearest-rank percentiles computed from observed response times (`p50` = median, `p95`/`p99` = tail latency).

---

## Step 3: Open the Offline HTML Report

Passing `--report ./crowdly-reports/first-run` creates four files:

```text
crowdly-reports/first-run/
├── index.html      # Self-contained offline report (open in any browser via file://)
├── report.json     # Machine-readable summary, latency stats, and insights
├── failures.json   # Captured failure records (up to 1,000)
└── timeline.json   # Start, stage-transition, and finish lifecycle events
```

Open `crowdly-reports/first-run/index.html` directly in your browser—no web server or internet connection is required.

---

## Next Steps

- **Explore traffic profiles:** Read [Traffic Modes & Pacing](traffic-modes.md) to run `stress`, `spike`, and `custom` stage tests.
- **Save reusable configs:** Read [Configuration](configuration.md) to manage `crowdly.config.json` files.
- **Test from OpenAPI:** Read [OpenAPI Support](openapi.md) to inspect and load-test `openapi.yaml` or `openapi.json` specs.
