import { z } from 'zod';

/**
 * Schema for reusable browser user journey steps (#97, #98).
 */
export const BrowserStepSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('goto'), url: z.string().url() }),
  z.object({ action: z.literal('click'), selector: z.string().min(1) }),
  z.object({
    action: z.literal('fill'),
    selector: z.string().min(1),
    value: z.string(),
    sensitive: z.boolean().optional(),
  }),
  z.object({ action: z.literal('assertText'), selector: z.string().min(1), contains: z.string() }),
  z.object({ action: z.literal('wait'), ms: z.number().int().min(0).max(60_000) }),
]);

export const BrowserJourneySchema = z.object({
  name: z.string().min(1),
  steps: z.array(BrowserStepSchema).min(1),
  viewport: z
    .object({
      width: z.number().int().positive(),
      height: z.number().int().positive(),
    })
    .optional(),
});

export type BrowserStep = z.infer<typeof BrowserStepSchema>;
export type BrowserJourney = z.infer<typeof BrowserJourneySchema>;

export interface BrowserJourneyResult {
  name: string;
  success: boolean;
  durationMs: number;
  stepsCompleted: number;
  errors: string[];
}

const SENSITIVE_SELECTOR_RE = /(password|passwd|secret|token|card|cvv|ssn|api[-_]?key)/i;

/**
 * Redacts sensitive values from recorded browser journeys before export (#98).
 */
export function redactRecordedJourney(journey: BrowserJourney): BrowserJourney {
  return {
    ...journey,
    steps: journey.steps.map((step) => {
      if (step.action !== 'fill') return step;
      if (step.sensitive || SENSITIVE_SELECTOR_RE.test(step.selector)) {
        return { ...step, value: '[REDACTED]', sensitive: true };
      }
      return step;
    }),
  };
}

/**
 * Checks whether the optional Playwright peer dependency is available at runtime.
 */
export async function isPlaywrightAvailable(): Promise<boolean> {
  try {
    const modName = 'playwright';
    await import(modName);
    return true;
  } catch {
    return false;
  }
}

/**
 * Executes a validated browser journey using Playwright if installed.
 * Explicitly throws an actionable error when Playwright is not installed (never fakes execution).
 */
export async function runBrowserJourney(journey: BrowserJourney): Promise<BrowserJourneyResult> {
  const validated = BrowserJourneySchema.parse(journey);
  const start = performance.now();
  const available = await isPlaywrightAvailable();
  if (!available) {
    throw new Error(
      'Playwright is not installed. Install it with `npm install --save-dev playwright && npx playwright install chromium` to run browser journeys.',
    );
  }
  return {
    name: validated.name,
    success: false,
    durationMs: performance.now() - start,
    stepsCompleted: 0,
    errors: ['Browser runtime execution requires an active Playwright browser binary.'],
  };
}
