// `modulator init`: print the commands for each installed harness, and write `.modulator/config.json` when asked.
// Models and opinions never go in that file. `--write-user-config` saves them in the user's own config instead.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkoutRoot } from '../adapters/dsh/index.mjs';
import { buildOpenCodeAdapterCapabilities } from '../adapters/opencode/index.mjs';
import { RE_MODEL_REFERENCE, isSelfReference, loadUserConfig, parseWitnessModels, userConfigPath } from '../config/user-config.mjs';
import { checkRuleCapabilities } from '../contracts/index.mjs';
import { detectStacks } from '../packs/detect-stacks.mjs';
import {
  MODULATOR_CONFIG_FILE, MODULATOR_DIR_NAME, loadBundledPacks, loadRepoConfig, validateRepoConfig,
} from '../packs/index.mjs';
import { canonicalizeRepoPath, checkStoreFile, isPathInsideDir, writeFileAtomic } from '../packs/local-files.mjs';
import { parseStackChoice } from '../adapters/env.mjs';
import { parseUserSetting, planUserConfig, saveUserConfig } from './config.mjs';
import { SHELLS, detectShell, findCommand } from './shell.mjs';
import { chooseWitness, listPiProviders } from './witness-auto.mjs';

const HARNESSES = Object.freeze({ pi: 'Pi', dsh: 'DeepSeek Harness', opencode: 'OpenCode', kilo: 'Kilo Code', claude: 'Claude Code', codex: 'Codex', agy: 'Antigravity CLI', omp: 'omp', cursor: 'Cursor', cline: 'Cline', strix: 'Strix', hermes: 'Hermes Agent' });
const sourcePath = (path) => fileURLToPath(new URL(path, import.meta.url));

/** Check the values that `init` prints inside shell commands. */
export function checkInitFlags(flags) {
  if (flags['state-dir'] !== undefined) throw new Error('Invalid option for init: --state-dir');
  if (flags.cwd !== undefined && flags.repo !== undefined) throw new Error('Use either --cwd or --repo');
  for (const name of ['review-model', 'second-look']) {
    if (flags[name] !== undefined && !RE_MODEL_REFERENCE.test(flags[name])) throw new Error(`Expected --${name} <provider/model>`);
  }
  if (flags.witness !== undefined && flags.witness !== 'auto' && !parseWitnessModels(flags.witness)) {
    throw new Error('Expected --witness <provider/model[,provider/model]> with one or two models, --witness self or --witness auto');
  }
  if (flags.shell !== undefined && !Object.hasOwn(SHELLS, flags.shell)) throw new Error(`Expected --shell ${Object.keys(SHELLS).join(', ')}`);
  if (flags.stack !== undefined) {
    const { errors } = loadBundledPacks({ stacks: parseStacks(flags), includeUniversal: false });
    if (errors.length) throw new Error(`Invalid --stack: ${errors.join('; ')}`);
  }
  if (flags.opinions !== undefined) {
    if (!flags['write-user-config']) throw new Error('--opinions needs --write-user-config. For one session, set MODULATOR_OPINIONS');
    parseUserSetting('opinions', flags.opinions, {});
  }
  if (flags['write-user-config'] && !['witness', 'second-look', 'review-model', 'opinions'].some((name) => flags[name])) {
    throw new Error('--write-user-config needs --witness, --second-look, --review-model or --opinions');
  }
}

/** The stacks to write in the project config, `[]` for `--stack none`, or null to leave detection on. */
const parseStacks = (flags) => parseStackChoice([flags.stack ?? []].flat().join(',') || undefined);

/** The chosen models and opinions under their names in the user's own config. */
function userSettings(flags) {
  return {
    ...(flags['review-model'] && { review_model: flags['review-model'] }),
    ...(flags['second-look'] && { second_look_model: flags['second-look'] }),
    ...(flags.witness && { witness_models: parseWitnessModels(flags.witness) }),
    ...(flags.opinions && { opinions: parseUserSetting('opinions', flags.opinions, {}) }),
  };
}

