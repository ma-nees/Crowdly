# Traffic Modes & Pacing

Crowdly decouples **concurrency**, **virtual user slots**, and **request rate** so you can model realistic traffic shapes without hidden throttling or bursty timers.

![Crowdly Traffic Modes](../assets/traffic-modes.svg)

---

## Core Traffic Concepts

| Concept            | Flag / Field                         | Meaning                                                                                                        |
| ------------------ | ------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| **Virtual Users**  | `--users` / `load.users`             | Upper bound on active worker slots. Does **not** maintain persistent HTTP sessions or cookies across requests. |
| **Target Rate**    | `--rate` / `load.rps`                | Target requests per second (RPS) paced by `RateController`.                                                    |
| **Concurrency**    | `--concurrency` / `load.concurrency` | Hard cap on simultaneous in-flight HTTP requests.                                                              |
| **Effective Pool** | `min(activeUsers, concurrency)`      | Actual maximum number of concurrent requests in flight at any moment.                                          |

### Why Separate `users`, `rate`, and `concurrency`?

- Raising `--rate` without enough `--concurrency` causes requests to queue behind slow responses, capping actual throughput at `concurrency / avgLatencySeconds`.
- Raising `--users` and `--concurrency` while keeping `--rate` fixed lets Crowdly maintain target RPS even when individual requests experience higher latency.

---

## Supported Testing Modes

`RateController` (`src/traffic/rate-controller.ts`) compiles the selected `--mode` (or `load.mode` in `crowdly.config.json`) into an ordered sequence of resolved stages.

### 1. `normal` (Default)

Executes a single steady-state phase at `targetRate` and `users`, optionally preceded by `--ramp-up` and followed by `--ramp-down`.

```bash
crowdly test http://localhost:3000/api/items \
  --mode normal \
  --users 30 \
  --rate 50 \
  --duration 60s \
  --ramp-up 10s \
  --ramp-down 10s
```

- **Ramp-up:** Linearly scales RPS from a `5%` floor (`0.05 * targetRate`) up to `100%`, and scales active users from `1` up to `users`.
- **Ramp-down:** Linearly scales RPS from `100%` down to the `5%` floor, and active users from `users` down to `1`.
- **Why a 5% floor?** Prevents division-by-zero intervals (`1000 / currentRate`) at `t = 0` and at the end of ramp-down.

### 2. `stress`

Escalates load in stepped increments (`25% -> 50% -> 75% -> 100%` of target RPS and users; `2` steps if active duration `< 400ms`, otherwise `4` steps) to help identify where latency or error rates degrade.

```bash
crowdly test http://localhost:3000/api/orders \
  --mode stress \
  --users 80 \
  --rate 100 \
  --duration 120s \
  --ramp-down 15s
```

- If `--ramp-down` is specified, up to `25%` of total duration is reserved for a linear cooldown tail.
- Each stage transition is recorded as a `Stage N started` event in `timeline.json`.

### 3. `spike`

Simulates a sudden traffic burst followed by recovery:

1. **Baseline (0% – 30% of duration):** `25%` of target RPS and `25%` of `users` (minimum `1`).
2. **Peak burst (30% – 60% of duration):** `100%` of target RPS and `100%` of `users`.
3. **Recovery (60% – 100% of duration):** `25%` of target RPS and `25%` of `users`.

```bash
crowdly test http://localhost:3000/api/search \
  --mode spike \
  --users 100 \
  --rate 200 \
  --duration 60s
```

### 4. `custom`

Executes user-defined stages from `load.stages` in `crowdly.config.json`:

```json
{
  "version": 1,
  "name": "Custom Checkout Profile",
  "target": { "url": "http://localhost:3000/api/checkout", "method": "POST" },
  "load": {
    "mode": "custom",
    "users": 50,
    "rps": 100,
    "concurrency": 50,
    "duration": "90s",
    "stages": [
      { "duration": "20s", "targetRps": 20, "targetUsers": 10 },
      { "duration": "40s", "targetRps": 100, "targetUsers": 50 },
      { "duration": "30s", "targetRps": 10, "targetUsers": 5 }
    ]
  }
}
```

> [!NOTE]
> When `load.mode` is `"custom"`, `load.stages` must contain at least one stage, and total stage duration cannot exceed `SAFETY_LIMITS.maxDurationMs` (`1h`).

---

## Weighted Multi-Endpoint Distribution

When testing multiple endpoints concurrently—either via `endpoints[]` in `crowdly.config.json` or `crowdly test --spec ... --concurrent`—Crowdly uses `WeightedEndpointSelector` (`src/traffic/weighted-selector.ts`).

- **Algorithm:** Deterministic smooth weighted round-robin (Nginx-style).
- **Why smooth weighted round-robin?** Unlike naive weighted blocks (`AAAAB`), smooth round-robin interleaves endpoints (`ABAAB`) so traffic matches configured `weight` ratios (`1`–`1,000`) without artificial micro-bursts against a single endpoint.

---

## Related Documentation

- [Configuration](configuration.md) — `load.stages` and `endpoints[]` schema rules
- [CLI Reference](cli-reference.md) — `--mode`, `--ramp-up`, `--ramp-down`, and `--concurrent` flags
- [Architecture](architecture.md) — `LoadTestEngine` and `RateController` internals
