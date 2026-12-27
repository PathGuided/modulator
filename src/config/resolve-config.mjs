// One order for the settings of a session, for every host and for the CLI:
// command line, the host's own variable, the shared `MODULATOR_*` variable, the user config, the project's
// `.modulator/config.json`, then detection and defaults. Two settings differ on purpose:
// - `mode`: the project comes before the user config, so that a team can roll Modulator out in silent mode.
// - `disabled_rules`: every source adds to the list.
import { parseCommaList, parseStackChoice } from '../adapters/env.mjs';
import { RUN_MODE_SET } from '../contracts/index.mjs';
import { loadRepoConfig } from '../packs/loader.mjs';
import { loadUserConfig, resolveNotices } from './user-config.mjs';

export const REPO_CONFIG_SOURCE = '.modulator/config.json';
const ENV_PREFIXES = Object.freeze({ opencode2: 'OPENCODE', 'claude-code': 'CLAUDE' });
const MODELS = Object.freeze({
  review: { env: 'REVIEW_MODEL', key: 'review_model' },
  secondLook: { env: 'SECOND_LOOK', key: 'second_look_model' },
  witness: { env: 'WITNESS', key: 'witness_models' },
});
// The other hosts cannot start another model through Modulator.
const HOST_MODELS = Object.freeze({
  pi: ['review', 'secondLook', 'witness'],
  dsh: ['review', 'secondLook', 'witness'],
  'claude-code': ['review', 'secondLook', 'witness'],
  codex: ['review', 'secondLook'],
  harness: ['review', 'secondLook', 'witness'],
});

/** The host's own variable, such as `PI_MODULATOR_MODE`. Both OpenCode generations read the same ones. */
export const adapterEnvName = (name, adapterId) =>
  `${ENV_PREFIXES[adapterId] ?? adapterId.toUpperCase()}_MODULATOR_${name}`;

/**
 * Work out the settings of one session and where each comes from.
 *
 * `cliFlags` can hold `mode`, `role`, `stacks`, `opinions`, `disabledRules`, `review`, `secondLook` and
 * `witness`, as text or lists. A flag or variable that is set decides, also when it is empty, which turns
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

  /** The flag or variable that is set, as `{ value, source }`. */
  const chosen = (flag, name) => {
    if (cliFlags[flag] != null) return { value: cliFlags[flag], source: flagSource };
    const source = [adapterEnvName(name, adapterId), `MODULATOR_${name}`].find((key) => env[key] !== undefined);
    return source && { value: env[source], source };
  };
  const text = (choice) => String(choice?.value ?? '').trim().toLowerCase();
  const list = (value) => Array.isArray(value) ? [...new Set(value)] : parseCommaList(value);

  const explicitMode = chosen('mode', 'MODE');
  const wantedMode = text(explicitMode) === 'shadow' ? 'silent' : text(explicitMode);
  if (wantedMode && !RUN_MODE_SET.has(wantedMode)) {
    throw new Error(`Invalid mode "${explicitMode.value}" from ${explicitMode.source}. Use active, silent or off.`);
  }
  const mode = wantedMode || repo.mode || user.config.mode || 'active';
  sources.mode = wantedMode ? explicitMode.source : repo.mode ? REPO_CONFIG_SOURCE : user.config.mode ? user.path : 'default';

  const notices = resolveNotices(env, user);
  sources.notices = notices.source;

  const explicitRole = chosen('role', 'ROLE');
  const role = text(explicitRole) || user.config.role || 'chat';
  sources.role = text(explicitRole) ? explicitRole.source : user.config.role ? user.path : 'default';

  // `discoverPacks` adds the stacks of the project's config itself. Null lets it detect them.
  const explicitStacks = chosen('stacks', 'STACK');
  const stacks = Array.isArray(explicitStacks?.value) ? list(explicitStacks.value) : parseStackChoice(explicitStacks?.value);
  sources.stacks = stacks ? explicitStacks.source : repo.stacks ? REPO_CONFIG_SOURCE : 'automatic detection';

  const explicitOpinions = chosen('opinions', 'OPINIONS');
  const opinions = explicitOpinions ? list(explicitOpinions.value) : user.config.opinions ?? [];
  sources.opinions = explicitOpinions?.source ?? (user.config.opinions ? user.path : 'default');

  const hostDisabledEnv = adapterEnvName('DISABLE_RULES', adapterId);
  const sharedDisabledEnv = 'MODULATOR_DISABLE_RULES';
  const disabled = new Map();
  for (const [ids, source] of [
    [repo.disabled_rules ?? [], REPO_CONFIG_SOURCE],
    [user.config.disabled_rules ?? [], user.path],
    [list(cliFlags.disabledRules), flagSource],
    [parseCommaList(env[hostDisabledEnv]), hostDisabledEnv],
    [parseCommaList(env[sharedDisabledEnv]), sharedDisabledEnv],
  ]) for (const id of ids) if (!disabled.has(id)) disabled.set(id, source);
  sources.disabledRules = Object.fromEntries(disabled);

  const models = {};
  const notes = [];
  sources.models = {};
  for (const [check, { env: name, key }] of Object.entries(MODELS)) {
    const saved = [user.config[key] ?? []].flat().join(',');
    models[check] = null;
    if (!HOST_MODELS[adapterId]?.includes(check)) {
      if (saved) notes.push(`"${key}" in ${user.path} has no effect here, because this host has no such check`);
      continue;
    }
    const choice = chosen(check, name) ?? (saved ? { value: saved, source: user.path } : null);
    models[check] = [choice?.value ?? []].flat().join(',').trim() || null;
    if (choice) sources.models[check] = choice.source;
  }

  return {
    mode, role, stacks, opinions, models,
    notices: notices.value,
    disabledRules: [...disabled.keys()],
    disabledRulesSource: (id) => disabled.get(id) ?? 'config',
    budgets: repo.budgets ?? null,
    sources, notes,
    warnings: user.warnings,
    userConfigPath: user.path,
  };
}
