export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Escapes a single JSON Pointer token per RFC 6901: `~` -> `~0`, `/` -> `~1`.
 */
export function escapeJsonPointer(segment: string): string {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

/**
 * Joins a base JSON Pointer (e.g. "#/paths") with an escaped child segment.
 */
export function joinJsonPointer(base: string, segment: string): string {
  return `${base}/${escapeJsonPointer(segment)}`;
}

const VALID_PARAM_LOCATIONS = new Set(['path', 'query', 'header', 'cookie']);
const VALID_STATUS_CODE = /^(default|[1-5]XX|[1-5]\d{2})$/;

export const ALLOWED_PATH_ITEM_FIELDS = new Set([
  '$ref',
  'summary',
  'description',
  'servers',
  'parameters',
  'get',
  'put',
  'post',
  'delete',
  'options',
  'head',
  'patch',
  'trace',
]);

export const ALLOWED_OPERATION_FIELDS = new Set([
  'tags',
  'summary',
  'description',
  'externalDocs',
  'operationId',
  'parameters',
  'requestBody',
  'responses',
  'callbacks',
  'deprecated',
  'security',
  'servers',
]);

function throwValidationError(filePath: string, pointer: string, message: string): never {
  throw new Error(`OpenAPI validation error in "${filePath}" at ${pointer}: ${message}`);
}

export function validateServersArray(value: unknown, filePath: string, pointer: string): void {
  if (!Array.isArray(value)) {
    throwValidationError(filePath, pointer, '"servers" must be an array.');
  }
  for (let i = 0; i < value.length; i += 1) {
    const server = value[i];
    if (!isPlainObject(server) || typeof server.url !== 'string' || server.url.trim() === '') {
      throwValidationError(
        filePath,
        `${pointer}/${i}`,
        'Each server entry must be an object with a non-empty string "url".',
      );
    }
  }
}

export function validateExternalDocs(value: unknown, filePath: string, pointer: string): void {
  if (!isPlainObject(value)) {
    throwValidationError(filePath, pointer, '"externalDocs" must be an object.');
  }
  if (typeof value.url !== 'string' || value.url.trim() === '') {
    throwValidationError(
      filePath,
      `${pointer}/url`,
      'externalDocs "url" must be a non-empty string.',
    );
  }
  if (value.description !== undefined && typeof value.description !== 'string') {
    throwValidationError(
      filePath,
      `${pointer}/description`,
      'externalDocs "description" must be a string.',
    );
  }
}

export function validateSecurityArray(value: unknown, filePath: string, pointer: string): void {
  if (!Array.isArray(value)) {
    throwValidationError(filePath, pointer, '"security" must be an array.');
  }
  for (let i = 0; i < value.length; i += 1) {
    const req = value[i];
    if (!isPlainObject(req)) {
      throwValidationError(filePath, `${pointer}/${i}`, 'Security requirement must be an object.');
    }
    for (const [scheme, scopes] of Object.entries(req)) {
      if (!Array.isArray(scopes) || !scopes.every((s) => typeof s === 'string')) {
        throwValidationError(
          filePath,
          joinJsonPointer(`${pointer}/${i}`, scheme),
          'Security requirement scopes must be an array of strings.',
        );
      }
    }
  }
}

export function validateRootStructure(doc: Record<string, unknown>, filePath: string): void {
  if (doc.servers !== undefined) {
    validateServersArray(doc.servers, filePath, '#/servers');
  }

  if (doc.tags !== undefined) {
    if (!Array.isArray(doc.tags)) {
      throwValidationError(filePath, '#/tags', '"tags" must be an array.');
    }
    for (let i = 0; i < doc.tags.length; i += 1) {
      const tag = doc.tags[i];
      if (!isPlainObject(tag) || typeof tag.name !== 'string' || tag.name.trim() === '') {
        throwValidationError(
          filePath,
          `#/tags/${i}`,
          'Each tag entry must be an object with a non-empty string "name".',
        );
      }
    }
  }

  if (doc.security !== undefined) {
    validateSecurityArray(doc.security, filePath, '#/security');
  }
}

export function validatePathKey(apiPath: string, filePath: string): void {
  if (!apiPath.startsWith('/')) {
    throwValidationError(
      filePath,
      joinJsonPointer('#/paths', apiPath),
      `Path key "${apiPath}" must start with "/".`,
    );
  }
}

export function validatePathItemFields(
  pathItem: Record<string, unknown>,
  filePath: string,
  pointer: string,
): void {
  for (const key of Object.keys(pathItem)) {
    if (!ALLOWED_PATH_ITEM_FIELDS.has(key) && !key.startsWith('x-')) {
      throwValidationError(
        filePath,
        joinJsonPointer(pointer, key),
        `Unknown Path Item field "${key}". Only standard OpenAPI Path Item fields and "x-" extensions are allowed.`,
      );
    }
  }
  for (const field of ['summary', 'description'] as const) {
    if (pathItem[field] !== undefined && typeof pathItem[field] !== 'string') {
      throwValidationError(
        filePath,
        `${pointer}/${field}`,
        `Path Item "${field}" must be a string.`,
      );
    }
  }
  if (pathItem.servers !== undefined) {
    validateServersArray(pathItem.servers, filePath, `${pointer}/servers`);
  }
  if (pathItem.parameters !== undefined && !Array.isArray(pathItem.parameters)) {
    throwValidationError(
      filePath,
      `${pointer}/parameters`,
      'Path Item "parameters" must be an array.',
    );
  }
}

export function validateParameterObject(
  raw: unknown,
  filePath: string,
  pointer: string,
): Record<string, unknown> {
  if (!isPlainObject(raw)) {
    throwValidationError(filePath, pointer, 'Parameter must be an object.');
  }
  if (typeof raw.name !== 'string' || raw.name.trim() === '') {
    throwValidationError(
      filePath,
      `${pointer}/name`,
      'Parameter "name" must be a non-empty string.',
    );
  }
  if (typeof raw.in !== 'string' || !VALID_PARAM_LOCATIONS.has(raw.in)) {
    throwValidationError(
      filePath,
      `${pointer}/in`,
      'Parameter "in" must be one of: path, query, header, cookie.',
    );
  }
  if (raw.required !== undefined && typeof raw.required !== 'boolean') {
    throwValidationError(
      filePath,
      `${pointer}/required`,
      'Parameter "required" must be a boolean.',
    );
  }
  if (raw.in === 'path' && raw.required !== true) {
    throwValidationError(
      filePath,
      `${pointer}/required`,
      `Path parameter "${raw.name}" must have "required: true".`,
    );
  }
  if (raw.description !== undefined && typeof raw.description !== 'string') {
    throwValidationError(
      filePath,
      `${pointer}/description`,
      'Parameter "description" must be a string.',
    );
  }
  return raw;
}

export function assertNoDuplicateParameters(
  params: Array<{ name: string; in: string }>,
  filePath: string,
  pointer: string,
): void {
  const seen = new Set<string>();
  for (let i = 0; i < params.length; i += 1) {
    const p = params[i];
    if (!p) continue;
    const key = `${p.in}:${p.name}`;
    if (seen.has(key)) {
      throwValidationError(
        filePath,
        `${pointer}/${i}`,
        `Duplicate parameter "${p.name}" in "${p.in}".`,
      );
    }
    seen.add(key);
  }
}

export function validateOperationFields(
  op: Record<string, unknown>,
  filePath: string,
  pointer: string,
): void {
  for (const key of Object.keys(op)) {
    if (!ALLOWED_OPERATION_FIELDS.has(key) && !key.startsWith('x-')) {
      throwValidationError(
        filePath,
        joinJsonPointer(pointer, key),
        `Unknown operation field "${key}". Only standard OpenAPI operation fields and "x-" extensions are allowed.`,
      );
    }
  }
  for (const field of ['operationId', 'summary', 'description'] as const) {
    if (op[field] !== undefined && typeof op[field] !== 'string') {
      throwValidationError(
        filePath,
        `${pointer}/${field}`,
        `Operation "${field}" must be a string.`,
      );
    }
  }
  if (op.deprecated !== undefined && typeof op.deprecated !== 'boolean') {
    throwValidationError(
      filePath,
      `${pointer}/deprecated`,
      'Operation "deprecated" must be a boolean.',
    );
  }
  if (op.tags !== undefined) {
    if (!Array.isArray(op.tags) || !op.tags.every((t) => typeof t === 'string')) {
      throwValidationError(
        filePath,
        `${pointer}/tags`,
        'Operation "tags" must be an array of strings.',
      );
    }
  }
  if (op.security !== undefined) {
    validateSecurityArray(op.security, filePath, `${pointer}/security`);
  }
  if (op.servers !== undefined) {
    validateServersArray(op.servers, filePath, `${pointer}/servers`);
  }
  if (op.externalDocs !== undefined) {
    validateExternalDocs(op.externalDocs, filePath, `${pointer}/externalDocs`);
  }
  if (op.callbacks !== undefined && !isPlainObject(op.callbacks)) {
    throwValidationError(
      filePath,
      `${pointer}/callbacks`,
      'Operation "callbacks" must be an object.',
    );
  }
  if (op.servers !== undefined) {
    validateServersArray(op.servers, filePath, `${pointer}/servers`);
  }
  if (op.externalDocs !== undefined) {
    validateExternalDocs(op.externalDocs, filePath, `${pointer}/externalDocs`);
  }
  if (op.callbacks !== undefined && !isPlainObject(op.callbacks)) {
    throwValidationError(filePath, `${pointer}/callbacks`, 'Operation "callbacks" must be an object.');
  }
  if (op.parameters !== undefined && !Array.isArray(op.parameters)) {
    throwValidationError(
      filePath,
      `${pointer}/parameters`,
      'Operation "parameters" must be an array.',
    );
  }
}

export function validateRequestBodyObject(
  raw: unknown,
  filePath: string,
  pointer: string,
): Record<string, unknown> {
  if (!isPlainObject(raw)) {
    throwValidationError(filePath, pointer, '"requestBody" must be an object.');
  }
  if (raw.required !== undefined && typeof raw.required !== 'boolean') {
    throwValidationError(
      filePath,
      `${pointer}/required`,
      'requestBody "required" must be a boolean.',
    );
  }
  if (raw.description !== undefined && typeof raw.description !== 'string') {
    throwValidationError(
      filePath,
      `${pointer}/description`,
      'requestBody "description" must be a string.',
    );
  }
  if (!isPlainObject(raw.content)) {
    throwValidationError(
      filePath,
      `${pointer}/content`,
      'requestBody must define a "content" object map.',
    );
  }
  for (const [mediaType, mediaObj] of Object.entries(raw.content)) {
    if (!isPlainObject(mediaObj)) {
      throwValidationError(
        filePath,
        joinJsonPointer(`${pointer}/content`, mediaType),
        `Media type "${mediaType}" must be an object.`,
      );
    }
  }
  return raw;
}

export function validateResponsesMap(
  raw: unknown,
  filePath: string,
  pointer: string,
): Record<string, unknown> {
  if (raw === undefined || raw === null) {
    throwValidationError(filePath, pointer, 'Operation must define a required "responses" object.');
  }
  if (!isPlainObject(raw)) {
    throwValidationError(filePath, pointer, 'Operation "responses" must be an object.');
  }
  const keys = Object.keys(raw);
  if (keys.length === 0) {
    throwValidationError(filePath, pointer, 'Operation "responses" must not be empty.');
  }
  for (const statusCode of keys) {
    if (!VALID_STATUS_CODE.test(statusCode)) {
      throwValidationError(
        filePath,
        joinJsonPointer(pointer, statusCode),
        `Invalid response status code "${statusCode}". Expected "default", 1XX-5XX, or a 3-digit HTTP status code.`,
      );
    }
  }
  return raw;
}

export function validateResponseObject(raw: unknown, filePath: string, pointer: string): void {
  if (!isPlainObject(raw)) {
    throwValidationError(filePath, pointer, 'Response entry must be an object.');
  }
  if (typeof raw.description !== 'string') {
    throwValidationError(
      filePath,
      `${pointer}/description`,
      'Response entry must include a string "description".',
    );
  }
}
