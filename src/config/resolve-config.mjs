// One order for the settings of a session, for every host and for the CLI:
// command line or options of the host's plugin, `MODULATOR_ROLE` and `MODULATOR_MODE`, the user config, the
// project's `.modulator/config.json`, then detection and defaults. Two settings differ on purpose:
// - `mode`: the project comes before the user config, so that a team can roll Modulator out in silent mode.
// - `disabled_rules`: every source adds to the list.
import nodePath from 'node:path';
import { parseCommaList, parseStackChoice } from '../adapters/env.mjs';
import { RUN_MODE_SET } from '../contracts/index.mjs';
import { loadRepoConfig } from '../packs/loader.mjs';
import { isWitnessReference, loadUserConfig, PRESET_VALUES, resolveNotices, SPEC_VERIFIER_MODES } from './user-config.mjs';

export const REPO_CONFIG_SOURCE = '.modulator/config.json';
const MODELS = Object.freeze({
  review: 'review_model',
  secondLook: 'second_look_model',
  witness: 'witness_models',
});
// The other hosts cannot start another model through Modulator.
const HOST_MODELS = Object.freeze({
  pi: ['review', 'secondLook', 'witness'],
  dsh: ['review', 'secondLook', 'witness'],
  'claude-code': ['review', 'secondLook', 'witness'],
  codex: ['review', 'secondLook'],
  harness: ['review', 'secondLook', 'witness'],
});
const SPEC_VERIFIER_HOSTS = new Set(['pi', 'harness']);
const PRESET_HOSTS = new Set(['pi', 'harness']);
const BEHAVIORAL_PROFILE_HOSTS = new Set(['pi', 'hermes', 'harness']);

/**
 * Work out the settings of one session and where each comes from.
 *
 * `cliFlags` can hold `mode`, `role`, `stacks`, `opinions`, `disabledRules`, `review`, `secondLook` and
 * `witness`, as text or lists. A flag that is set decides, also when it is empty, which turns
 * opinions and models off. An empty mode, role or stack makes no choice.
 *
 * Throws on a mode that does not exist. Problems in the user config are `warnings`, and settings that the
 * host cannot use are `notes`. Problems in the project's config are reported when its packs load.
 *
 * @param {object} options
 * @param {string} options.adapterId
 * @param {string} options.cwd Folder with `.modulator/config.json`
 * @param {string} [options.checkout] The user config must be outside this folder
 * @param {object} [options.cliFlags]
 * @param {string} [options.flagSource] What to call `cliFlags` in `sources`
 * @param {boolean} [options.useUserConfig]
 */
