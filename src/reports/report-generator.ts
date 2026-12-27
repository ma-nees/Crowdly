import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { LoadTestResult } from '../engine/engine.js';
import { renderHtmlReport } from './html/template.js';
import { buildReportData } from './report-builder.js';
import type { GeneratedReportPaths, ReportGeneratorOptions } from './types.js';

function defaultReportDir(now: Date): string {
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const suffix = randomUUID().slice(0, 8);
  return path.resolve(process.cwd(), 'crowdly-reports', `report-${stamp}-${suffix}`);
}

/**
 * Generates index.html, report.json, failures.json, and timeline.json
 * from a completed or cancelled LoadTestResult.
 */
export async function generateReport(
  result: LoadTestResult,
  options?: ReportGeneratorOptions,
): Promise<GeneratedReportPaths> {
  const now = options?.generatedAt ?? new Date();
  const targetDir = options?.outputDir ? path.resolve(options.outputDir) : defaultReportDir(now);

  const dirExisted = existsSync(targetDir);
  if (dirExisted) {
    const info = await stat(targetDir);
    if (!info.isDirectory()) {
      throw new Error(`Report output path "${targetDir}" exists and is not a directory.`);
    }
    const existing = await readdir(targetDir);
    if (existing.length > 0 && !options?.overwrite) {
      throw new Error(
        `Report directory "${targetDir}" already exists and is not empty. Specify a different path to avoid overwriting.`,
      );
    }
  }

  await mkdir(targetDir, { recursive: true });

  const report = buildReportData(result, {
    startedAt: options?.startedAt,
    endedAt: options?.endedAt,
    generatedAt: now,
  });
  const failures = options?.failures ?? result.failures;
  const timeline = options?.timeline ?? result.timeline;

  const indexHtmlPath = path.join(targetDir, 'index.html');
  const reportJsonPath = path.join(targetDir, 'report.json');
  const failuresJsonPath = path.join(targetDir, 'failures.json');
  const timelineJsonPath = path.join(targetDir, 'timeline.json');

  const html = renderHtmlReport(report, failures, timeline);

  try {
    await Promise.all([
      writeFile(indexHtmlPath, html, 'utf8'),
      writeFile(reportJsonPath, JSON.stringify(report, null, 2), 'utf8'),
      writeFile(
        failuresJsonPath,
        JSON.stringify(
          {
            schemaVersion: report.schemaVersion,
            totalFailures: report.summary.failedRequests,
            capturedRecords: failures.length,
            omittedRecords: Math.max(0, report.summary.failedRequests - failures.length),
            failures,
          },
          null,
          2,
        ),
        'utf8',
      ),
      writeFile(
        timelineJsonPath,
        JSON.stringify({ schemaVersion: report.schemaVersion, timeline }, null, 2),
        'utf8',
      ),
    ]);
  } catch (err) {
    if (!dirExisted) {
      await rm(targetDir, { recursive: true, force: true }).catch(() => {});
    } else {
      await Promise.allSettled([
        rm(indexHtmlPath, { force: true }),
        rm(reportJsonPath, { force: true }),
        rm(failuresJsonPath, { force: true }),
        rm(timelineJsonPath, { force: true }),
      ]);
    }
    throw err;
  }

  return {
    outputDir: targetDir,
    indexHtmlPath,
    reportJsonPath,
    failuresJsonPath,
    timelineJsonPath,
  };
}
