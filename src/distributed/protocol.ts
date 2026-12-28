import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

/**
 * Protocol schemas for distributed, cloud, and multi-region Crowdly workers (#100, #101, #102).
 */
export const WorkerRegistrationSchema = z.object({
  workerId: z.string().min(1),
  region: z.string().min(1),
  endpointUrl: z.string().url(),
  maxUsers: z.number().int().positive(),
  maxRps: z.number().positive(),
  registeredAt: z.string(),
});

export type WorkerRegistration = z.infer<typeof WorkerRegistrationSchema>;

export interface WorkerResultReport {
  workerId: string;
  region: string;
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  elapsedMs: number;
  p95Ms: number;
  avgMs: number;
}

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

/**
 * Verifies an HMAC-SHA256 signature using constant-time comparison.
 */
export function verifyWorkerSignature(payload: string, signature: string, secret: string): boolean {
  const expected = signWorkerPayload(payload, secret);
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(signature, 'hex');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Partitions total load across healthy workers proportionally without duplicating requests.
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
  const capacityUsers = workers.reduce((s, w) => s + w.maxUsers, 0);
  const capacityRps = workers.reduce((s, w) => s + w.maxRps, 0);
  if (totalUsers > capacityUsers) {
    throw new Error(
      `Requested users (${totalUsers}) exceeds total worker capacity (${capacityUsers}).`,
    );
  }
  if (totalRps > capacityRps) {
    throw new Error(`Requested RPS (${totalRps}) exceeds total worker capacity (${capacityRps}).`);
  }
  const n = workers.length;
  const baseUsers = Math.floor(totalUsers / n);
  const remUsers = totalUsers % n;
  const baseMax = Math.floor(totalMaxRequests / n);
  const remMax = totalMaxRequests % n;
  const rpsPerWorker = totalRps / n;

  return workers.map((w, i) => ({
    workerId: w.workerId,
    region: w.region,
    assignedUsers: Math.min(w.maxUsers, baseUsers + (i < remUsers ? 1 : 0)),
    assignedRps: Math.min(w.maxRps, rpsPerWorker),
    assignedMaxRequests: baseMax + (i < remMax ? 1 : 0),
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
