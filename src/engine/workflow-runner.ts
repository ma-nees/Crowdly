import type { LoadTestConfig, WorkflowExtractRule, WorkflowStep } from '../config/schema.js';
import type { RequestMeasurement } from '../metrics/collector.js';
import { resolveAndValidateTargetSafety } from '../safety/validation.js';
import { executeHttpRequest, sleepWithAbort } from './request-executor.js';

export interface WorkflowStepOutcome {
  stepName: string;
  url: string;
  method: string;
  measurement: RequestMeasurement;
}

export interface WorkflowExecutionResult {
  outcomes: WorkflowStepOutcome[];
}

function resolveDelayMs(minMs?: number, maxMs?: number): number {
  const min = Math.max(0, minMs ?? 0);
  if (maxMs === undefined || maxMs <= min) {
    return min;
  }
  return Math.floor(min + Math.random() * (maxMs - min + 1));
}

function interpolateString(
  template: string,
  vars: ReadonlyMap<string, string>,
  encodeValues: boolean,
): string {
  return template.replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g, (match, name: string) => {
    const val = vars.get(name);
    if (val === undefined) {
      return match;
    }
    return encodeValues ? encodeURIComponent(val) : val;
  });
}

function interpolateValue(value: unknown, vars: ReadonlyMap<string, string>): unknown {
  if (typeof value === 'string') {
    return interpolateString(value, vars, false);
  }
  if (Array.isArray(value)) {
    return value.map((item) => interpolateValue(item, vars));
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = interpolateValue(v, vars);
    }
    return out;
  }
  return value;
}

function extractJsonPath(bodyText: string, dotPath: string): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return undefined;
  }

  let current: unknown = parsed;
  for (const part of dotPath.split('.')) {
    if (current === null || typeof current !== 'object') {
      return undefined;
    }
    if (Array.isArray(current)) {
      if (!/^(0|[1-9]\d*)$/.test(part)) return undefined;
      const idx = Number(part);
      if (idx >= current.length) return undefined;
      current = current[idx];
      continue;
    }
    if (!Object.hasOwn(current, part)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }

  if (current === undefined || current === null) {
    return undefined;
  }
  return typeof current === 'string' ? current : JSON.stringify(current);
}

function parseSetCookieHeaders(
  rawSetCookie: string | undefined,
  cookieJar: Map<string, string>,
): void {
  if (!rawSetCookie) return;
  for (const line of rawSetCookie.split('\n')) {
    const firstPart = line.split(';')[0]?.trim();
    if (!firstPart) continue;
    const eqIdx = firstPart.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = firstPart.slice(0, eqIdx).trim();
    const val = firstPart.slice(eqIdx + 1).trim();
    if (name) {
      cookieJar.set(name, val);
    }
  }
}

function applyRule(
  rule: WorkflowExtractRule,
  measurement: RequestMeasurement,
  cookieJar: ReadonlyMap<string, string>,
  vars: Map<string, string>,
): string | null {
  let extracted: string | undefined;
  if (rule.from === 'json') {
    extracted = measurement.responseBody
      ? extractJsonPath(measurement.responseBody, rule.path)
      : undefined;
  } else if (rule.from === 'header') {
    extracted = measurement.responseHeaders?.[rule.path.toLowerCase()];
  } else if (rule.from === 'cookie') {
    extracted = cookieJar.get(rule.path);
  }

  if (extracted === undefined) {
    return rule.required
      ? `Workflow extraction failed: missing ${rule.from} "${rule.path}" for "${rule.as}"`
      : null;
  }
  vars.set(rule.as, extracted);
  return null;
}

/**
 * Executes a multi-step HTTP workflow inside an isolated virtual-user context.
 * Variables and cookies never leak across virtual users.
 */
export async function executeWorkflowIteration(
  steps: readonly WorkflowStep[],
  baseConfig: LoadTestConfig,
  signal: AbortSignal,
): Promise<WorkflowExecutionResult> {
  const vars = new Map<string, string>();
  const cookieJar = new Map<string, string>();
  const outcomes: WorkflowStepOutcome[] = [];

  for (let i = 0; i < steps.length; i++) {
    if (signal.aborted) {
      break;
    }

    const step = steps[i]!;
    const stepName = step.name ?? `step-${i + 1}`;
    let resolvedUrl = interpolateString(step.url, vars, true);

    if (step.query && Object.keys(step.query).length > 0) {
      const parsed = new URL(resolvedUrl);
      for (const [k, v] of Object.entries(step.query)) {
        parsed.searchParams.set(k, interpolateString(v, vars, false));
      }
      resolvedUrl = parsed.toString();
    }

    try {
      await resolveAndValidateTargetSafety(resolvedUrl, {
        authorized: baseConfig.authorized,
        allowPrivate: baseConfig.allowPrivate,
        environment: baseConfig.environment,
        confirmProduction: baseConfig.confirmProduction,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      outcomes.push({
        stepName,
        url: resolvedUrl,
        method: step.method,
        measurement: {
          success: false,
          latencyMs: 0,
          errorCategory: 'unknown',
          errorMessage: msg,
        },
      });
      break;
    }

    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(baseConfig.headers)) {
      headers[k] = v;
    }
    for (const [k, v] of Object.entries(step.headers)) {
      headers[k] = interpolateString(v, vars, false);
    }
    if (cookieJar.size > 0 && !Object.keys(headers).some((k) => k.toLowerCase() === 'cookie')) {
      headers.Cookie = Array.from(cookieJar.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join('; ');
    }

    const body = step.body !== undefined ? interpolateValue(step.body, vars) : undefined;
    const stepConfig: LoadTestConfig = {
      ...baseConfig,
      url: resolvedUrl,
      method: step.method,
      headers,
      body,
    };

    const needsCapture = Boolean(step.extract && step.extract.length > 0) || steps.length > 1;
    const measurement = await executeHttpRequest(stepConfig, signal, {
      captureResponse: needsCapture,
    });

    if (needsCapture) {
      parseSetCookieHeaders(measurement.responseHeaders?.['set-cookie'], cookieJar);
    }

    if (!measurement.success) {
      outcomes.push({ stepName, url: resolvedUrl, method: step.method, measurement });
      break;
    }

    let extractError: string | null = null;
    if (step.extract) {
      for (const rule of step.extract) {
        extractError = applyRule(rule, measurement, cookieJar, vars);
        if (extractError) break;
      }
    }

    if (extractError) {
      outcomes.push({
        stepName,
        url: resolvedUrl,
        method: step.method,
        measurement: {
          ...measurement,
          success: false,
          errorCategory: 'unknown',
          errorMessage: extractError,
        },
      });
      break;
    }

    outcomes.push({ stepName, url: resolvedUrl, method: step.method, measurement });

    const thinkMs = resolveDelayMs(step.thinkTimeMs, step.thinkTimeMaxMs);
    if (thinkMs > 0 && i < steps.length - 1) {
      const ok = await sleepWithAbort(thinkMs, signal);
      if (!ok) break;
    }
  }

  return { outcomes };
}
