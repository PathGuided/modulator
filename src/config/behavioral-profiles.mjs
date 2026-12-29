// Safe loader for user/profiler-supplied 10-dimension behavioral profile bundles
// (`behavioral_profiles` in `~/.config/modulator/config.yaml`, either inline or pointing
// to a private YAML/JSON file outside the checkout).

import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { SCHEMA_VERSIONS } from '../contracts/constants.mjs';
import { setCustomBehavioralOverrides, validateBehavioralProfileBundle } from '../contracts/model-id.mjs';
import { checkStoreFile, parseConfigText } from '../packs/local-files.mjs';
import { loadUserConfig, passesThrough } from './user-config.mjs';

function normalizeBundlePayload(parsed) {
  if (Array.isArray(parsed)) {
    return { schema_version: SCHEMA_VERSIONS.BEHAVIORAL_PROFILE, profiles: parsed };
  }
  if (parsed && typeof parsed === 'object' && !Object.hasOwn(parsed, 'schema_version') && Array.isArray(parsed.profiles)) {
    return { schema_version: SCHEMA_VERSIONS.BEHAVIORAL_PROFILE, ...parsed };
  }
  return parsed;
}

export function loadBehavioralProfileOverrides(
  checkout,
  env = process.env,
  warn = console.warn,
  { setting = undefined } = {},
) {
  const configured = setting !== undefined
    ? setting
    : loadUserConfig({ checkout, env }).config.behavioral_profiles;

  if (!configured) {
    setCustomBehavioralOverrides([]);
    return [];
  }

  if (Array.isArray(configured)) {
    const check = validateBehavioralProfileBundle({
      schema_version: SCHEMA_VERSIONS.BEHAVIORAL_PROFILE,
      profiles: configured,
    });
    if (!check.ok) {
      warn('Modulator ignored invalid inline behavioral_profiles.');
      setCustomBehavioralOverrides([]);
      return [];
    }
    setCustomBehavioralOverrides(check.profiles);
    return check.profiles;
  }

  const rawPath = typeof configured === 'string' ? configured.trim() : '';
  if (!rawPath) {
    setCustomBehavioralOverrides([]);
    return [];
  }
  try {
    if (!isAbsolute(rawPath) || (checkout && passesThrough(rawPath, checkout)) || checkStoreFile(rawPath)?.size > 1024 * 1024) {
      throw new Error('Behavioral profile bundle must be a small private file outside the checkout');
    }
    const parsed = normalizeBundlePayload(parseConfigText(readFileSync(rawPath, 'utf8')));
    const check = validateBehavioralProfileBundle(parsed);
    if (!check.ok) {
      throw new Error(check.errors.join('; '));
    }
    setCustomBehavioralOverrides(check.profiles);
    return check.profiles;
  } catch {
    warn('Modulator ignored an invalid or inaccessible behavioral_profiles file.');
    setCustomBehavioralOverrides([]);
    return [];
  }
}
