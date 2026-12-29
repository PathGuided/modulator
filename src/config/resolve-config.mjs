// One order for the settings of a session, for every host and for the CLI:
// command line or options of the host's plugin, `MODULATOR_ROLE`, the user config (`config.yaml`),
// the project's `.modulator/config.yaml`, then detection and defaults.
// `disabled_rules`: every source adds to the list.
import { basename } from 'node:path';
import { parseCommaList, parseStackChoice } from '../adapters/env.mjs';
import { RUN_MODE_SET } from '../contracts/index.mjs';
import { loadRepoConfig } from '../packs/loader.mjs';
import { loadUserConfig, resolveNotices } from './user-config.mjs';

export const REPO_CONFIG_SOURCE = '.modulator/config.yaml';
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
const BEHAVIORAL_PROFILE_HOSTS = new Set(['pi', 'hermes', 'harness']);

/**
 * Work out the settings of one session and where each comes from.
 *
 * `cliFlags` can hold `mode` (internal/study runtime override), `role`, `stacks`, `opinions`, `disabledRules`,
 * `review`, `secondLook`, `witness`, and `reviewShell`.
 *
 * Problems in the user config are `warnings`, and settings that the host cannot use are `notes`.
 * Problems in the project's config are reported when its packs load.
 */
export function resolveSessionConfig({
  adapterId, cwd, checkout = cwd, cliFlags = {}, flagSource = 'command line', env = process.env, useUserConfig = true,
}) {
  const repoLoad = loadRepoConfig(cwd);
  const repo = repoLoad.config ?? {};
  const repoSource = repoLoad.exists ? `.modulator/${basename(repoLoad.source_path)}` : REPO_CONFIG_SOURCE;
  const user = useUserConfig ? loadUserConfig({ checkout, env }) : { path: null, config: {}, warnings: [] };
  const sources = {};

  /** The flag that is set, or else the variable, as `{ value, source }`. */
  const chosen = (flag, variable) => {
    if (cliFlags[flag] != null) return { value: cliFlags[flag], source: flagSource };
    return variable && env[variable] !== undefined ? { value: env[variable], source: variable } : null;
  };
  const text = (choice) => String(choice?.value ?? '').trim().toLowerCase();
  const list = (value) => Array.isArray(value) ? [...new Set(value)] : parseCommaList(value);

  // `mode` is not a config-file setting; internal evaluation/study callers may still pass an explicit runtime mode.
  const explicitMode = chosen('mode', 'MODULATOR_MODE');
  const wantedMode = text(explicitMode) === 'shadow' ? 'silent' : text(explicitMode);
  if (wantedMode && !RUN_MODE_SET.has(wantedMode)) {
    throw new Error(`Invalid mode "${explicitMode.value}" from ${explicitMode.source}. Use active, silent or off.`);
  }
  const mode = wantedMode || 'active';
  sources.mode = wantedMode ? explicitMode.source : 'default';

  const notices = resolveNotices(user);
  sources.notices = notices.source;
  const captureEvents = Boolean(user.config.capture_events);
  sources.captureEvents = user.config.capture_events !== undefined ? user.path : 'default';

  const behavioralProfiles = BEHAVIORAL_PROFILE_HOSTS.has(adapterId)
    ? (user.config.behavioral_profiles ?? null)
    : null;
  sources.behavioralProfiles =
    BEHAVIORAL_PROFILE_HOSTS.has(adapterId) && user.config.behavioral_profiles !== undefined
      ? user.path
      : 'default';

  const explicitReviewShell = chosen('reviewShell');
  const reviewShell = explicitReviewShell != null
    ? (explicitReviewShell.value === true || text(explicitReviewShell) === 'on' || text(explicitReviewShell) === 'true')
    : (adapterId === 'pi' && Boolean(user.config.review_shell));
  sources.reviewShell = explicitReviewShell != null
    ? explicitReviewShell.source
    : (adapterId === 'pi' && user.config.review_shell !== undefined ? user.path : 'default');

  const explicitRole = chosen('role', 'MODULATOR_ROLE');
  const role = text(explicitRole) || user.config.role || (adapterId === 'strix' ? 'build' : 'chat');
  sources.role = text(explicitRole) ? explicitRole.source : user.config.role ? user.path : 'default';

  // `discoverPacks` adds the stacks of the project's config itself. Null lets it detect them.
  const explicitStacks = chosen('stacks');
  const stacks = Array.isArray(explicitStacks?.value) ? list(explicitStacks.value) : parseStackChoice(explicitStacks?.value);
  sources.stacks = stacks ? explicitStacks.source : repo.stacks ? repoSource : 'automatic detection';

  const explicitOpinions = chosen('opinions');
  const opinions = explicitOpinions ? list(explicitOpinions.value) : user.config.opinions ?? [];
  sources.opinions = explicitOpinions?.source ?? (user.config.opinions ? user.path : 'default');

  const disabled = new Map();
  for (const [ids, source] of [
    [repo.disabled_rules ?? [], repoSource],
    [user.config.disabled_rules ?? [], user.path],
    [list(cliFlags.disabledRules), flagSource],
  ]) for (const id of ids) if (!disabled.has(id)) disabled.set(id, source);
  sources.disabledRules = Object.fromEntries(disabled);

  const models = {};
  const notes = [];
  if (adapterId !== 'pi' && user.config.review_shell !== undefined) {
    notes.push(`"review_shell" in ${user.path} has no effect here, because this host has no such setting`);
  }
  if (!BEHAVIORAL_PROFILE_HOSTS.has(adapterId) && user.config.behavioral_profiles !== undefined) {
    notes.push(`"behavioral_profiles" in ${user.path} has no effect here, because this host has no such setting`);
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
    mode, role, stacks, opinions, models,
    notices: notices.value,
    captureEvents,
    reviewShell,
    behavioralProfiles,
    disabledRules: [...disabled.keys()],
    disabledRulesSource: (id) => disabled.get(id) ?? 'config',
    budgets: repo.budgets ?? null,
    sources, notes,
    warnings: user.warnings,
    userConfigPath: user.path,
  };
}
