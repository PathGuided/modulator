import { readFileSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { checkStoreFile, parseConfigText } from '../packs/local-files.mjs';
import { checkBundle, contextOf } from '../core/model-profiles.mjs';
import { MAX_USER_CONFIG_BYTES, passesThrough, userConfigPath } from './user-config.mjs';

function readInternalModelProfilesSetting(checkout, env) {
  const configPath = userConfigPath(env);
  if (!configPath) return null;
  try {
    const stat = statSync(configPath, { throwIfNoEntry: false });
    if (!stat || !stat.isFile() || stat.size > MAX_USER_CONFIG_BYTES) return null;
    if (checkout && passesThrough(configPath, checkout)) return null;
    const data = parseConfigText(readFileSync(configPath, 'utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const raw = data.model_profiles;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const { file, context } = raw;
    return typeof file === 'string' && isAbsolute(file) && typeof context === 'string' && context
      ? { file, context }
      : null;
  } catch {
    return null;
  }
}

// Internal research profile-bundle loader used by `research/trials/profiles.mjs`.
export function loadModelProfiles(host, checkout, registry, env = process.env, warn = console.warn, asOf = null) {
  const { file: path, context } = readInternalModelProfilesSetting(checkout, env) ?? {};
  if (!path) return [];
  try {
    if (!isAbsolute(path) || passesThrough(path, checkout) || checkStoreFile(path)?.size > 1024 * 1024) {
      throw new Error('Profile file must be a small private file outside the checkout');
    }
    const bundle = parseConfigText(readFileSync(path, 'utf8'));
    checkBundle(bundle, registry);
    const today = asOf ?? new Date().toISOString().slice(0, 10);
    return bundle.profiles.filter(({ target, validThrough }) => {
      if (host !== target.host || contextOf(target) !== context) return false;
      const expiry = Date.parse(validThrough);
      if (!Number.isFinite(expiry) || new Date(expiry).toISOString().slice(0, 10) !== validThrough || validThrough < today) {
        warn('Modulator ignored an expired model profile. Revalidate it before use.');
        return false;
      }
      return true;
    });
  } catch {
    warn('Modulator ignored an invalid or inaccessible model_profiles file.');
    return [];
  }
}