export function resolveSessionConfig({
  adapterId, cwd, checkout = cwd, cliFlags = {}, flagSource = 'command line', env = process.env, useUserConfig = true,
}) {
  const repo = loadRepoConfig(cwd).config ?? {};
  const user = useUserConfig ? loadUserConfig({ checkout, env }) : { path: null, config: {}, warnings: [] };
  const sources = {};

  /** The flag that is set, or else the variable, as `{ value, source }`. */
  const chosen = (flag, variable) => {
    if (cliFlags[flag] != null) return { value: cliFlags[flag], source: flagSource };
    return variable && env[variable] !== undefined ? { value: env[variable], source: variable } : null;
  };
  const text = (choice) => String(choice?.value ?? '').trim().toLowerCase();
  const list = (value) => Array.isArray(value) ? [...new Set(value)] : parseCommaList(value);

  const explicitMode = chosen('mode', 'MODULATOR_MODE');
  const wantedMode = text(explicitMode) === 'shadow' ? 'silent' : text(explicitMode);
  if (wantedMode && !RUN_MODE_SET.has(wantedMode)) {
    throw new Error(`Invalid mode "${explicitMode.value}" from ${explicitMode.source}. Use active, silent or off.`);
  }
  const mode = wantedMode || repo.mode || user.config.mode || 'active';
  sources.mode = wantedMode ? explicitMode.source : repo.mode ? REPO_CONFIG_SOURCE : user.config.mode ? user.path : 'default';

  const explicitPreset = chosen('preset');
  const wantedPreset = text(explicitPreset);
  if (wantedPreset && !PRESET_VALUES.includes(wantedPreset)) {
    throw new Error(`Invalid preset "${explicitPreset.value}" from ${explicitPreset.source}. Use default or quiet.`);
  }
  const resolvedPreset = wantedPreset || repo.preset || user.config.preset || 'default';
  const preset = PRESET_HOSTS.has(adapterId) ? resolvedPreset : 'default';
  sources.preset = PRESET_HOSTS.has(adapterId)
    ? (wantedPreset ? explicitPreset.source : repo.preset ? REPO_CONFIG_SOURCE : user.config.preset ? user.path : 'default')
    : 'default';

  const notices = resolveNotices(user);
  sources.notices = notices.source;
  sources.captureEvents = user.config.capture_events ? user.path : 'default';
  sources.modelProfiles = user.config.model_profiles ? user.path : 'default';

  const explicitBehavioral = chosen('behavioralProfiles');
  let behavioralProfiles = null;
  if (explicitBehavioral != null) {
    const rawBp = String(explicitBehavioral.value ?? '').trim();
    if (rawBp && !nodePath.isAbsolute(rawBp)) {
      throw new Error(`Invalid behavioral profiles path "${explicitBehavioral.value}" from ${explicitBehavioral.source}. Use an absolute file path.`);
    }
    behavioralProfiles = BEHAVIORAL_PROFILE_HOSTS.has(adapterId) ? (rawBp || null) : null;
    sources.behavioralProfiles = explicitBehavioral.source;
  } else {
    behavioralProfiles = BEHAVIORAL_PROFILE_HOSTS.has(adapterId) ? (user.config.behavioral_profiles ?? null) : null;
    sources.behavioralProfiles = BEHAVIORAL_PROFILE_HOSTS.has(adapterId) && user.config.behavioral_profiles ? user.path : 'default';
  }
  const explicitReviewShell = chosen('reviewShell');
  const reviewShell = explicitReviewShell != null
    ? (explicitReviewShell.value === true || text(explicitReviewShell) === 'on')
    : (adapterId === 'pi' && user.config.review_shell === 'on');
  sources.reviewShell = explicitReviewShell != null
    ? explicitReviewShell.source
    : (adapterId === 'pi' && user.config.review_shell ? user.path : 'default');

  const explicitRole = chosen('role', 'MODULATOR_ROLE');
  const role = text(explicitRole) || user.config.role || (adapterId === 'strix' ? 'build' : 'chat');
  sources.role = text(explicitRole) ? explicitRole.source : user.config.role ? user.path : 'default';

  // `discoverPacks` adds the stacks of the project's config itself. Null lets it detect them.
  const explicitStacks = chosen('stacks');
  const stacks = Array.isArray(explicitStacks?.value) ? list(explicitStacks.value) : parseStackChoice(explicitStacks?.value);
  sources.stacks = stacks ? explicitStacks.source : repo.stacks ? REPO_CONFIG_SOURCE : 'automatic detection';

  const explicitOpinions = chosen('opinions');
  const opinions = explicitOpinions ? list(explicitOpinions.value) : user.config.opinions ?? [];
  sources.opinions = explicitOpinions?.source ?? (user.config.opinions ? user.path : 'default');

  const disabled = new Map();
  for (const [ids, source] of [
    [repo.disabled_rules ?? [], REPO_CONFIG_SOURCE],
    [user.config.disabled_rules ?? [], user.path],
    [list(cliFlags.disabledRules), flagSource],
  ]) for (const id of ids) if (!disabled.has(id)) disabled.set(id, source);
  sources.disabledRules = Object.fromEntries(disabled);

  const models = {};
  const notes = [];
  if (adapterId !== 'pi' && user.config.review_shell) {
    notes.push(`"review_shell" in ${user.path} has no effect here, because this host has no such setting`);
  }
  if (!PRESET_HOSTS.has(adapterId) && user.config.preset && user.config.preset !== 'default') {
    notes.push(`"preset" in ${user.path} has no effect here, because this host has no such setting`);
  }
  if (!BEHAVIORAL_PROFILE_HOSTS.has(adapterId) && user.config.behavioral_profiles) {
    notes.push(`"behavioral_profiles" in ${user.path} has no effect here, because this host has no such setting`);
  }
  let specVerifier = null;
  let specVerifierModel = null;
  if (!SPEC_VERIFIER_HOSTS.has(adapterId)) {
    if (user.config.spec_verifier) {
      notes.push(`"spec_verifier" in ${user.path} has no effect here, because this host has no such check`);
    }
    if (user.config.spec_verifier_model) {
      notes.push(`"spec_verifier_model" in ${user.path} has no effect here, because this host has no such check`);
    }
    sources.specVerifier = 'default';
    sources.specVerifierModel = 'default';
  } else {
    const explicitVerifier = chosen('specVerifier');
    if (explicitVerifier != null) {
      const wantedVerifier = text(explicitVerifier);
      if (wantedVerifier === '' || wantedVerifier === 'off' || wantedVerifier === 'none') {
        specVerifier = null;
      } else if (!SPEC_VERIFIER_MODES.includes(wantedVerifier)) {
        throw new Error(`Invalid spec verifier "${explicitVerifier.value}" from ${explicitVerifier.source}. Use finish, intake, generic-recheck or off.`);
      } else {
        specVerifier = wantedVerifier;
      }
      sources.specVerifier = explicitVerifier.source;
    } else {
      specVerifier = user.config.spec_verifier ?? null;
      sources.specVerifier = user.config.spec_verifier ? user.path : 'default';
    }

    const explicitVerifierModel = chosen('specVerifierModel');
    if (explicitVerifierModel != null) {
      const rawVm = String(explicitVerifierModel.value ?? '').trim();
      if (rawVm && !isWitnessReference(rawVm)) {
        throw new Error(`Invalid spec verifier model "${explicitVerifierModel.value}" from ${explicitVerifierModel.source}. Use provider/model[:thinking] or self[:thinking].`);
      }
      specVerifierModel = rawVm || (specVerifier ? 'self' : null);
      sources.specVerifierModel = explicitVerifierModel.source;
    } else if (user.config.spec_verifier_model) {
      specVerifierModel = user.config.spec_verifier_model;
      sources.specVerifierModel = user.path;
    } else {
      specVerifierModel = specVerifier ? 'self' : null;
      sources.specVerifierModel = 'default';
    }
  }
  sources.models = {};
  for (const [check, key] of Object.entries(MODELS)) {
    const saved = [user.config[key] ?? []].flat().join(',');
    models[check] = null;
    if (!HOST_MODELS[adapterId]?.includes(check)) {
      if (saved) notes.push(`"${key}" in ${user.path} has no effect here, because this host has no such check`);
      continue;
    }
    const choice = chosen(check) ?? (saved ? { value: saved, source: user.path } : null);
    models[check] = [choice?.value ?? []].flat().join(',').trim() || null;
    if (choice) sources.models[check] = choice.source;
  }

  return {
    mode, role, preset, stacks, opinions, models,
    specVerifier,
    specVerifierModel,
    notices: notices.value,
    captureEvents: user.config.capture_events === 'on',
    reviewShell,
    modelProfiles: user.config.model_profiles ?? null,
    behavioralProfiles,
    disabledRules: [...disabled.keys()],
    disabledRulesSource: (id) => disabled.get(id) ?? 'config',
    budgets: repo.budgets ?? null,
    sources, notes,
    warnings: user.warnings,
    userConfigPath: user.path,
  };
}
