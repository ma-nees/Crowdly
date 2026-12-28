import type { Command } from 'commander';
import { readFileSync } from 'node:fs';
import { analyzeReportWithAi } from '../ai/analyzer.js';
import type { ReportData } from '../reports/types.js';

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
          const parsed = JSON.parse(raw) as Partial<ReportData>;
          if (
            !parsed ||
            typeof parsed !== 'object' ||
            !parsed.target ||
            !parsed.summary ||
            !parsed.latency
          ) {
            throw new Error(
              'Invalid report file: expected Crowdly report.json with target, summary, and latency fields.',
            );
          }
          const report = parsed as ReportData;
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