/** Rules in these stack packs that stop OpenCode 1.x and Kilo Code from starting when the config names the stack. */
function rulesOpenCodeCannotRun(stacks) {
  const capabilities = buildOpenCodeAdapterCapabilities();
  return loadBundledPacks({ stacks, includeUniversal: false }).packs
    .flatMap(({ pack }) => pack.rules)
    .filter((rule) => rule.enabled !== false && !checkRuleCapabilities(rule, capabilities).ok)
    .map((rule) => rule.id);
}

function piBuildArgs({ reviewModel, secondLook, witness }, sh) {
  return [
    '--modulator-role build',
    reviewModel && `--modulator-review-model ${sh.quote(reviewModel)}`,
    secondLook && `--modulator-second-look ${sh.quote(secondLook)}`,
    witness && `--modulator-witness ${sh.quote(witness.join(','))}`,
  ].filter(Boolean).join(' ');
}

/** What a build may start in active mode. The witness check replaces a review by the build's own model. */
function describeChecks({ reviewModel, secondLook, witness }) {
  return [
    (reviewModel || !witness) && 'one review', secondLook && 'one second look',
    witness && `one witness check by ${witness.length > 1 ? 'each of the two models' : isSelfReference(witness[0]) ? "the build's own model" : witness[0]}`,
  ].filter(Boolean).join(' and ');
}

/** A `node -e` command. `write` gets a function that turns text or a URL into a JavaScript string. */
const nodeCommand = (sh, write, ...args) => ['node -e', sh.js.quote(write(sh.js.string)), ...args].join(' ');
const adapterUrl = (path) => pathToFileURL(sourcePath(`../adapters/${path}`)).href;

/**
 * How to start one harness. `reviewModel`, `secondLook` and `witness` are the models that a build uses. Those in the
 * user config need no option, so `inline` has only the ones that the command must name.
 */
