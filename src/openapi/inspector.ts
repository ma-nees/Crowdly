import { loadOpenApiSpec } from './loader.js';
import { LocalRefResolver } from './ref-resolver.js';
import type {
  OpenApiEndpoint,
  OpenApiHttpMethod,
  OpenApiInspectionResult,
  OpenApiParameter,
  OpenApiRequestBody,
} from './types.js';

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace']);

function extractSecurityNames(securityValue: unknown): string[] {
  if (!Array.isArray(securityValue)) {
    return [];
  }
  const names: string[] = [];
  for (const requirement of securityValue) {
    if (requirement !== null && typeof requirement === 'object') {
      for (const key of Object.keys(requirement as Record<string, unknown>)) {
        if (!names.includes(key)) {
          names.push(key);
        }
      }
    }
  }
  return names;
}

function normalizeParameter(raw: unknown): OpenApiParameter | null {
  if (raw === null || typeof raw !== 'object') {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if ('__circularRef' in obj) {
    return null;
  }
  const name = obj.name;
  const location = obj.in;
  if (
    typeof name !== 'string' ||
    (location !== 'path' && location !== 'query' && location !== 'header' && location !== 'cookie')
  ) {
    return null;
  }
  return {
    name,
    in: location,
    required: location === 'path' ? true : Boolean(obj.required),
    description: typeof obj.description === 'string' ? obj.description : undefined,
  };
}

function mergeParameters(
  shared: OpenApiParameter[],
  operation: OpenApiParameter[],
): OpenApiParameter[] {
  const map = new Map<string, OpenApiParameter>();
  for (const p of shared) {
    map.set(`${p.in}:${p.name}`, p);
  }
  for (const p of operation) {
    map.set(`${p.in}:${p.name}`, p);
  }
  return Array.from(map.values());
}

/**
 * Loads, validates, and inspects a local OpenAPI 3.0.x / 3.1.x specification.
 */
export async function inspectOpenApiSpec(specPath: string): Promise<OpenApiInspectionResult> {
  const { filePath, baseDir, document } = await loadOpenApiSpec(specPath);
  const resolver = new LocalRefResolver(document, baseDir, filePath);

  const info = document.info as Record<string, unknown>;
  const title = typeof info.title === 'string' ? info.title : 'Untitled API';
  const version = typeof info.version === 'string' ? info.version : 'unknown';
  const openApiVersion = String(document.openapi);

  const warnings: string[] = [];
  const unsupportedFeatures: string[] = [];

  if (document.webhooks && typeof document.webhooks === 'object') {
    unsupportedFeatures.push('webhooks (OpenAPI 3.1 webhooks are detected but not extracted)');
  }

  const rootSecurity = extractSecurityNames(document.security);
  const pathsObj = document.paths;
  if (pathsObj === null || typeof pathsObj !== 'object' || Array.isArray(pathsObj)) {
    warnings.push('Specification has no "paths" object.');
    return {
      title,
      version,
      openApiVersion,
      totalEndpoints: 0,
      methodBreakdown: {},
      endpoints: [],
      warnings,
      unsupportedFeatures,
    };
  }

  const endpoints: OpenApiEndpoint[] = [];
  const methodBreakdown: Partial<Record<OpenApiHttpMethod, number>> = {};

  for (const [apiPath, rawPathItem] of Object.entries(pathsObj as Record<string, unknown>)) {
    const pathItemResolved = await resolver.resolve(rawPathItem);
    if (
      pathItemResolved === null ||
      typeof pathItemResolved !== 'object' ||
      Array.isArray(pathItemResolved)
    ) {
      continue;
    }

    const pathItem = pathItemResolved as Record<string, unknown>;
    if ('__circularRef' in pathItem) {
      warnings.push(`Circular $ref detected at path "${apiPath}".`);
      continue;
    }

    const sharedParams: OpenApiParameter[] = [];
    if (Array.isArray(pathItem.parameters)) {
      for (const rawParam of pathItem.parameters) {
        const resolvedParam = await resolver.resolve(rawParam);
        const param = normalizeParameter(resolvedParam);
        if (param) {
          sharedParams.push(param);
        } else if (
          resolvedParam !== null &&
          typeof resolvedParam === 'object' &&
          '__circularRef' in resolvedParam
        ) {
          warnings.push(`Circular $ref detected in shared parameters for path "${apiPath}".`);
        }
      }
    }

    for (const [key, rawOperation] of Object.entries(pathItem)) {
      const lowerMethod = key.toLowerCase();
      if (!HTTP_METHODS.has(lowerMethod)) {
        continue;
      }

      const method = lowerMethod.toUpperCase() as OpenApiHttpMethod;
      const opResolved = await resolver.resolve(rawOperation);
      if (opResolved === null || typeof opResolved !== 'object' || Array.isArray(opResolved)) {
        continue;
      }
      const op = opResolved as Record<string, unknown>;
      if ('__circularRef' in op) {
        warnings.push(`Circular $ref detected at ${method} ${apiPath}.`);
        continue;
      }

      const opParams: OpenApiParameter[] = [];
      if (Array.isArray(op.parameters)) {
        for (const rawParam of op.parameters) {
          const resolvedParam = await resolver.resolve(rawParam);
          const param = normalizeParameter(resolvedParam);
          if (param) {
            opParams.push(param);
          } else if (
            resolvedParam !== null &&
            typeof resolvedParam === 'object' &&
            '__circularRef' in resolvedParam
          ) {
            warnings.push(`Circular $ref detected in parameters for ${method} ${apiPath}.`);
          }
        }
      }

      let requestBody: OpenApiRequestBody | undefined;
      if (op.requestBody !== undefined) {
        const resolvedBody = await resolver.resolve(op.requestBody);
        if (
          resolvedBody !== null &&
          typeof resolvedBody === 'object' &&
          !('__circularRef' in resolvedBody)
        ) {
          const bodyObj = resolvedBody as Record<string, unknown>;
          const contentTypes =
            bodyObj.content !== null &&
            typeof bodyObj.content === 'object' &&
            !Array.isArray(bodyObj.content)
              ? Object.keys(bodyObj.content as Record<string, unknown>)
              : [];
          requestBody = {
            required: Boolean(bodyObj.required),
            contentTypes,
            description: typeof bodyObj.description === 'string' ? bodyObj.description : undefined,
          };
        }
      }

      const responses =
        op.responses !== null && typeof op.responses === 'object' && !Array.isArray(op.responses)
          ? Object.keys(op.responses as Record<string, unknown>)
          : [];

      const summary = typeof op.summary === 'string' ? op.summary : undefined;
      const description = typeof op.description === 'string' ? op.description : undefined;
      const operationId = typeof op.operationId === 'string' ? op.operationId : undefined;
      const tags = Array.isArray(op.tags)
        ? op.tags.filter((t): t is string => typeof t === 'string')
        : [];

      // Per OpenAPI spec, an explicit empty array `security: []` clears inherited root security
      const security = op.security !== undefined ? extractSecurityNames(op.security) : rootSecurity;

      if (!summary) {
        warnings.push(`${method} ${apiPath} is missing a summary.`);
      }
      if (!operationId) {
        warnings.push(`${method} ${apiPath} is missing an operationId.`);
      }
      if (responses.length === 0) {
        warnings.push(`${method} ${apiPath} has no documented responses.`);
      }

      methodBreakdown[method] = (methodBreakdown[method] ?? 0) + 1;
      endpoints.push({
        method,
        path: apiPath,
        operationId,
        summary,
        description,
        tags,
        parameters: mergeParameters(sharedParams, opParams),
        requestBody,
        responses,
        security,
      });
    }
  }

  if (endpoints.length === 0) {
    warnings.push('No API endpoints found in specification.');
  }

  return {
    title,
    version,
    openApiVersion,
    totalEndpoints: endpoints.length,
    methodBreakdown,
    endpoints,
    warnings,
    unsupportedFeatures,
  };
}
