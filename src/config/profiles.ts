import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import { CrowdlyConfigFileSchema, type CrowdlyConfigFile } from './file-schema.js';
import { formatConfigValidationError, redactConfigFile } from './loader.js';

const PROFILE_NAME_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

export function getProfilesDir(): string {
  return process.env.CROWDLY_PROFILES_DIR
    ? path.resolve(process.env.CROWDLY_PROFILES_DIR)
    : path.join(homedir(), '.crowdly', 'profiles');
}

export function validateProfileName(name: string): string {
  const trimmed = name.trim();
  if (!PROFILE_NAME_REGEX.test(trimmed) || trimmed.includes('..')) {
    throw new Error(
      `Invalid profile name "${name}". Use 1-64 alphanumeric, dot, underscore, or hyphen characters.`,
    );
  }
  return trimmed;
}

export function getProfilePath(name: string, profilesDir = getProfilesDir()): string {
  const safeName = validateProfileName(name);
  return path.join(profilesDir, `${safeName}.json`);
}

export async function saveProfile(
  name: string,
  config: CrowdlyConfigFile,
  options?: { force?: boolean; profilesDir?: string; includeSecrets?: boolean },
): Promise<{ filePath: string; config: CrowdlyConfigFile }> {
  const dir = options?.profilesDir ?? getProfilesDir();
  const filePath = getProfilePath(name, dir);

  if (existsSync(filePath) && !options?.force) {
    throw new Error(`Profile "${name}" already exists. Pass --force to overwrite it.`);
  }

  const validated = CrowdlyConfigFileSchema.safeParse(config);
  if (!validated.success) {
    throw new Error(`Profile validation failed:\n${formatConfigValidationError(validated.error)}`);
  }

  const toSave = options?.includeSecrets ? validated.data : redactConfigFile(validated.data);
  await mkdir(dir, { recursive: true });
  const tempPath = `${filePath}.tmp-${randomUUID().slice(0, 8)}`;
  await writeFile(tempPath, `${JSON.stringify(toSave, null, 2)}\n`, 'utf8');
  await rename(tempPath, filePath);

  return { filePath, config: toSave };
}

export async function loadProfile(
  name: string,
  profilesDir = getProfilesDir(),
): Promise<{ filePath: string; config: CrowdlyConfigFile }> {
  const filePath = getProfilePath(name, profilesDir);
  if (!existsSync(filePath)) {
    throw new Error(`Profile "${name}" not found at "${filePath}".`);
  }

  const raw = await readFile(filePath, 'utf8');
  const parsed: unknown = JSON.parse(raw);
  const validated = CrowdlyConfigFileSchema.safeParse(parsed);
  if (!validated.success) {
    throw new Error(
      `Profile "${name}" is invalid:\n${formatConfigValidationError(validated.error)}`,
    );
  }
  return { filePath, config: validated.data };
}

export async function listProfiles(
  profilesDir = getProfilesDir(),
): Promise<Array<{ name: string; targetUrl: string; mode: string }>> {
  if (!existsSync(profilesDir)) {
    return [];
  }
  const files = await readdir(profilesDir);
  const out: Array<{ name: string; targetUrl: string; mode: string }> = [];
  for (const f of files.sort()) {
    if (!f.endsWith('.json')) continue;
    const name = f.slice(0, -5);
    try {
      const { config } = await loadProfile(name, profilesDir);
      out.push({ name, targetUrl: config.target.url, mode: config.load.mode });
    } catch {
      // Skip corrupted profile files when listing
    }
  }
  return out;
}

export async function deleteProfile(name: string, profilesDir = getProfilesDir()): Promise<string> {
  const filePath = getProfilePath(name, profilesDir);
  if (!existsSync(filePath)) {
    throw new Error(`Profile "${name}" not found.`);
  }
  await rm(filePath);
  return filePath;
}