function nextSteps(id, { config, reviewModel, secondLook, witness, inline, savesModels, env, sh, shell }) {
  const task = '"Implement and verify the change"';
  if (id === 'pi') {
    const checks = describeChecks({ reviewModel, secondLook, witness });
    return {
      commands: [
        'pi install git:github.com/PathGuided/modulator',
        `pi ${piBuildArgs(inline, sh)}`,
      ],
      note: `Install once. The build role turns on finish checks${config.mode === 'active' ? ` and may start ${checks}, billed by your provider` : ''}.`,
    };
  }
  if (id === 'hermes') {
    return {
      commands: [
        'plugins="${HERMES_HOME:-$HOME/.hermes}/plugins"',
        'mkdir -p "$plugins"',
        `test -e "$plugins/modulator" || ln -s ${SHELLS.posix.quote(sourcePath('../adapters/hermes'))} "$plugins/modulator"`,
        'hermes plugins enable modulator',
        'hermes config set plugins.entries.modulator.settings.role build',
        'hermes gateway stop',
        'hermes',
      ],
      note: `${shell === 'posix' ? '' : 'Run these commands in Git Bash or WSL. '}Set this up once, from a permanent installation. Stopping the gateway applies the role. Hermes asks before it interrupts work in progress. `
        + `Hermes can request another turn after edits${config.mode === 'active' ? ' and may start one review, billed by your provider' : ''}.`,
    };
  }
  if (id === 'dsh') {
    const settings = {
      MODULATOR_ROLE: 'build',
      ...(inline.reviewModel && { DSH_MODULATOR_REVIEW_MODEL: inline.reviewModel }),
      ...(inline.secondLook && { DSH_MODULATOR_SECOND_LOOK: inline.secondLook }),
      ...(inline.witness && { DSH_MODULATOR_WITNESS: inline.witness.join(',') }),
    };
    const patch = sh.home('modulator-patch.yml');
    const write = (text) => `import(${text(adapterUrl('dsh/index.mjs'))}).then(m => m.writeDshPatch(process.argv[1]))`;
    return {
      commands: [
        nodeCommand(sh, write, patch),
        `${sh.env(settings)}dsh --profile headless --patch ${patch} ${task}`,
      ],
      note: `Create the patch file once. In active mode, a build with changes may start ${describeChecks({ reviewModel, secondLook, witness })}.`
        + ' Each provider bills its requests and receives your changes, messages and any attached spec.'
        // Without a review by the build's own model, that rule has nothing to turn off.
        + (reviewModel || !witness ? ' Set DSH_MODULATOR_DISABLE_RULES=fresh-self-review to skip automatic review and any second look.' : '')
        + (witness?.some((name) => !isSelfReference(name)) ? ' If dsh does not have the witness provider, add DSH_MODULATOR_WITNESS_HOST=pi to use the one in Pi.' : ''),
    };
  }
  if (id === 'opencode' || id === 'kilo') {
    const kilo = id === 'kilo';
    const off = rulesOpenCodeCannotRun([...new Set([...(config.stacks ?? []), ...(config.extra_stacks ?? [])])]);
    const plugin = adapterUrl(`${id}/plugin.mjs`);
    const settings = { ...(off.length && { [`${id.toUpperCase()}_MODULATOR_DISABLE_RULES`]: off.join(',') }), MODULATOR_ROLE: 'build' };
    return {
      commands: [`${sh.env(settings)}${id} run ${task}`],
      note: `First add to ${id}.json: "plugin": [${JSON.stringify(plugin)}].${kilo ? '' : ' OpenCode 2.x: see docs/adapters/opencode-adapter.md.'}${
        off.length ? ` ${kilo ? 'Kilo Code' : 'OpenCode 1.x'} cannot hold a finish, so it needs those stack checks off to start.${kilo ? '' : ' Leave the variable out on 2.x.'}` : ''}`,
    };
  }
  if (id === 'claude' || id === 'codex') {
    const claude = id === 'claude';
    const prefix = claude ? 'CLAUDE_MODULATOR' : 'CODEX_MODULATOR';
    // Each program takes the names of its own models alone. Another provider's model reviews through Pi. The
    // Claude Code adapter runs every provider/model witness through Pi, and `self` with Claude Code.
    const provider = claude ? 'anthropic/' : 'openai/';
    const reviewer = (model) => model.startsWith(provider) ? [id, model.slice(provider.length)] : ['pi', model];
    const [program, model] = reviewModel ? reviewer(reviewModel) : [];
    const witnesses = claude ? witness : null;
    const throughPi = [...new Set([...[reviewModel, secondLook].filter((name) => name && reviewer(name)[0] === 'pi'), ...(witnesses ?? []).filter((name) => !isSelfReference(name))])];
    const hasChecks = Boolean(reviewModel || secondLook || witnesses);
    const settings = {
      ...(!claude && { CODEX_MODULATOR_ROLE: 'build' }),
      ...(inline.reviewModel && { [`${prefix}_REVIEW_CMD`]: program, [`${prefix}_REVIEW_MODEL`]: model }),
      ...(inline.secondLook && { [`${prefix}_SECOND_LOOK`]: reviewer(secondLook).join(':') }),
      ...(claude && inline.witness && { [`${prefix}_WITNESS`]: witnesses.join(',') }),
    };
    const file = sh.home(`modulator-${claude ? 'claude.json' : 'codex.toml'}`);
    const adapter = adapterUrl(`${claude ? 'claude-code' : 'codex'}/index.mjs`);
    const write = (text) => `import(${text(adapter)}).then(m => m.${claude ? 'writeClaudeSettings' : 'writeCodexHooks'}(process.argv[1]))`;
    // The hooks contain double quotes, which Windows shells do not pass on.
    const windowsCodex = !claude && shell !== 'posix';
    return {
      commands: [
        nodeCommand(sh, write, file),
        claude ? `${sh.env(settings)}claude --settings ${file}` : `${sh.env(settings)}codex${windowsCodex ? '' : ` -c "hooks=$(cat ${file})"`}`,
      ],
      note: (windowsCodex ? 'Run the first command once, then add a line to the top of config.toml in your Codex folder: hooks = followed by the text of that file. It adds hooks to every Codex session. '
        : 'Create the settings file once. It adds hooks for the sessions you start with it. ')
        + (claude ? '' : 'Codex asks you to trust them at the first start. Trust them before you use codex exec, which skips untrusted hooks without a message. ')
        + (!hasChecks ? `Reviews are off. Add ${claude ? '--review-model, --second-look or --witness' : '--review-model or --second-look'} to let a model check each build.`
          : config.mode === 'active' ? 'Each check by a model is billed by its provider, which receives your changes and messages.'
            : `Checks by a model do not run in ${config.mode} mode.`)
        + (throughPi.length && !findCommand('pi', env) ? ` ${throughPi.join(' and ')} would run through Pi, which is not on PATH, so install Pi first.` : ''),
    };
  }
  if (id === 'agy') {
    const write = (text) => `import(${text(adapterUrl('agy/index.mjs'))}).then(m => m.writeAgyPlugin(process.argv[1]))`;
    return {
      commands: [nodeCommand(sh, write, sh.home('.gemini/config/plugins/modulator')), `${sh.env({ AGY_MODULATOR_ROLE: 'build' })}agy`],
      note: 'Run the first command once. It adds an agy plugin, which runs in every agy session. Without the variable, a session gets only '
        + 'the safety and recovery rules. "agy plugin disable modulator" turns the plugin off. '
        + 'The Antigravity CLI has no model review through Modulator.',
    };
  }
  if (id === 'omp') {
    return {
      commands: [`${sh.env({ OMP_MODULATOR_ROLE: 'build' })}omp -e ${sh.quote(sourcePath('../adapters/omp/extension.mjs'))}`],
      note: 'The extension runs in this session only. It needs Node.js 22.19 or later as "node", or its path in OMP_MODULATOR_NODE. '
        + 'omp has no model review through Modulator.',
    };
  }
  if (id === 'cursor') {
    const write = (text) => `import(${text(adapterUrl('cursor/index.mjs'))}).then(m => m.writeCursorHooks(process.argv[1]))`;
    return {
      commands: [nodeCommand(sh, write, sh.cwd('.cursor/hooks.json'))],
      note: 'Run this once in the project folder, then start Cursor or its CLI there. It adds hooks with the path of this installation, '
        + 'so do not commit them. The print mode of the CLI (-p) does not hold a finish. Cursor has no model review through Modulator.',
    };
  }
  if (id === 'cline') {
    const write = (text) => `import(${text(adapterUrl('cline/index.mjs'))}).then(m => m.writeClinePlugin(process.argv[1]))`;
    return {
      commands: [nodeCommand(sh, write, sh.cwd()), `${sh.env({ CLINE_MODULATOR_ROLE: 'build' })}cline`],
      note: 'Run the first command once in the project folder. It writes a plugin file with the path of this installation, so do not commit it. '
        + 'Only the Cline CLI runs plugins, not the editor extensions. Cline has no model review through Modulator.',
    };
  }
  if (id === 'strix') {
    return {
      commands: [`${sh.env({ STRIX_MODULATOR_ROLE: 'build' })}uv run --no-project --python ${sh.quote('>=3.12')} --with strix-agent==1.8.1 python ${sh.quote(sourcePath('../adapters/strix/launch.py'))} --target .`],
      note: 'Run it in the project folder, in place of `strix --target .`; every option of `strix` works. It needs uv, and starts the tested version of Strix in an environment of its own. '
        + 'Only a scan of a local folder has rules. Strix has no model review through Modulator.',
    };
  }
  const harness = findCommand('modulator-harness', env) ? 'modulator-harness' : `node ${sh.quote(sourcePath('./harness.mjs'))}`;
  const mode = config.mode === 'active' ? '' : ` --mode ${config.mode}`; // The harness does not read the mode in the config.
  return {
    commands: [
      `${harness} build ../spec.md${mode}${savesModels ? ' --use-user-config' : ''}${inline.reviewModel ? ` --review-model ${sh.quote(reviewModel)}` : ''}${inline.secondLook ? ` --second-look ${sh.quote(secondLook)}` : ''}${inline.witness ? ` --witness ${sh.quote(witness.join(','))}` : ''}`,
      `${harness} review main..HEAD${mode}`,
    ],
    note: 'Unattended, experimental, and uses your Pi models. A build needs a clean checkout, so commit your changes first.',
  };
}

