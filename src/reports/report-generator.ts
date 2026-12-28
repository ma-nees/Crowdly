import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { LoadTestResult } from '../engine/engine.js';
import { renderHtmlReport } from './html/template.js';
import { buildReportData } from './report-builder.js';
import type { CombinedOpenApiResult } from './combined.js';
import { sanitizeErrorMessage } from './serializers.js';
import type { GeneratedReportPaths, ReportGeneratorOptions } from './types.js';

function defaultReportDir(now: Date): string {
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const suffix = randomUUID().slice(0, 8);
  return path.resolve(process.cwd(), 'crowdly-reports', `report-${stamp}-${suffix}`);
}

export interface ReportFsHooks {
  writeFile?: typeof writeFile;
  rename?: typeof rename;
}

/**
 * Generates index.html, report.json, failures.json, and timeline.json transactionally
 * using a temporary sibling directory and backup-and-replace for overwrites.
 */
export async function generateReport(
  result: LoadTestResult,
  options?: ReportGeneratorOptions & {
    fsHooks?: ReportFsHooks;
    combinedOpenApi?: CombinedOpenApiResult;
  },
): Promise<GeneratedReportPaths> {
  const writeFn = options?.fsHooks?.writeFile ?? writeFile;
  const renameFn = options?.fsHooks?.rename ?? rename;

  const now = options?.generatedAt ?? new Date();
  const targetDir = options?.outputDir ? path.resolve(options.outputDir) : defaultReportDir(now);
  const parentDir = path.dirname(targetDir);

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

  await mkdir(parentDir, { recursive: true });
  const tempDir = `${targetDir}.tmp-${randomUUID().slice(0, 8)}`;
  await mkdir(tempDir, { recursive: true });

  const tempIndex = path.join(tempDir, 'index.html');
  const tempReport = path.join(tempDir, 'report.json');
  const tempFailures = path.join(tempDir, 'failures.json');
  const tempTimeline = path.join(tempDir, 'timeline.json');

  try {
    const sensitiveQueryParams = options?.sensitiveQueryParams;

    const report = buildReportData(result, {
      startedAt: options?.startedAt,
      endedAt: options?.endedAt,
      generatedAt: now,
      sensitiveQueryParams,
      thresholdEvaluation: options?.thresholdEvaluation,
    });
    const failures = (options?.failures ?? result.failures).map((f) => ({
      ...f,
      errorMessage: sanitizeErrorMessage(f.errorMessage, sensitiveQueryParams),
    }));
    const timeline = (options?.timeline ?? result.timeline).map((ev) => ({
      ...ev,
      details: ev.details ? sanitizeErrorMessage(ev.details, sensitiveQueryParams) : undefined,
    }));
    const timeBuckets = options?.timeBuckets ?? result.timeBuckets ?? [];
    const sampleIntervalMs = options?.sampleIntervalMs ?? result.sampleIntervalMs ?? 1_000;

    const html = renderHtmlReport(
      report,
      failures,
      timeline,
      options?.combinedOpenApi,
      timeBuckets,
    );
    const reportJsonPayload = options?.combinedOpenApi
      ? {
          ...report,
          executionMode: options.combinedOpenApi.executionMode,
          specTitle: options.combinedOpenApi.specTitle,
          specVersion: options.combinedOpenApi.specVersion,
          totalDiscovered: options.combinedOpenApi.totalDiscovered,
          selectedCount: options.combinedOpenApi.selectedCount,
          operations: options.combinedOpenApi.operations,
          skippedOperations: options.combinedOpenApi.skipped,
        }
      : report;

    const writeResults = await Promise.allSettled([
      writeFn(tempIndex, html, 'utf8'),
      writeFn(tempReport, JSON.stringify(reportJsonPayload, null, 2), 'utf8'),
      writeFn(
        tempFailures,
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
      writeFn(
        tempTimeline,
        JSON.stringify(
          {
            schemaVersion: report.schemaVersion,
            timelineKind: timeBuckets.length > 0 ? 'time_series' : 'lifecycle',
            sampleIntervalMs,
            buckets: timeBuckets,
            timeline,
          },
          null,
          2,
        ),
        'utf8',
      ),
    ]);

    const firstFailure = writeResults.find(
      (r): r is PromiseRejectedResult => r.status === 'rejected',
    );
    if (firstFailure) {
      throw firstFailure.reason instanceof Error
        ? firstFailure.reason
        : new Error(String(firstFailure.reason));
    }

    // Validate all 4 files were written before committing
    for (const file of [tempIndex, tempReport, tempFailures, tempTimeline]) {
      const s = await stat(file);
      if (s.size === 0) {
        throw new Error(`Generated report file is empty: ${file}`);
      }
    }

    if (dirExisted) {
      const backupDir = `${targetDir}.bak-${randomUUID().slice(0, 8)}`;
      await renameFn(targetDir, backupDir);
      try {
        await renameFn(tempDir, targetDir);
      } catch (replaceErr) {
        try {
          await renameFn(backupDir, targetDir);
        } catch (restoreErr) {
          const replaceMsg = replaceErr instanceof Error ? replaceErr.message : String(replaceErr);
          const restoreMsg = restoreErr instanceof Error ? restoreErr.message : String(restoreErr);
          throw new Error(
            `Failed to replace report directory (${replaceMsg}) and failed to restore backup (${restoreMsg}). ` +
              `Your previous report is preserved at "${backupDir}" and should be manually restored.`,
            { cause: restoreErr },
          );
        }
        throw replaceErr;
      }
      await rm(backupDir, { recursive: true, force: true }).catch(() => {});
    } else {
      await renameFn(tempDir, targetDir);
    }
  } catch (err) {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }

  return {
    outputDir: targetDir,
    indexHtmlPath: path.join(targetDir, 'index.html'),
    reportJsonPath: path.join(targetDir, 'report.json'),
    failuresJsonPath: path.join(targetDir, 'failures.json'),
    timelineJsonPath: path.join(targetDir, 'timeline.json'),
  };
}
