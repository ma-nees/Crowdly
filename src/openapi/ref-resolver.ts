import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parse as parseYaml } from 'yaml';

export function isRemoteRef(ref: string): boolean {
  return /^(https?:|ftp:|file:|\/\/)/i.test(ref.trim());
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
    if (current === null || typeof current !== 'object' || !(part in current)) {
      throw new Error(`Unresolved JSON pointer reference: "${pointer}"`);
    }
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

/**
 * Checks whether `candidatePath` stays within `baseDir` to prevent path traversal.
 */
function assertWithinBaseDir(baseDir: string, candidatePath: string): void {
  const rel = path.relative(baseDir, candidatePath);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(
      `Unsafe local $ref path traversal detected: "${candidatePath}" escapes base directory "${baseDir}".`,
    );
  }
}

export class LocalRefResolver {
  private readonly fileCache = new Map<string, Record<string, unknown>>();

  constructor(
    private readonly rootDoc: Record<string, unknown>,
    private readonly baseDir: string,
    private readonly rootFilePath: string,
  ) {
    this.fileCache.set(path.resolve(rootFilePath), rootDoc);
  }

  private async loadLocalDoc(targetFile: string): Promise<Record<string, unknown>> {
    const resolved = path.resolve(targetFile);
    assertWithinBaseDir(this.baseDir, resolved);

    const cached = this.fileCache.get(resolved);
    if (cached) {
      return cached;
    }

    const raw = await readFile(resolved, 'utf8');
    const ext = path.extname(resolved).toLowerCase();
    const parsed: unknown =
      ext === '.json' ? JSON.parse(raw) : parseYaml(raw, { maxAliasCount: 50 });

    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`Referenced file "${resolved}" does not contain a valid OpenAPI object.`);
    }

    const doc = parsed as Record<string, unknown>;
    this.fileCache.set(resolved, doc);
    return doc;
  }

  /**
   * Resolves local `$ref` objects safely, rejecting remote refs and path traversal,
   * and guarding against circular references.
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
    if (typeof ref !== 'string') {
      return value;
    }

    if (isRemoteRef(ref)) {
      throw new Error(
        `Remote $ref "${ref}" is not supported. Crowdly only resolves local specification references.`,
      );
    }

    const hashIndex = ref.indexOf('#');
    const filePart = hashIndex === -1 ? ref : ref.slice(0, hashIndex);
    const pointerPart = hashIndex === -1 ? '' : ref.slice(hashIndex);

    const targetFile =
      filePart.length > 0 ? path.resolve(path.dirname(currentFile), filePart) : currentFile;
    assertWithinBaseDir(this.baseDir, targetFile);

    const refKey = `${targetFile}${pointerPart}`;
    if (visited.has(refKey)) {
      return { __circularRef: ref } as unknown as T;
    }

    const nextVisited = new Set(visited);
    nextVisited.add(refKey);

    const targetDoc =
      filePart.length > 0
        ? await this.loadLocalDoc(targetFile)
        : (this.fileCache.get(path.resolve(currentFile)) ?? this.rootDoc);
    const resolvedValue =
      pointerPart.length > 1 ? resolveJsonPointer(targetDoc, pointerPart) : targetDoc;

    return this.resolve(resolvedValue as T, targetFile, nextVisited);
  }
}
