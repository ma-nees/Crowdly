import type { HttpMethod } from '../config/schema.js';
import { inspectOpenApiSpec } from './inspector.js';
import { loadOpenApiSpec } from './loader.js';
import { isPlainObject } from './validator.js';

const SUPPORTED_LOAD_METHODS = new Set<HttpMethod>(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

export interface OpenApiPlanOptions {
  specPath: string;
  serverUrl?: string;
  tags?: string[];
  include?: string[];
  exclude?: string[];
  params?: Record<string, string>;
  headers?: Record<string, string>;
  body?: unknown;
}

export interface PlannedOperation {
  method: HttpMethod;
  path: string;
  url: string;
  operationId?: string;
  tags: string[];
  headers: Record<string, string>;
  body?: unknown;
}

export interface SkippedOperation {
  method: string;
  path: string;
  operationId?: string;
  reason: string;
}

export interface OpenApiTestPlan {
  specTitle: string;
  specVersion: string;
  baseUrl: string;
  totalDiscovered: number;
  selected: PlannedOperation[];
  skipped: SkippedOperation[];
}

function matchesSelector(
  selector: string,
  method: string,
  apiPath: string,
  operationId?: string,
): boolean {
  const trimmed = selector.trim();
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx > 0) {
    const selMethod = trimmed.slice(0, colonIdx).toUpperCase();
    const selPath = trimmed.slice(colonIdx + 1);
    return method === selMethod && apiPath === selPath;
  }
  return apiPath === trimmed || operationId === trimmed;
}

function resolveBaseUrl(document: Record<string, unknown>, overrideUrl?: string): string {
  if (overrideUrl && overrideUrl.trim().length > 0) {
    return overrideUrl.trim().replace(/\/+$/, '');
  }
  if (Array.isArray(document.servers) && document.servers.length > 0) {
    const first = document.servers[0];
    if (isPlainObject(first) && typeof first.url === 'string' && first.url.trim().length > 0) {
      return first.url.trim().replace(/\/+$/, '');
    }
  }
  throw new Error(
    'No server URL found in the OpenAPI specification. Provide one explicitly with --server <url>.',
  );
}

/**
 * Converts a local OpenAPI 3.0.x / 3.1.x specification into an executable load-test plan.
 * Never invents missing required parameter values or request bodies.
 */
export async function buildOpenApiTestPlan(options: OpenApiPlanOptions): Promise<OpenApiTestPlan> {
  const [{ document }, inspection] = await Promise.all([
    loadOpenApiSpec(options.specPath),
    inspectOpenApiSpec(options.specPath),
  ]);

  const baseUrl = resolveBaseUrl(document, options.serverUrl);
  const suppliedParams = options.params ?? {};
  const baseHeaders = options.headers ?? {};
  const tagSet =
    options.tags && options.tags.length > 0
      ? new Set(options.tags.map((t) => t.trim().toLowerCase()))
      : null;

  const selected: PlannedOperation[] = [];
  const skipped: SkippedOperation[] = [];

  for (const ep of inspection.endpoints) {
    if (tagSet) {
      const hasTag = ep.tags.some((t) => tagSet.has(t.toLowerCase()));
      if (!hasTag) {
        skipped.push({
          method: ep.method,
          path: ep.path,
          operationId: ep.operationId,
          reason: `Excluded by --tag filter (tags: ${ep.tags.join(', ') || 'none'}).`,
        });
        continue;
      }
    }

    if (options.include && options.include.length > 0) {
      const included = options.include.some((sel) =>
        matchesSelector(sel, ep.method, ep.path, ep.operationId),
      );
      if (!included) {
        skipped.push({
          method: ep.method,
          path: ep.path,
          operationId: ep.operationId,
          reason: 'Not matched by --include selector.',
        });
        continue;
      }
    }

    if (options.exclude && options.exclude.length > 0) {
      const excluded = options.exclude.some((sel) =>
        matchesSelector(sel, ep.method, ep.path, ep.operationId),
      );
      if (excluded) {
        skipped.push({
          method: ep.method,
          path: ep.path,
          operationId: ep.operationId,
          reason: 'Excluded by --exclude selector.',
        });
        continue;
      }
    }

    if (!SUPPORTED_LOAD_METHODS.has(ep.method as HttpMethod)) {
      skipped.push({
        method: ep.method,
        path: ep.path,
        operationId: ep.operationId,
        reason: `HTTP method "${ep.method}" is not supported by the load-test engine.`,
      });
      continue;
    }

    const method = ep.method as HttpMethod;
    let resolvedPath = ep.path;
    const queryParams = new URLSearchParams();
    const opHeaders: Record<string, string> = { ...baseHeaders };
    let missingReason: string | null = null;

    for (const param of ep.parameters) {
      const provided = suppliedParams[param.name];
      if (param.in === 'path') {
        if (provided === undefined) {
          missingReason = `Missing required path parameter "${param.name}" (provide via --param ${param.name}=<value>).`;
          break;
        }
        resolvedPath = resolvedPath.replace(`{${param.name}}`, encodeURIComponent(provided));
      } else if (param.in === 'query') {
        if (provided !== undefined) {
          queryParams.set(param.name, provided);
        } else if (param.required) {
          missingReason = `Missing required query parameter "${param.name}" (provide via --param ${param.name}=<value>).`;
          break;
        }
      } else if (param.in === 'header') {
        const alreadySet = Object.keys(opHeaders).some(
          (k) => k.toLowerCase() === param.name.toLowerCase(),
        );
        if (provided !== undefined) {
          opHeaders[param.name] = provided;
        } else if (param.required && !alreadySet) {
          missingReason = `Missing required header parameter "${param.name}" (provide via --param ${param.name}=<value> or --header "${param.name}: <value>").`;
          break;
        }
      }
    }

    if (missingReason) {
      skipped.push({ method, path: ep.path, operationId: ep.operationId, reason: missingReason });
      continue;
    }

    if (ep.requestBody) {
      const supportsJson =
        ep.requestBody.contentTypes.length === 0 ||
        ep.requestBody.contentTypes.some((ct) => ct.toLowerCase().includes('application/json'));
      if (!supportsJson) {
        skipped.push({
          method,
          path: ep.path,
          operationId: ep.operationId,
          reason: `Unsupported request body media type(s): ${ep.requestBody.contentTypes.join(', ')}.`,
        });
        continue;
      }
      if (ep.requestBody.required && options.body === undefined) {
        skipped.push({
          method,
          path: ep.path,
          operationId: ep.operationId,
          reason: 'Missing required request body (provide via --body <json>).',
        });
        continue;
      }
    }

    const qs = queryParams.toString();
    const fullUrl = `${baseUrl}${resolvedPath}${qs ? `?${qs}` : ''}`;

    selected.push({
      method,
      path: ep.path,
      url: fullUrl,
      operationId: ep.operationId,
      tags: ep.tags,
      headers: opHeaders,
      body: method !== 'GET' ? options.body : undefined,
    });
  }

  return {
    specTitle: inspection.title,
    specVersion: inspection.version,
    baseUrl,
    totalDiscovered: inspection.totalEndpoints,
    selected,
    skipped,
  };
}