export async function cmdInit(flags, io, env = process.env) {
  const root = resolve(flags.cwd ?? flags.repo ?? process.cwd());
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new Error(`Project directory does not exist: ${root}`);
  const configPath = join(root, MODULATOR_DIR_NAME, MODULATOR_CONFIG_FILE);
  if (!isPathInsideDir(configPath, root)) throw new Error(`Refused to write outside the project: ${configPath}`);

  const shell = flags.shell ?? detectShell(env);
  const sh = SHELLS[shell];
  const stacks = detectStacks(root);
  const listed = parseStacks(flags);
  const generated = {
    schema_version: 'pathguided-modulator-config/v2',
    // A list turns automatic detection off, so it is written only on request.
    ...(listed && { stacks: listed }),
    ...(flags.mode && { mode: flags.mode }),
  };
  // Every setting has a default, so a project needs this file only to change one.
  const writesProject = Boolean(listed || flags.mode || flags['write-repo-config'] || flags.force);
  const check = validateRepoConfig(generated);
  if (!check.ok) throw new Error(`Generated config is invalid: ${check.errors.join('; ')}`);
  const text = `${JSON.stringify(generated, null, 2)}\n`;

  const exists = Boolean(checkStoreFile(configPath));
  const unchanged = exists && readFileSync(configPath, 'utf8') === text;
  const dryRun = Boolean(flags['dry-run']);
  const found = Object.keys(HARNESSES).map((id) => ({
    id, name: HARNESSES[id], path: findCommand(id, env) ?? (id === 'cursor' ? findCommand('cursor-agent', env) : null), // The app or its CLI.
  })).filter(({ path }) => path);
  const auto = flags.witness === 'auto' ? await chooseWitness({ env, harnesses: found.map(({ id }) => id) }) : null;
  const settings = userSettings(auto ? { ...flags, witness: auto.model } : flags);
  const witness = settings.witness_models;
  const own = loadRepoConfig(root);
  if (!writesProject && !own.ok) throw new Error(`${configPath} is invalid: ${own.errors.join('; ')}`);
  const project = writesProject ? generated : own.config ?? {};
  const checkout = checkoutRoot(root);
  const atCheckout = canonicalizeRepoPath(checkout) === canonicalizeRepoPath(root);
  const checkoutProject = atCheckout ? project : loadRepoConfig(checkout).config ?? {};
  // Without a mode in the project, the user's own applies.
  const userMode = loadUserConfig({ checkout, env }).config.mode ?? 'active';
  const config = { ...project, mode: project.mode ?? userMode };
  const checkoutConfig = { ...checkoutProject, mode: checkoutProject.mode ?? userMode };
  if (writesProject && exists && !unchanged && !flags.force && !dryRun) {
    const error = `Refusing to overwrite ${configPath}. Use --dry-run to see the new config or --force to replace it.`;
    if (flags.json) io.stdout(`${JSON.stringify({ ok: false, status: 'refused', config_path: configPath, error }, null, 2)}\n`);
    else io.stderr(`${error}\n`);
    return 1;
  }
  // Before the first write, so that a user config that cannot be changed leaves the project as it was.
  const userConfig = flags['write-user-config'] ? planUserConfig({ set: settings, root, env }) : null;
  const dropped = unchanged || !writesProject ? [] : Object.keys(own.config ?? {}).filter((key) => !Object.hasOwn(generated, key));
  const status = !writesProject ? exists ? 'kept' : 'not_needed' : unchanged ? 'unchanged' : dryRun ? 'preview' : exists ? 'replaced' : 'created';
  if (status === 'created' || status === 'replaced') writeFileAtomic(configPath, text);
  if (userConfig && !dryRun) saveUserConfig(userConfig);

  const reviewModel = flags['review-model'];
  const secondLook = flags['second-look'];
  // What the user config has saved applies without an option.
  const inline = userConfig ? {} : { reviewModel, secondLook, witness };
  const hasPi = found.some(({ id }) => id === 'pi');
  const reviewsWithoutPi = found.some(({ id }) => ['dsh', 'claude', 'codex'].includes(id));
  if (hasPi) found.push({ id: 'modulator-harness', name: 'modulator-harness', path: sourcePath('./harness.mjs') });
  const harnesses = found.map((harness) => ({
    ...harness,
    ...nextSteps(harness.id, {
      config: ['pi', 'modulator-harness'].includes(harness.id) ? config : checkoutConfig,
      reviewModel, secondLook, witness, inline, savesModels: Boolean(userConfig), env, sh, shell,
    }),
  }));
  const providers = hasPi ? listPiProviders(env) : [];

  const notes = [];
  if (dropped.length) notes.push(`${dryRun ? 'Replacing the config would remove' : 'Removed'} these settings: ${dropped.join(', ')}.`);
  const missed = stacks.map(({ stack }) => stack)
    .filter((stack) => project.stacks && !project.stacks.includes(stack) && !project.extra_stacks?.includes(stack));
  if (missed.length) {
    notes.push(`The project config lists its stacks, which turns automatic detection off, and leaves out ${missed.join(', ')}. Remove "stacks" from ${configPath} to detect them.`);
  }
  if (shell !== 'posix' && found.length) notes.push('Variables that a command sets stay set in that window. Close it to end them.');
  if (!atCheckout) {
    notes.push(`dsh, Hermes, OpenCode, Kilo Code, Claude Code, Codex, the Antigravity CLI, omp, Cursor, Cline and Strix read the config at the checkout root, ${checkout}.`);
  }
  if (witness) {
    if (!hasPi) notes.push('Pi is not on PATH. Install it before running the Pi witness command.');
    for (const { id, name } of found) {
      if (['opencode', 'kilo', 'codex', 'agy', 'omp', 'cursor', 'cline', 'strix'].includes(id)) notes.push(`${name} has no witness check, so its command leaves the models out.`);
    }
    if (hasPi) notes.push('modulator-harness reads the user config only with --use-user-config.');
    notes.push('Witness models saved in the user config also run, and are billed, in dsh and Claude Code builds. DSH_MODULATOR_WITNESS="" and CLAUDE_MODULATOR_WITNESS="" turn them off there.');
    if (config.mode !== 'active') notes.push(`The witness check does not run in ${config.mode} mode.`);
    notes.push('Each witness provider bills its requests and receives the task, your messages, your changes and the files its model reads. The model can run shell commands in a copy of the project, which is not a sandbox.');
  }
  const howToSave = userConfig ? '' : ' The project config cannot store a model. To save it for every build, add --write-user-config.';
  if (secondLook) {
    if (hasPi) {
      notes.push('In active mode, a build can ask for one second look, after its review or before a witness check that replaces it. Its provider bills the request and receives the task and changes.' + howToSave);
    } else if (!reviewsWithoutPi) {
      notes.push('Pi, dsh, Claude Code and Codex are not on PATH, so no command uses --second-look.');
    }
  }
  if (reviewModel) {
    if (hasPi) {
      notes.push(`The provider of the review model bills the review and receives your code changes, spec and messages.${howToSave}`);
    } else if (!reviewsWithoutPi) {
      notes.push(`Pi, dsh, Claude Code and Codex are not on PATH, so no command uses ${reviewModel}.`);
    }
  } else if (!secondLook && !witness && providers.length > 1) {
    const names = `${providers.slice(0, 4).join(', ')}${providers.length > 4 ? ', ...' : ''}`;
    notes.push(`Pi has ${providers.length} providers (${names}). For a review by another model, add --modulator-review-model <provider/model>. Its provider bills the review and receives your code changes, spec and messages. To let another model test the finished build, run init with --witness auto or --witness <provider/model>.`);
  }

  // Loads the extension from this checkout, so it also works before `pi install`.
  const witnessCommand = witness
    && `pi -e ${sh.quote(sourcePath('../../extensions/modulator.ts'))} ${piBuildArgs(inline, sh)}`;
  const userPath = userConfig?.path ?? userConfigPath(env);
  const userStatus = userConfig && (dryRun && userConfig.text ? 'preview' : userConfig.status);

  if (flags.json) {
    io.stdout(`${JSON.stringify({
      ok: true, status, dry_run: dryRun, repo_path: root, config_path: configPath, config,
      detected_stacks: stacks, shell, harnesses, pi_providers: providers, review_model: reviewModel ?? null, second_look: secondLook ?? null,
      witness: witness ? { models: witness, command: witnessCommand } : null,
      witness_auto: auto,
      user_config: witness || userConfig ? {
        path: userPath, status: userStatus ?? 'not_written', settings, backup_path: (!dryRun && userConfig?.backupPath) || null,
      } : null,
      notes,
    }, null, 2)}\n`);
    return 0;
  }
  const title = {
    created: `Created ${configPath}`,
    replaced: `Replaced ${configPath}`,
    unchanged: `${configPath} is up to date`,
    kept: `Kept ${configPath} as it is`,
    not_needed: 'This project needs no config file. To share a mode or a list of stacks with your team, use --mode or --stack.',
    preview: `Dry run. ${exists ? 'With --force, init would replace' : 'Init would create'} ${configPath}:\n${text.trimEnd()}`,
  }[status];
  const snippet = JSON.stringify(settings);
  const saved = userConfig ? {
    created: [`Created ${userPath} with ${snippet}`],
    updated: [`Updated ${userPath} with ${snippet}`, `  # The previous version is in ${userConfig.backupPath}.`],
    unchanged: [`${userPath} already has ${snippet}`],
    preview: [`Dry run. Init would ${userConfig.previous === undefined ? 'create' : 'update'} ${userPath} with ${snippet}`],
  }[userStatus].concat(
    '  # Every harness uses these settings, as far as it has the check. Flags and environment variables come first.',
  ) : [];
  const setup = witness ? [
    '', `Witness check (${witness.every(isSelfReference) ? "a new session of the build's own model" : 'another model'} tries to break the finished build with probes that Modulator runs again)`,
    ...(auto ? [`  # --witness auto chose ${auto.model}. ${auto.reason}`] : []),
    '  # For one Pi session, without installing:', `  ${witnessCommand}`,
    ...(userConfig ? [] : userPath
      ? [`  # For every Pi, dsh and Claude Code build, add this to ${userPath}, or run init again with --write-user-config:`, `  ${snippet}`]
      : ['  # MODULATOR_USER_CONFIG is empty, so no harness reads a user config. Unset it to save the models there.']),
  ] : [];
  const cli = findCommand('modulator', env) ? 'modulator' : `node ${sh.quote(sourcePath('./modulator.mjs'))}`;
  io.stdout([
    title,
    project.stacks ? `Stacks (from the project config): ${project.stacks.join(', ') || 'none'}`
      : `Detected stacks (automatic): ${stacks.map(({ stack, file }) => `${stack} (${file})`).join(', ') || 'none yet, so the general rules apply'} — updates as languages are added`,
    `Mode:   ${config.mode}`,
    ...harnesses.flatMap(({ name, commands, note }) => ['', name, ...commands.map((command) => `  ${command}`), `  # ${note}`]),
    ...(harnesses.length ? [] : ['', 'No harness found on PATH (looked for pi, dsh, opencode, kilo, claude, codex, agy, omp, cursor, cline, strix, hermes). Install one, then run init again.']),
    ...setup,
    ...(saved.length ? ['', ...saved] : []),
    ...(notes.length ? ['', ...notes.map((note) => `Note: ${note}`)] : []),
    '',
    `After a session, run: ${cli} summary`,
    '',
  ].join('\n'));
  return 0;
}
