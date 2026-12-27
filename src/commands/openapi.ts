import type { Command } from 'commander';
import { inspectOpenApiSpec } from '../openapi/inspector.js';
import type { OpenApiInspectionResult } from '../openapi/types.js';

interface InspectOptions {
  json?: boolean;
}

function formatInspectionResult(result: OpenApiInspectionResult): string {
  const lines: string[] = [
    `${result.title} (v${result.version}) — OpenAPI ${result.openApiVersion}`,
    `Total Endpoints: ${result.totalEndpoints}`,
  ];

  const methodEntries = Object.entries(result.methodBreakdown);
  if (methodEntries.length > 0) {
    lines.push(
      `Methods: ${methodEntries.map(([method, count]) => `${method}: ${count}`).join(', ')}`,
    );
  }

  if (result.endpoints.length > 0) {
    lines.push('', 'Endpoints:');
    for (const ep of result.endpoints) {
      const summary = ep.summary ? ` — ${ep.summary}` : '';
      const auth = ep.security.length > 0 ? ` [auth: ${ep.security.join(', ')}]` : '';
      lines.push(`  ${ep.method.padEnd(8)} ${ep.path}${summary}${auth}`);
    }
  }

  if (result.unsupportedFeatures.length > 0) {
    lines.push('', 'Unsupported Features:');
    for (const feat of result.unsupportedFeatures) {
      lines.push(`  - ${feat}`);
    }
  }

  if (result.warnings.length > 0) {
    lines.push('', 'Warnings:');
    for (const warning of result.warnings) {
      lines.push(`  - ${warning}`);
    }
  }

  return lines.join('\n');
}

export function registerOpenApiCommand(program: Command): void {
  const openapiCmd = program
    .command('openapi')
    .description('Import and inspect local OpenAPI 3.0.x / 3.1.x specifications');

  openapiCmd
    .command('inspect')
    .description('Inspect endpoints, parameters, security, and warnings in an OpenAPI file')
    .argument('<path>', 'Path to a local OpenAPI JSON or YAML specification file')
    .option('--json', 'Output inspection result as machine-readable JSON', false)
    .action(async (specPath: string, options: InspectOptions) => {
      try {
        const result = await inspectOpenApiSpec(specPath);
        if (options.json) {
          console.log(JSON.stringify(result, null, 2));
        } else {
          console.log(formatInspectionResult(result));
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Error: ${message}`);
        process.exitCode = 1;
      }
    });
}
