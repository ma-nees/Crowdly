import { loadOpenApiSpec } from './loader.js';
import { LocalRefResolver } from './ref-resolver.js';
import type {
  OpenApiEndpoint,
  OpenApiHttpMethod,
  OpenApiInspectionResult,
  OpenApiParameter,
  OpenApiRequestBody,
} from './types.js';
import {
  assertNoDuplicateParameters,
  isPlainObject,
  validateOperationFields,
  validateParameterObject,
  validatePathKey,
  validateRequestBodyObject,
  validateResponseObject,
  validateResponsesMap,
} from './validator.js';

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options', 'trace']);

function extractSecurityNames(securityValue: unknown): string[] {
  if (!Array.isArray(securityValue)) {
    return [];
  }
  const names: string[] = [];
  for (const requirement of securityValue) {
    if (isPlainObject(requirement)) {
      for (const key of Object.keys(requirement)) {
        if (!names.includes(key)) {
          names.push(key);
        }
      }
    }
  }
  return names;
}

function toParameter(validated: Record<string, unknown>): OpenApiParameter {
  return {
    name: validated.name as string,
    in: validated.in as OpenApiParameter['in'],
    required: validated.in === 'path' ? true : Boolean(validated.required),
    description: typeof validated.description === 'string' ? validated.description : undefined,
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
 * Loads, structurally validates, and inspects a local OpenAPI 3.0.x / 3.1.x specification.
 */
export async function inspectOpenApiSpec(specPath: string): Promise<OpenApiInspectionResult> {
  const { filePath, baseDir, document } = await loadOpenApiSpec(specPath);
  const resolver = new LocalRefResolver(document, baseDir, filePath);

  const info = document.info as Record<string, unknown>;
  const title = info.title as string;
  const version = info.version as string;
  const openApiVersion = String(document.openapi);

  const warnings: string[] = [];
  const unsupportedFeatures: string[] = [];

  if (document.webhooks && isPlainObject(document.webhooks)) {
    unsupportedFeatures.push('webhooks (OpenAPI 3.1 webhooks are detected but not extracted)');
  }

  const rootSecurity = extractSecurityNames(document.security);
  const pathsObj = document.paths;
  if (pathsObj === undefined) {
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
    validatePathKey(apiPath, filePath);

    const pathItemResolved = await resolver.resolve(rawPathItem);
    if (!isPlainObject(pathItemResolved)) {
      throw new Error(
        `OpenAPI validation error in "${filePath}" at #/paths/${apiPath}: Path item must be an object.`,
      );
    }

    if ('__circularRef' in pathItemResolved) {
      warnings.push(`Circular $ref detected at path "${apiPath}".`);
      continue;
    }

    const sharedParams: OpenApiParameter[] = [];
    if (pathItemResolved.parameters !== undefined) {
      if (!Array.isArray(pathItemResolved.parameters)) {
        throw new Error(
          `OpenAPI validation error in "${filePath}" at #/paths/${apiPath}/parameters: Must be an array.`,
        );
      }
      for (let i = 0; i < pathItemResolved.parameters.length; i += 1) {
        const resolvedParam = await resolver.resolve(pathItemResolved.parameters[i]);
        if (isPlainObject(resolvedParam) && '__circularRef' in resolvedParam) {
          warnings.push(`Circular $ref detected in shared parameters for path "${apiPath}".`);
          continue;
        }
        const validated = validateParameterObject(
          resolvedParam,
          filePath,
          `#/paths/${apiPath}/parameters/${i}`,
        );
        sharedParams.push(toParameter(validated));
      }
      assertNoDuplicateParameters(sharedParams, filePath, `#/paths/${apiPath}/parameters`);
    }

    for (const [key, rawOperation] of Object.entries(pathItemResolved)) {
      const lowerMethod = key.toLowerCase();
      if (!HTTP_METHODS.has(lowerMethod)) {
        continue;
      }

      const method = lowerMethod.toUpperCase() as OpenApiHttpMethod;
      const opPointer = `#/paths/${apiPath}/${lowerMethod}`;
      const opResolved = await resolver.resolve(rawOperation);

      if (!isPlainObject(opResolved)) {
        throw new Error(
          `OpenAPI validation error in "${filePath}" at ${opPointer}: Operation must be an object.`,
        );
      }
      if ('__circularRef' in opResolved) {
        warnings.push(`Circular $ref detected at ${method} ${apiPath}.`);
        continue;
      }

      validateOperationFields(opResolved, filePath, opPointer);

      const opParams: OpenApiParameter[] = [];
      if (Array.isArray(opResolved.parameters)) {
        for (let i = 0; i < opResolved.parameters.length; i += 1) {
          const resolvedParam = await resolver.resolve(opResolved.parameters[i]);
          if (isPlainObject(resolvedParam) && '__circularRef' in resolvedParam) {
            warnings.push(`Circular $ref detected in parameters for ${method} ${apiPath}.`);
            continue;
          }
          const validated = validateParameterObject(
            resolvedParam,
            filePath,
            `${opPointer}/parameters/${i}`,
          );
          opParams.push(toParameter(validated));
        }
        assertNoDuplicateParameters(opParams, filePath, `${opPointer}/parameters`);
      }

      let requestBody: OpenApiRequestBody | undefined;
      if (opResolved.requestBody !== undefined) {
        const resolvedBody = await resolver.resolve(opResolved.requestBody);
        if (isPlainObject(resolvedBody) && '__circularRef' in resolvedBody) {
          warnings.push(`Circular $ref detected in requestBody for ${method} ${apiPath}.`);
        } else {
          const bodyObj = validateRequestBodyObject(
            resolvedBody,
            filePath,
            `${opPointer}/requestBody`,
          );
          const contentTypes = Object.keys(bodyObj.content as Record<string, unknown>);
          requestBody = {
            required: Boolean(bodyObj.required),
            contentTypes,
            description: typeof bodyObj.description === 'string' ? bodyObj.description : undefined,
          };
        }
      }

      const responses: string[] = [];
      if (opResolved.responses !== undefined) {
        const responsesMap = validateResponsesMap(
          opResolved.responses,
          filePath,
          `${opPointer}/responses`,
        );
        for (const [statusCode, rawResp] of Object.entries(responsesMap)) {
          const resolvedResp = await resolver.resolve(rawResp);
          if (isPlainObject(resolvedResp) && '__circularRef' in resolvedResp) {
            warnings.push(
              `Circular $ref detected in response "${statusCode}" for ${method} ${apiPath}.`,
            );
            continue;
          }
          validateResponseObject(resolvedResp, filePath, `${opPointer}/responses/${statusCode}`);
          responses.push(statusCode);
        }
      }

      const summary = typeof opResolved.summary === 'string' ? opResolved.summary : undefined;
      const description =
        typeof opResolved.description === 'string' ? opResolved.description : undefined;
      const operationId =
        typeof opResolved.operationId === 'string' ? opResolved.operationId : undefined;
      const tags = Array.isArray(opResolved.tags) ? (opResolved.tags as string[]) : [];

      // Per OpenAPI spec, an explicit empty array `security: []` clears inherited root security
      const security =
        opResolved.security !== undefined
          ? extractSecurityNames(opResolved.security)
          : rootSecurity;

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
