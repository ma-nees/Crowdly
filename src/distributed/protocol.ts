import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

/**
 * Protocol schemas for distributed, cloud, and multi-region Crowdly workers (#100, #101, #102).
 */
const HTTP_URL_SCHEMA = z
  .string()
  .url()
  .refine(
    (value) => {
      try {
        const parsed = new URL(value);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: 'URL must use http: or https: protocol' },
  );

export const WorkerRegistrationSchema = z.object({
  workerId: z.string().min(1),
  region: z.string().min(1),
  endpointUrl: HTTP_URL_SCHEMA,
  maxUsers: z.number().int().positive(),
  maxRps: z.number().positive(),
  maxRequests: z.number().int().positive().optional(),
  registeredAt: z.string(),
});

export type WorkerRegistration = z.infer<typeof WorkerRegistrationSchema>;

export const WorkerResultReportSchema = z
  .object({
    workerId: z.string().min(1),
    region: z.string().min(1),
    totalRequests: z.number().int().nonnegative().finite(),
    successfulRequests: z.number().int().nonnegative().finite(),
    failedRequests: z.number().int().nonnegative().finite(),
    elapsedMs: z.number().nonnegative().finite(),
    p95Ms: z.number().nonnegative().finite(),
    avgMs: z.number().nonnegative().finite(),
  })
  .refine((r) => r.successfulRequests + r.failedRequests === r.totalRequests, {
    message: 'successfulRequests + failedRequests must equal totalRequests',
  });

export type WorkerResultReport = z.infer<typeof WorkerResultReportSchema>;

export interface RegionalAggregate {
  region: string;
  workerCount: number;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  errorRatePercent: number;
  avgLatencyMs: number;
  maxP95Ms: number;
}

export interface WorkloadSlice {
  workerId: string;
  region: string;
  assignedUsers: number;
  assignedRps: number;
  assignedMaxRequests: number;
}

/**
 * Computes an HMAC-SHA256 signature for authenticated coordinator/worker messages.
 */
export function signWorkerPayload(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('hex');
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

/**
 * Verifies an HMAC-SHA256 signature using constant-time comparison.
 * Rejects non-hex or wrong-length signatures before decoding.
 */
export function verifyWorkerSignature(payload: string, signature: string, secret: string): boolean {
  if (!SHA256_HEX_RE.test(signature)) return false;
  const expected = signWorkerPayload(payload, secret);
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(signature, 'hex');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Distributes an integer or floating-point total across capacities using water-filling
 * so no worker exceeds its limit and the sum equals the requested total exactly.
 */
function allocateWithCapacity(total: number, capacities: number[], integerOnly: boolean): number[] {
  const n = capacities.length;
  const assigned = new Array<number>(n).fill(0);
  let remaining = total;
  let active = capacities.map((_, i) => i);

  while (remaining > 1e-9 && active.length > 0) {
    const share = integerOnly ? Math.floor(remaining / active.length) : remaining / active.length;
    if (integerOnly && share === 0) {
      // Distribute leftover 1-unit increments deterministically to workers with spare capacity
      let progressed = false;
      for (const idx of active) {
        if (remaining <= 0) break;
        if (assigned[idx]! < capacities[idx]!) {
          assigned[idx]! += 1;
          remaining -= 1;
          progressed = true;
        }
      }
      if (!progressed) break;
      continue;
    }

    const nextActive: number[] = [];
    let distributed = 0;
    for (const idx of active) {
      const spare = capacities[idx]! - assigned[idx]!;
      if (spare <= share + 1e-9) {
        assigned[idx]! += spare;
        distributed += spare;
      } else {
        assigned[idx]! += share;
        distributed += share;
        nextActive.push(idx);
      }
    }
    remaining -= distributed;
    active = nextActive;
  }

  return assigned;
}

/**
 * Partitions total load across workers using capacity-aware water-filling
 * without exceeding any worker limit or silently losing requested load.
 */
export function partitionWorkload(
  workers: WorkerRegistration[],
  totalUsers: number,
  totalRps: number,
  totalMaxRequests: number,
): WorkloadSlice[] {
  if (workers.length === 0) {
    throw new Error('Cannot partition workload: no workers registered.');
  }
  if (!Number.isFinite(totalUsers) || totalUsers < 0 || !Number.isInteger(totalUsers)) {
    throw new Error('totalUsers must be a non-negative integer.');
  }
  if (!Number.isFinite(totalRps) || totalRps < 0) {
    throw new Error('totalRps must be a non-negative finite number.');
  }
  if (
    !Number.isFinite(totalMaxRequests) ||
    totalMaxRequests < 0 ||
    !Number.isInteger(totalMaxRequests)
  ) {
    throw new Error('totalMaxRequests must be a non-negative integer.');
  }

  const userCaps = workers.map((w) => w.maxUsers);
  const rpsCaps = workers.map((w) => w.maxRps);
  const capacityUsers = userCaps.reduce((s, c) => s + c, 0);
  const capacityRps = rpsCaps.reduce((s, c) => s + c, 0);

  if (totalUsers > capacityUsers) {
    throw new Error(
      `Requested users (${totalUsers}) exceeds total worker capacity (${capacityUsers}).`,
    );
  }
  if (totalRps > capacityRps) {
    throw new Error(`Requested RPS (${totalRps}) exceeds total worker capacity (${capacityRps}).`);
  }

  const assignedUsers = allocateWithCapacity(totalUsers, userCaps, true);
  const assignedRps = allocateWithCapacity(totalRps, rpsCaps, false);

  let assignedMaxRequests: number[];
  const hasExplicitMaxReqCap = workers.some((w) => w.maxRequests !== undefined);
  if (hasExplicitMaxReqCap) {
    const maxReqCaps = workers.map((w) => w.maxRequests ?? totalMaxRequests);
    const capacityMaxReq = maxReqCaps.reduce((s, c) => s + c, 0);
    if (totalMaxRequests > capacityMaxReq) {
      throw new Error(
        `Requested maxRequests (${totalMaxRequests}) exceeds total worker capacity (${capacityMaxReq}).`,
      );
    }
    assignedMaxRequests = allocateWithCapacity(totalMaxRequests, maxReqCaps, true);
  } else {
    const n = workers.length;
    const baseMax = Math.floor(totalMaxRequests / n);
    const remMax = totalMaxRequests % n;
    assignedMaxRequests = workers.map((_, i) => baseMax + (i < remMax ? 1 : 0));
  }

  return workers.map((w, i) => ({
    workerId: w.workerId,
    region: w.region,
    assignedUsers: assignedUsers[i]!,
    assignedRps: assignedRps[i]!,
    assignedMaxRequests: assignedMaxRequests[i]!,
  }));
}

/**
 * Aggregates real per-worker results into regional summaries without simulating latency.
 */
export function aggregateRegionalResults(reports: WorkerResultReport[]): RegionalAggregate[] {
  const byRegion = new Map<string, WorkerResultReport[]>();
  for (const r of reports) {
    const list = byRegion.get(r.region) ?? [];
    list.push(r);
    byRegion.set(r.region, list);
  }

  return [...byRegion.entries()]
    .map(([region, list]) => {
      const totalRequests = list.reduce((s, r) => s + r.totalRequests, 0);
      const successfulRequests = list.reduce((s, r) => s + r.successfulRequests, 0);
      const failedRequests = list.reduce((s, r) => s + r.failedRequests, 0);
      const weightedAvgSum = list.reduce((s, r) => s + r.avgMs * r.totalRequests, 0);
      const maxP95Ms = list.reduce((m, r) => Math.max(m, r.p95Ms), 0);
      return {
        region,
        workerCount: list.length,
        totalRequests,
        successfulRequests,
        failedRequests,
        errorRatePercent: totalRequests > 0 ? (failedRequests / totalRequests) * 100 : 0,
        avgLatencyMs: totalRequests > 0 ? weightedAvgSum / totalRequests : 0,
        maxP95Ms,
      };
    })
    .sort((a, b) => a.region.localeCompare(b.region));
}
