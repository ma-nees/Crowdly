import type { HttpMethod } from '../config/schema.js';
import { inspectOpenApiSpec } from './inspector.js';
import { loadOpenApiSpec } from './loader.js';
import { LocalRefResolver } from './ref-resolver.js';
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
  env?: Record<string, string | undefined>;
}

export interface PlannedOperation {
  method: HttpMethod;
  path: string;
  url: string;
  operationId?: string;
  tags: string[];
  headers: Record<string, string>;
  body?: unknown;
  sensitiveQueryParams?: string[];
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

function substituteServerVariables(serverObj: Record<string, unknown>): string {
  const rawUrl = serverObj.url;
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    throw new Error('OpenAPI server entry is missing a valid "url" string.');
  }
  const variables = isPlainObject(serverObj.variables) ? serverObj.variables : {};

  return rawUrl.trim().replace(/\{([^}]+)\}/g, (_match, varName: string) => {
    const def = variables[varName];
    if (isPlainObject(def) && typeof def.default === 'string') {
      return def.default;
    }
    throw new Error(
      `Unresolved server URL variable "{${varName}}" has no default value. Provide an explicit --server <url>.`,
    );
  });
}

function resolveOperationBaseUrl(
  document: Record<string, unknown>,
  pathItem: Record<string, unknown> | undefined,
  operation: Record<string, unknown> | undefined,
  overrideUrl?: string,
): string {
  let candidate: string;
  if (overrideUrl && overrideUrl.trim().length > 0) {
    candidate = overrideUrl.trim();
  } else if (operation && Array.isArray(operation.servers) && operation.servers.length > 0) {
    const first = operation.servers[0];
    if (!isPlainObject(first)) {
      throw new Error('Invalid operation-level server entry. Provide an explicit --server <url>.');
    }
    candidate = substituteServerVariables(first);
  } else if (pathItem && Array.isArray(pathItem.servers) && pathItem.servers.length > 0) {
    const first = pathItem.servers[0];
    if (!isPlainObject(first)) {
      throw new Error('Invalid path-level server entry. Provide an explicit --server <url>.');
    }
    candidate = substituteServerVariables(first);
  } else if (Array.isArray(document.servers) && document.servers.length > 0) {
    const first = document.servers[0];
    if (!isPlainObject(first)) {
      throw new Error('Invalid OpenAPI server entry. Provide an explicit --server <url>.');
    }
    candidate = substituteServerVariables(first);
  } else {
    throw new Error(
      'No server URL found in the OpenAPI specification. Provide one explicitly with --server <url>.',
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error('Resolved server URL is not a valid HTTP/HTTPS URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      `Unsupported server URL protocol "${parsed.protocol}". Only http: and https: are supported.`,
    );
  }
  return candidate.replace(/\/+$/, '');
}

function appendCookie(headers: Record<string, string>, name: string, value: string): void {
  const existingKey = Object.keys(headers).find((k) => k.toLowerCase() === 'cookie');
  const pair = `${name}=${encodeURIComponent(value)}`;
  if (existingKey && headers[existingKey]) {
    headers[existingKey] = `${headers[existingKey]}; ${pair}`;
  } else {
    headers.Cookie = pair;
  }
}

async function applySecurityScheme(
  schemeName: string,
  securitySchemes: Record<string, unknown>,
  resolver: LocalRefResolver,
  headers: Record<string, string>,
  queryParams: URLSearchParams,
  params: Record<string, string>,
  env: Record<string, string | undefined>,
  sensitiveQueryParams: string[],
): Promise<string | null> {
  if (!Object.hasOwn(securitySchemes, schemeName)) {
    return `Referenced security scheme "${schemeName}" is not defined in components.securitySchemes.`;
  }
  const resolved = await resolver.resolve(securitySchemes[schemeName]);
  if (!isPlainObject(resolved)) {
    return `Security scheme "${schemeName}" is invalid.`;
  }
  const type = resolved.type;

  if (type === 'http') {
    const httpScheme = typeof resolved.scheme === 'string' ? resolved.scheme.toLowerCase() : '';
    const hasAuthHeader = Object.keys(headers).some((k) => k.toLowerCase() === 'authorization');
    if (httpScheme === 'bearer') {
      if (hasAuthHeader) return null;
      const token = env.CROWDLY_BEARER_TOKEN;
      if (!token) {
        return `Missing credential for bearer security scheme "${schemeName}" (set CROWDLY_BEARER_TOKEN or pass --header "Authorization: Bearer <token>").`;
      }
      headers.Authorization = `Bearer ${token}`;
      return null;
    }
    if (httpScheme === 'basic') {
      if (hasAuthHeader) return null;
      const basic = env.CROWDLY_BASIC_AUTH;
      if (!basic) {
        return `Missing credential for basic security scheme "${schemeName}" (set CROWDLY_BASIC_AUTH=user:pass or pass --header "Authorization: Basic <encoded>").`;
      }
      const encoded = Buffer.from(basic, 'utf8').toString('base64');
      headers.Authorization = `Basic ${encoded}`;
      return null;
    }
    return `Unsupported HTTP authentication scheme "${httpScheme}" in "${schemeName}".`;
  }

  if (type === 'apiKey') {
    const apiKeyName = typeof resolved.name === 'string' ? resolved.name : '';
    const apiKeyIn = typeof resolved.in === 'string' ? resolved.in : '';
    if (!apiKeyName || !apiKeyIn) {
      return `Invalid apiKey security scheme "${schemeName}" (missing "name" or "in").`;
    }
    const keyVal = params[apiKeyName] ?? env.CROWDLY_API_KEY;
    if (apiKeyIn === 'header') {
      const hasHeader = Object.keys(headers).some(
        (k) => k.toLowerCase() === apiKeyName.toLowerCase(),
      );
      if (hasHeader) return null;
      if (!keyVal) {
        return `Missing API key for header scheme "${schemeName}" (set CROWDLY_API_KEY or pass --header "${apiKeyName}: <key>").`;
      }
      headers[apiKeyName] = keyVal;
      return null;
    }
    if (apiKeyIn === 'query') {
      sensitiveQueryParams.push(apiKeyName);
      if (queryParams.has(apiKeyName)) return null;
      if (!keyVal) {
        return `Missing API key for query scheme "${schemeName}" (set CROWDLY_API_KEY or pass --param ${apiKeyName}=<key>).`;
      }
      queryParams.set(apiKeyName, keyVal);
      return null;
    }
    if (apiKeyIn === 'cookie') {
      if (!keyVal) {
        return `Missing API key for cookie scheme "${schemeName}" (set CROWDLY_API_KEY or pass --param ${apiKeyName}=<key>).`;
      }
      appendCookie(headers, apiKeyName, keyVal);
      return null;
    }
    return `Unsupported apiKey location "${apiKeyIn}" in "${schemeName}".`;
  }

  return `Unsupported security scheme type "${String(type)}" in "${schemeName}".`;
}

/**
 * Converts a local OpenAPI 3.0.x / 3.1.x specification into an executable load-test plan.
 * Never invents missing required parameter values, credentials, or request bodies.
 */
export async function buildOpenApiTestPlan(options: OpenApiPlanOptions): Promise<OpenApiTestPlan> {
  const [{ filePath, baseDir, document }, inspection] = await Promise.all([
    loadOpenApiSpec(options.specPath),
    inspectOpenApiSpec(options.specPath),
  ]);

  const resolver = new LocalRefResolver(document, baseDir, filePath);
  const components = isPlainObject(document.components) ? document.components : {};
  const securitySchemes = isPlainObject(components.securitySchemes)
    ? components.securitySchemes
    : {};

  const pathsObj = isPlainObject(document.paths) ? document.paths : {};
  const rootSecurity = Array.isArray(document.security) ? document.security : undefined;
  let fallbackBaseUrl = '';
  try {
    fallbackBaseUrl = resolveOperationBaseUrl(document, undefined, undefined, options.serverUrl);
  } catch {
    // Allow operations that define their own path-level or operation-level servers
  }
  const suppliedParams = options.params ?? {};
  const baseHeaders = options.headers ?? {};
  const env = options.env ?? process.env;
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
      } else if (param.in === 'cookie') {
        if (provided !== undefined) {
          appendCookie(opHeaders, param.name, provided);
        } else if (param.required) {
          missingReason = `Missing required cookie parameter "${param.name}" (provide via --param ${param.name}=<value>).`;
          break;
        }
      }
    }

    if (missingReason) {
      skipped.push({ method, path: ep.path, operationId: ep.operationId, reason: missingReason });
      continue;
    }

    const rawPathItem = pathsObj[ep.path];
    const pathItemResolved =
      rawPathItem !== undefined ? await resolver.resolve(rawPathItem) : undefined;
    const pathItemObj = isPlainObject(pathItemResolved) ? pathItemResolved : undefined;
    const rawOp = pathItemObj ? pathItemObj[method.toLowerCase()] : undefined;
    const opResolved = rawOp !== undefined ? await resolver.resolve(rawOp) : undefined;
    const opObj = isPlainObject(opResolved) ? opResolved : undefined;

    const opBaseUrl = resolveOperationBaseUrl(document, pathItemObj, opObj, options.serverUrl);
    if (!fallbackBaseUrl) {
      fallbackBaseUrl = opBaseUrl;
    }

    // Apply OpenAPI security requirement alternatives (OR across array items, AND within each object)
    let opSensitiveQueryParams: string[] = [];
    const rawSecurity = opObj && opObj.security !== undefined ? opObj.security : rootSecurity;
    if (Array.isArray(rawSecurity) && rawSecurity.length > 0) {
      let satisfied = false;
      const errors: string[] = [];
      let workingHeaders = { ...opHeaders };
      let workingQuery = new URLSearchParams(queryParams);
      let workingSensitiveParams: string[] = [];

      for (const reqObj of rawSecurity) {
        if (!isPlainObject(reqObj)) {
          errors.push('Invalid security requirement entry (expected an object).');
          continue;
        }
        const schemeNames = Object.keys(reqObj);
        if (schemeNames.length === 0) {
          // Per OpenAPI spec, an empty `{}` security requirement object allows unauthenticated access
          satisfied = true;
          break;
        }
        const candidateHeaders = { ...opHeaders };
        const candidateQuery = new URLSearchParams(queryParams);
        const candidateSensitiveParams: string[] = [];
        let reqErr: string | null = null;

        for (const schemeName of schemeNames) {
          reqErr = await applySecurityScheme(
            schemeName,
            securitySchemes,
            resolver,
            candidateHeaders,
            candidateQuery,
            suppliedParams,
            env,
            candidateSensitiveParams,
          );
          if (reqErr) break;
        }

        if (!reqErr) {
          workingHeaders = candidateHeaders;
          workingQuery = candidateQuery;
          workingSensitiveParams = candidateSensitiveParams;
          satisfied = true;
          break;
        }
        errors.push(reqErr);
      }

      if (!satisfied) {
        skipped.push({
          method,
          path: ep.path,
          operationId: ep.operationId,
          reason: errors.join(' OR '),
        });
        continue;
      }

      opSensitiveQueryParams = workingSensitiveParams;

      for (const k of Object.keys(opHeaders)) {
        delete opHeaders[k];
      }
      Object.assign(opHeaders, workingHeaders);
      for (const key of Array.from(queryParams.keys())) {
        queryParams.delete(key);
      }
      for (const [key, val] of workingQuery.entries()) {
        queryParams.append(key, val);
      }
    }

    let opBody: unknown = method !== 'GET' ? options.body : undefined;
    if (ep.requestBody) {
      const lowerTypes = ep.requestBody.contentTypes.map((ct) => ct.toLowerCase());
      const supportsJson =
        lowerTypes.length === 0 || lowerTypes.some((ct) => ct.includes('application/json'));
      const supportsFormUrlEncoded = lowerTypes.some((ct) =>
        ct.includes('application/x-www-form-urlencoded'),
      );
      const supportsTextPlain = lowerTypes.some((ct) => ct.includes('text/plain'));
      const supportsMultipart = lowerTypes.some((ct) => ct.includes('multipart/form-data'));

      if (!supportsJson && !supportsFormUrlEncoded && !supportsTextPlain && !supportsMultipart) {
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

      if (method !== 'GET' && options.body !== undefined && !supportsJson) {
        const hasContentType = Object.keys(opHeaders).some(
          (k) => k.toLowerCase() === 'content-type',
        );
        if (supportsFormUrlEncoded) {
          if (typeof options.body === 'string') {
            opBody = options.body;
          } else if (isPlainObject(options.body)) {
            const formParams = new URLSearchParams();
            for (const [k, v] of Object.entries(options.body)) {
              if (v === undefined || v === null) continue;
              if (Array.isArray(v)) {
                for (const item of v) {
                  if (item !== undefined && item !== null) {
                    formParams.append(k, String(item));
                  }
                }
              } else {
                formParams.append(k, String(v));
              }
            }
            opBody = formParams.toString();
          }
          if (!hasContentType) {
            opHeaders['Content-Type'] = 'application/x-www-form-urlencoded';
          }
        } else if (supportsMultipart) {
          const fd = new FormData();
          if (isPlainObject(options.body)) {
            for (const [k, v] of Object.entries(options.body)) {
              if (v === undefined || v === null) continue;
              if (Array.isArray(v)) {
                for (const item of v) {
                  if (item !== undefined && item !== null) {
                    fd.append(k, String(item));
                  }
                }
              } else {
                fd.append(k, String(v));
              }
            }
          }
          opBody = fd;
          // Never set a manual Content-Type boundary for multipart/form-data
          for (const k of Object.keys(opHeaders)) {
            if (k.toLowerCase() === 'content-type') delete opHeaders[k];
          }
        } else if (supportsTextPlain) {
          opBody = typeof options.body === 'string' ? options.body : JSON.stringify(options.body);
          if (!hasContentType) {
            opHeaders['Content-Type'] = 'text/plain; charset=utf-8';
          }
        }
      }
    }

    const qs = queryParams.toString();
    const fullUrl = `${opBaseUrl}${resolvedPath}${qs ? `?${qs}` : ''}`;

    selected.push({
      method,
      path: ep.path,
      url: fullUrl,
      operationId: ep.operationId,
      tags: ep.tags,
      headers: opHeaders,
      body: opBody,
      sensitiveQueryParams: opSensitiveQueryParams,
    });
  }

  if (!fallbackBaseUrl && selected.length === 0) {
    // Re-throw clear missing server URL error when no server exists anywhere
    resolveOperationBaseUrl(document, undefined, undefined, options.serverUrl);
  }

  return {
    specTitle: inspection.title,
    specVersion: inspection.version,
    baseUrl: fallbackBaseUrl,
    totalDiscovered: inspection.totalEndpoints,
    selected,
    skipped,
  };
}
