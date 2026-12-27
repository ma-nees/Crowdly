export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const VALID_PARAM_LOCATIONS = new Set(['path', 'query', 'header', 'cookie']);
const VALID_STATUS_CODE = /^(default|[1-5]XX|[1-5]\d{2})$/;

function throwValidationError(filePath: string, pointer: string, message: string): never {
  throw new Error(`OpenAPI validation error in "${filePath}" at ${pointer}: ${message}`);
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
          `${pointer}/${i}/${scheme}`,
          'Security requirement scopes must be an array of strings.',
        );
      }
    }
  }
}

export function validateRootStructure(doc: Record<string, unknown>, filePath: string): void {
  if (doc.servers !== undefined) {
    if (!Array.isArray(doc.servers)) {
      throwValidationError(filePath, '#/servers', '"servers" must be an array.');
    }
    for (let i = 0; i < doc.servers.length; i += 1) {
      const server = doc.servers[i];
      if (!isPlainObject(server) || typeof server.url !== 'string' || server.url.trim() === '') {
        throwValidationError(
          filePath,
          `#/servers/${i}`,
          'Each server entry must be an object with a non-empty string "url".',
        );
      }
    }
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
      `#/paths/${apiPath}`,
      `Path key "${apiPath}" must start with "/".`,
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
  for (const field of ['operationId', 'summary', 'description'] as const) {
    if (op[field] !== undefined && typeof op[field] !== 'string') {
      throwValidationError(
        filePath,
        `${pointer}/${field}`,
        `Operation "${field}" must be a string.`,
      );
    }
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
        `${pointer}/content/${mediaType}`,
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
  if (!isPlainObject(raw)) {
    throwValidationError(filePath, pointer, 'Operation "responses" must be an object.');
  }
  for (const statusCode of Object.keys(raw)) {
    if (!VALID_STATUS_CODE.test(statusCode)) {
      throwValidationError(
        filePath,
        `${pointer}/${statusCode}`,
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
