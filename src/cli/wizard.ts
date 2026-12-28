import { createInterface } from 'node:readline/promises';
import { CrowdlyConfigFileSchema, type CrowdlyConfigFile } from '../config/file-schema.js';
import { formatConfigValidationError } from '../config/loader.js';
import { HttpMethodSchema, TestModeSchema } from '../config/schema.js';
import { isLocalhostTarget, type TargetEnvironment } from '../safety/validation.js';

export type WizardAskFn = (question: string, defaultValue?: string) => Promise<string>;

export interface WizardOptions {
  askFn?: WizardAskFn;
  stdin?: NodeJS.ReadStream;
  stdout?: NodeJS.WriteStream;
  env?: Record<string, string | undefined>;
}

export function isInteractiveTty(
  stdin: { isTTY?: boolean } = process.stdin,
  stdout: { isTTY?: boolean } = process.stdout,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (!stdin.isTTY || !stdout.isTTY) {
    return false;
  }
  const ci = (env.CI ?? '').toLowerCase();
  if (ci === 'true' || ci === '1') {
    return false;
  }
  return true;
}

/**
 * Runs an interactive guided wizard to build a validated CrowdlyConfigFile.
 * Throws an Error on validation failure or user cancellation (Ctrl+C).
 */
export async function runInteractiveWizard(
  options?: WizardOptions,
): Promise<{ config: CrowdlyConfigFile; confirmed: boolean }> {
  const rl = options?.askFn
    ? null
    : createInterface({
        input: options?.stdin ?? process.stdin,
        output: options?.stdout ?? process.stdout,
      });

  const abortController = new AbortController();
  const onSigInt = () => {
    abortController.abort();
    rl?.close();
  };
  if (rl) {
    rl.on('SIGINT', onSigInt);
  }

  const ask: WizardAskFn =
    options?.askFn ??
    (async (question: string, defaultValue?: string) => {
      const prompt =
        defaultValue !== undefined ? `${question} [${defaultValue}]: ` : `${question}: `;
      const answer = await rl!.question(prompt, { signal: abortController.signal });
      const trimmed = answer.trim();
      return trimmed.length > 0 ? trimmed : (defaultValue ?? '');
    });

  try {
    const url = await ask('Target URL', 'http://localhost:3000/api/health');
    const rawMethod = (
      await ask('HTTP method (GET, POST, PUT, PATCH, DELETE)', 'GET')
    ).toUpperCase();
    const method = HttpMethodSchema.parse(rawMethod);

    const rawMode = (
      await ask('Testing mode (normal, stress, spike, custom)', 'normal')
    ).toLowerCase();
    const mode = TestModeSchema.parse(rawMode);

    const users = Number(await ask('Virtual users', '10'));
    const rps = Number(await ask('Target RPS', '10'));
    const concurrency = Number(await ask('Max concurrency', String(Math.min(users || 10, 10))));
    const duration = await ask('Duration (e.g. 10s, 30s, 5m)', '30s');
    const rampUp = await ask('Ramp-up duration', '0s');
    const rampDown = await ask('Ramp-down duration', '0s');

    let stages: Array<{ duration: string; targetRps: number; targetUsers?: number }> | undefined;
    if (mode === 'custom') {
      const count = Math.max(1, Number(await ask('Number of custom stages', '2')));
      stages = [];
      for (let i = 1; i <= count; i++) {
        const sDur = await ask(`Stage ${i} duration`, '10s');
        const sRps = Number(await ask(`Stage ${i} target RPS`, String(rps * i)));
        const sUsers = Number(await ask(`Stage ${i} target users`, String(users)));
        stages.push({ duration: sDur, targetRps: sRps, targetUsers: sUsers });
      }
    }

    let endpoints:
      | Array<{
          url: string;
          method: typeof method;
          headers: Record<string, string>;
          weight: number;
        }>
      | undefined;
    const multiEp = (await ask('Add additional weighted endpoints? (y/N)', 'N')).toLowerCase();
    if (multiEp === 'y' || multiEp === 'yes') {
      const extraCount = Math.max(1, Number(await ask('How many additional endpoints?', '1')));
      endpoints = [{ url, method, headers: {}, weight: 1 }];
      for (let i = 1; i <= extraCount; i++) {
        const epUrl = await ask(`Endpoint ${i} URL`, url);
        const epMethod = HttpMethodSchema.parse(
          (await ask(`Endpoint ${i} method`, method)).toUpperCase(),
        );
        const epWeight = Math.max(1, Number(await ask(`Endpoint ${i} weight`, '1')));
        endpoints.push({ url: epUrl, method: epMethod, headers: {}, weight: epWeight });
      }
    }

    let authorized = false;
    let environment: TargetEnvironment = 'development';
    let confirmProduction = false;
    if (!isLocalhostTarget(url)) {
      const envAns = (
        await ask('Target environment (development, staging, production)', 'staging')
      ).toLowerCase();
      if (envAns === 'development' || envAns === 'staging' || envAns === 'production') {
        environment = envAns;
      }
      const authAns = (
        await ask('Confirm you are authorized to test this non-localhost target? (y/N)', 'N')
      ).toLowerCase();
      authorized = authAns === 'y' || authAns === 'yes';
      if (environment === 'production') {
        const prodAns = (await ask('Confirm PRODUCTION load test? (y/N)', 'N')).toLowerCase();
        confirmProduction = prodAns === 'y' || prodAns === 'yes';
      }
    }

    const rawConfig = {
      version: 1 as const,
      name: 'Interactive Crowdly Configuration',
      target: {
        url,
        method,
        headers: {},
        body: null,
        authorized,
        environment,
        confirmProduction,
      },
      ...(endpoints ? { endpoints } : {}),
      load: {
        mode,
        users,
        rps,
        concurrency,
        duration,
        rampUp,
        rampDown,
        delay: '0s',
        ...(stages ? { stages } : {}),
      },
      limits: {
        maxRequests: 10_000,
        timeout: '10s',
      },
      report: {
        enabled: false,
      },
    };

    const parsed = CrowdlyConfigFileSchema.safeParse(rawConfig);
    if (!parsed.success) {
      throw new Error(
        `Wizard configuration invalid:\n${formatConfigValidationError(parsed.error)}`,
      );
    }

    const confirmAns = (await ask('Proceed with this configuration? (Y/n)', 'Y')).toLowerCase();
    const confirmed = confirmAns !== 'n' && confirmAns !== 'no';
    return { config: parsed.data, confirmed };
  } finally {
    if (rl) {
      rl.off('SIGINT', onSigInt);
      rl.close();
    }
  }
}
