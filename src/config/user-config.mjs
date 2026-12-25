// Preferences of the person who runs Modulator, from `~/.config/modulator/config.json`.
// They can choose which paid model receives the code, so they are never read from a checkout:
// `.modulator/config.json` has no such settings, and a path inside the project is refused.
import { readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { isPathInsideDir } from '../packs/local-files.mjs';

/** `provider/model[:thinking]`, without characters that a shell would expand. */
export const RE_MODEL_REFERENCE = /^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9@][\w.:@/+-]*$/;
export const USER_MODEL_KEYS = Object.freeze(['second_look_model', 'review_model']);
const WITNESS_KEY = 'witness_models';
const MAX_WITNESS_MODELS = 2;
const MAX_BYTES = 64 * 1024;

/**
 * One or two `provider/model[:thinking]` names, from an array or from a string separated by commas.
 * Null if there are more, or if any of them is not a model name.
 */
export function parseWitnessModels(value) {
  const models = (typeof value === 'string' ? value.split(',') : Array.isArray(value) ? value : [])
    .map(model => typeof model === 'string' ? model.trim() : '');
  return models.length > 0 && models.length <= MAX_WITNESS_MODELS && models.every(model => RE_MODEL_REFERENCE.test(model))
    ? models : null;
}

/** Where the preferences are. An empty `MODULATOR_USER_CONFIG` turns them off, which gives null. */
export function userConfigPath(env = process.env) {
  if (env.MODULATOR_USER_CONFIG !== undefined) {
    const path = env.MODULATOR_USER_CONFIG.trim();
    return path ? resolve(path) : null;
  }
  // The XDG specification says to ignore a relative path. It would lead into the project.
  const base = env.XDG_CONFIG_HOME && isAbsolute(env.XDG_CONFIG_HOME)
    ? env.XDG_CONFIG_HOME : join(env.HOME || homedir(), '.config');
  return join(base, 'modulator', 'config.json');
}

/** Also true when a link on the way leads out of the checkout: the checkout would then choose the file. */
function passesThrough(path, checkout) {
  for (let at = path; ; at = dirname(at)) {
    if (isPathInsideDir(at, checkout)) return true;
    if (dirname(at) === at) return false;
  }
}

/**
 * Load the preferences for a session in `checkout`. Never throws: whatever cannot be used is
 * left out of `config` and explained in `warnings`.
 */
export function loadUserConfig({ checkout, env = process.env }) {
  const path = userConfigPath(env);
  const config = {};
  const warnings = [];
  const result = { path, config, warnings };
  if (!path) return result;

  let data;
  try {
    const stat = statSync(path, { throwIfNoEntry: false });
    if (!stat) {
      if (env.MODULATOR_USER_CONFIG !== undefined) warnings.push(`${path} does not exist`);
      return result;
    }
    if (passesThrough(path, checkout)) {
      warnings.push(`${path} is ignored, because it is inside the project`);
      return result;
    }
    if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error('it is not a small regular file');
    const text = readFileSync(path, 'utf8');
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error('it is not valid JSON'); // The parser's own message quotes the file.
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('it is not a JSON object');
  } catch (error) {
    warnings.push(`${path} is ignored: ${error.message}`);
    return result;
  }

  for (const key of USER_MODEL_KEYS) {
    if (!Object.hasOwn(data, key)) continue;
    const value = typeof data[key] === 'string' ? data[key].trim() : '';
    if (RE_MODEL_REFERENCE.test(value)) config[key] = value;
    else warnings.push(`"${key}" in ${path} is ignored, because it is not a provider/model[:thinking] string`);
  }
  if (Object.hasOwn(data, WITNESS_KEY)) {
    const models = parseWitnessModels(data[WITNESS_KEY]);
    if (models) config[WITNESS_KEY] = models;
    else warnings.push(`"${WITNESS_KEY}" in ${path} is ignored, because it is not one or two provider/model[:thinking] names`);
  }
  const unknown = Object.keys(data).filter(key => key !== WITNESS_KEY && !USER_MODEL_KEYS.includes(key));
  if (unknown.length) warnings.push(`unknown settings in ${path} are ignored: ${unknown.map(key => JSON.stringify(key.slice(0, 64))).join(', ')}`);
  return result;
}
