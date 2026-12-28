import type { Command } from 'commander';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { analyzeReportWithAi } from '../ai/analyzer.js';
import type { ReportData } from '../reports/types.js';

export const ReportDataInputSchema = z.object({
  target: z.object({
    url: z.string().min(1),
    method: z.string().min(1),
  }),
  summary: z.object({
    totalRequests: z.number().int().nonnegative().finite(),
    successfulRequests: z.number().int().nonnegative().finite(),
    failedRequests: z.number().int().nonnegative().finite(),
    errorRatePercent: z.number().nonnegative().finite(),
    requestsPerSecond: z.number().nonnegative().finite(),
  }),
  latency: z.object({
    count: z.number().int().nonnegative().finite(),
    minMs: z.number().nonnegative().finite(),
    maxMs: z.number().nonnegative().finite(),
    avgMs: z.number().nonnegative().finite(),
    p50Ms: z.number().nonnegative().finite(),
    p90Ms: z.number().nonnegative().finite(),
    p95Ms: z.number().nonnegative().finite(),
    p99Ms: z.number().nonnegative().finite(),
  }),
  insights: z
    .array(
      z.object({
        severity: z.enum(['info', 'warning', 'critical']),
        title: z.string(),
        observation: z.string(),
        hypothesis: z.string().optional(),
      }),
    )
    .optional(),
});

/**
 * Registers the `crowdly analyze <report.json>` command for optional AI-assisted report analysis.
 */
export function registerAnalyzeCommand(program: Command): void {
  program
    .command('analyze <reportFile>')
    .description('Analyze a generated Crowdly report.json (optional AI provider, offline fallback)')
    .option('--model <model>', 'AI model name (defaults to CROWDLY_AI_MODEL or gpt-4o-mini)')
    .option('--endpoint <url>', 'OpenAI-compatible endpoint URL (defaults to CROWDLY_AI_ENDPOINT)')
    .option('--json', 'Emit structured JSON output')
    .action(
      async (reportFile: string, opts: { model?: string; endpoint?: string; json?: boolean }) => {
        try {
          const raw = readFileSync(reportFile, 'utf8');
          const parsedJson: unknown = JSON.parse(raw);
          const validated = ReportDataInputSchema.safeParse(parsedJson);
          if (!validated.success) {
            const detail = validated.error.issues
              .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
              .join('; ');
            throw new Error(`Invalid report file: ${detail}`);
          }
          const report = parsedJson as ReportData;
          const result = await analyzeReportWithAi(report, {
            ...(opts.model ? { model: opts.model } : {}),
            ...(opts.endpoint ? { endpointUrl: opts.endpoint } : {}),
          });

          if (opts.json) {
            console.log(JSON.stringify(result, null, 2));
            return;
          }

          console.log(`AI Analysis: ${result.enabled ? 'ENABLED' : 'DISABLED (offline fallback)'}`);
          console.log(`\nSummary:\n  ${result.summary}`);
          if (result.evidence.length > 0) {
            console.log('\nEvidence:');
            for (const e of result.evidence) {
              console.log(`  - ${e}`);
            }
          }
          if (result.hypotheses.length > 0) {
            console.log('\nHypotheses:');
            for (const h of result.hypotheses) {
              console.log(`  - ${h}`);
            }
          }
          if (result.recommendations.length > 0) {
            console.log('\nRecommendations:');
            for (const r of result.recommendations) {
              console.log(`  - ${r}`);
            }
          }
        } catch (err) {
          console.error(err instanceof Error ? err.message : String(err));
          process.exitCode = 1;
        }
      },
    );
}
