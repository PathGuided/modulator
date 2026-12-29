// Safe loader for user/profiler-supplied 10-dimension behavioral profile bundles
// (`behavioral_profiles` in `~/.config/modulator/config.json` or an explicit CLI path),
// enforcing the same outside-checkout private-file security boundary as `loadModelProfiles`.

import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { setCustomBehavioralOverrides, validateBehavioralProfileBundle } from '../contracts/model-id.mjs';
import { checkStoreFile } from '../packs/local-files.mjs';
import { loadUserConfig, passesThrough } from './user-config.mjs';

export function loadBehavioralProfileOverrides(
  checkout,
  env = process.env,
  warn = console.warn,
  { filePath = undefined } = {},
) {
  const rawPath = filePath !== undefined
    ? (typeof filePath === 'string' ? filePath.trim() : '')
    : (loadUserConfig({ checkout, env }).config.behavioral_profiles ?? '');
  if (!rawPath) {
    setCustomBehavioralOverrides([]);
    return [];
  }
  try {
    if (!isAbsolute(rawPath) || (checkout && passesThrough(rawPath, checkout)) || checkStoreFile(rawPath)?.size > 1024 * 1024) {
      throw new Error('Behavioral profile bundle must be a small private file outside the checkout');
    }
    const parsed = JSON.parse(readFileSync(rawPath, 'utf8'));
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
