import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';

/**
 * Returns true for any URI-based scheme (http:, https:, ftp:, file:, data:, s3:, etc.)
 * or protocol-relative reference (//host/path), excluding Windows drive-letter paths.
 */
export function isRemoteRef(ref: string): boolean {
  const trimmed = ref.trim();
  if (trimmed.startsWith('//')) {
    return true;
  }
  if (/^[a-zA-Z]:[\\/]/.test(trimmed)) {
    return false;
  }
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
}

/**
 * Resolves a JSON Pointer (e.g., "#/components/parameters/Limit") against a document object.
 */
function resolveJsonPointer(doc: Record<string, unknown>, pointer: string): unknown {
  const parts = pointer
    .replace(/^#\//, '')
    .split('/')
    .map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'));

  let current: unknown = doc;
  for (const part of parts) {
    if (current === null || typeof current !== 'object') {
      throw new Error(`Unresolved JSON pointer reference: "${pointer}"`);
    }
    if (Array.isArray(current)) {
      if (!/^(0|[1-9]\d*)$/.test(part)) {
        throw new Error(`Unresolved JSON pointer reference: "${pointer}"`);
      }
      const index = Number(part);
      if (index >= current.length) {
        throw new Error(`Unresolved JSON pointer reference: "${pointer}"`);
      }
      current = current[index];
      continue;
    }
    if (!Object.hasOwn(current, part)) {
      throw new Error(`Unresolved JSON pointer reference: "${pointer}"`);
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function assertLexicalWithinBaseDir(baseDir: string, candidatePath: string): void {
  const rel = path.relative(baseDir, candidatePath);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(
      `Unsafe local $ref path traversal detected: "${candidatePath}" escapes base directory "${baseDir}".`,
    );
  }
}

export class LocalRefResolver {
  private readonly fileCache = new Map<string, Record<string, unknown>>();
  private realBaseDir: string | null = null;

  constructor(
    private readonly rootDoc: Record<string, unknown>,
    private readonly baseDir: string,
    private readonly rootFilePath: string,
  ) {
    this.fileCache.set(path.resolve(rootFilePath), rootDoc);
  }

  private async getRealBaseDir(): Promise<string> {
    if (this.realBaseDir === null) {
      this.realBaseDir = await realpath(this.baseDir);
    }
    return this.realBaseDir;
  }

  private async assertRealPathWithinBaseDir(candidatePath: string): Promise<string> {
    const resolved = path.resolve(candidatePath);
    assertLexicalWithinBaseDir(this.baseDir, resolved);

    const realBase = await this.getRealBaseDir();
    let realTarget: string;
    try {
      realTarget = await realpath(resolved);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Unable to resolve local $ref file "${resolved}": ${msg}`, { cause: err });
    }

    const rel = path.relative(realBase, realTarget);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error(
        `Unsafe local $ref symlink/path escape detected: "${resolved}" resolves outside base directory "${realBase}".`,
      );
    }

    return realTarget;
  }

  private async loadLocalDoc(targetFile: string): Promise<{
    realPath: string;
    doc: Record<string, unknown>;
  }> {
    const realPath = await this.assertRealPathWithinBaseDir(targetFile);

    const cached = this.fileCache.get(realPath);
    if (cached) {
      return { realPath, doc: cached };
    }

    const raw = await readFile(realPath, 'utf8');
    const ext = path.extname(realPath).toLowerCase();
    let parsed: unknown;
    try {
      parsed = ext === '.json' ? JSON.parse(raw) : parseYaml(raw, { maxAliasCount: 50 });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`Failed to parse referenced OpenAPI file "${realPath}": ${msg}`, {
        cause: err,
      });
    }

    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`Referenced file "${realPath}" does not contain a valid OpenAPI object.`);
    }

    const doc = parsed as Record<string, unknown>;
    this.fileCache.set(realPath, doc);
    return { realPath, doc };
  }

  /**
   * Resolves local `$ref` objects safely, rejecting remote URI schemes, protocol-relative URLs,
   * lexical path traversal, and symlink escapes outside the base directory, while guarding
   * against circular references.
   */
  async resolve<T = unknown>(
    value: T,
    currentFile = this.rootFilePath,
    visited = new Set<string>(),
  ): Promise<T> {
    if (value === null || typeof value !== 'object' || !('$ref' in value)) {
      return value;
    }

    const ref = (value as Record<string, unknown>).$ref;
    if (typeof ref !== 'string' || ref.trim().length === 0) {
      const kind = ref === null ? 'null' : Array.isArray(ref) ? 'array' : typeof ref;
      throw new Error(`Invalid $ref value (${kind}): "$ref" must be a non-empty string.`);
    }

    if (isRemoteRef(ref)) {
      throw new Error(
        `Remote or unsupported URI $ref "${ref}" is not allowed. Crowdly only resolves local specification references.`,
      );
    }

    const hashIndex = ref.indexOf('#');
    const filePart = hashIndex === -1 ? ref : ref.slice(0, hashIndex);
    const pointerPart = hashIndex === -1 ? '' : ref.slice(hashIndex);

    let targetFile = path.resolve(currentFile);
    let targetDoc = this.fileCache.get(path.resolve(currentFile)) ?? this.rootDoc;

    if (filePart.length > 0) {
      const candidate = path.resolve(path.dirname(currentFile), filePart);
      const loaded = await this.loadLocalDoc(candidate);
      targetFile = loaded.realPath;
      targetDoc = loaded.doc;
    } else {
      assertLexicalWithinBaseDir(this.baseDir, targetFile);
    }

    const refKey = `${targetFile}${pointerPart}`;
    if (visited.has(refKey)) {
      return { __circularRef: ref } as unknown as T;
    }

    const nextVisited = new Set(visited);
    nextVisited.add(refKey);

    const resolvedValue =
      pointerPart.length > 1 ? resolveJsonPointer(targetDoc, pointerPart) : targetDoc;

    return this.resolve(resolvedValue as T, targetFile, nextVisited);
  }
}
