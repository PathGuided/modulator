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
const REPOSITORY = 'https://github.com/PathGuided/modulator.git';
/** The folder in the home folder where the user builds the plugins, and the harnesses that install theirs from it. */
const PLUGINS = 'modulator-plugins';
const USE_PLUGINS = ['claude', 'codex', 'agy', 'cursor', 'dsh', 'hermes'];

/** The way to work with every harness. */
const workflow = (prefix, place = 'In a session') =>
  `${place}, type ${prefix}spec <goal>, then ${prefix}build <spec.md>.`;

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

function piReviewArgs({ reviewModel, secondLook, witness }, sh) {
  return [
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
  const active = config.mode === 'active';
  const plugin = (host) => sh.home(`${PLUGINS}/${host}`);
  if (id === 'pi') {
    return {
      commands: ['pi install git:github.com/PathGuided/modulator', ['pi', piReviewArgs(inline, sh)].filter(Boolean).join(' ')],
      note: `${workflow('/skill:modulator-')}${active ? ` A build may start ${describeChecks({ reviewModel, secondLook, witness })}, billed by your provider.` : ''}`,
    };
  }
  if (id === 'hermes') {
    return {
      commands: [
        'plugins="${HERMES_HOME:-$HOME/.hermes}/plugins"',
        `mkdir -p "$plugins" && mkdir "$plugins/modulator" && cp -R ${SHELLS.posix.home(`${PLUGINS}/hermes/.`)} "$plugins/modulator" && hermes plugins enable modulator`,
        'hermes',
      ],
      note: `${shell === 'posix' ? '' : 'Run these commands in Git Bash or WSL. '}${workflow('/modulator:')}`
        + ' If "$plugins/modulator" already exists, move it aside before installing.'
        + (active ? ' A build may start one review, billed by your provider.' : ''),
    };
  }
  if (id === 'dsh') {
    const settings = {
      ...(inline.reviewModel && { DSH_MODULATOR_REVIEW_MODEL: inline.reviewModel }),
      ...(inline.secondLook && { DSH_MODULATOR_SECOND_LOOK: inline.secondLook }),
      ...(inline.witness && { DSH_MODULATOR_WITNESS: inline.witness.join(',') }),
    };
    return {
      commands: [
        `dsh plugin --profile web add ${plugin('dsh')}`,
        `dsh plugin --profile headless add ${plugin('dsh')}`,
        `${sh.env(settings)}dsh --profile headless "/modulator-build spec.md"`,
      ],
      note: `${workflow('/modulator-', 'On the web page')} In active mode, a build with changes may start ${describeChecks({ reviewModel, secondLook, witness })}.`
        + ' Each provider bills its requests and receives your changes, messages and any attached spec.'
        // Without a review by the build's own model, that rule has nothing to turn off.
        + (reviewModel || !witness ? ' Set DSH_MODULATOR_DISABLE_RULES=fresh-self-review to skip automatic review and any second look.' : '')
        + (witness?.some((name) => !isSelfReference(name)) ? ' If dsh does not have the witness provider, add DSH_MODULATOR_WITNESS_HOST=pi to use the one in Pi.' : ''),
    };
  }
  if (id === 'opencode' || id === 'kilo') {
    const kilo = id === 'kilo';
    const off = rulesOpenCodeCannotRun([...new Set([...(config.stacks ?? []), ...(config.extra_stacks ?? [])])]);
    const settings = off.length ? { [`${id.toUpperCase()}_MODULATOR_DISABLE_RULES`]: off.join(',') } : {};
    const source = kilo ? 'git:github.com/PathGuided/modulator#src/adapters/kilo' : `git+${REPOSITORY}`;
    return {
      commands: [`${id} plugin ${sh.quote(source)} --global`, `${sh.env(settings)}${id}`],
      note: `${workflow('/modulator-')}${kilo ? '' : ` On OpenCode 2.x, install with "opencode plugin add ${source}".`} ${
        kilo ? 'Kilo Code' : 'OpenCode 1.x'} cannot hold a finish${off.length ? `, so it needs those stack checks off to start.${kilo ? '' : ' Leave the variable out on 2.x.'}` : '.'}`,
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
      ...(inline.reviewModel && { [`${prefix}_REVIEW_CMD`]: program, [`${prefix}_REVIEW_MODEL`]: model }),
      ...(inline.secondLook && { [`${prefix}_SECOND_LOOK`]: reviewer(secondLook).join(':') }),
      ...(claude && inline.witness && { [`${prefix}_WITNESS`]: witnesses.join(',') }),
    };
    return {
      commands: [
        `${id} plugin marketplace add ${sh.home(PLUGINS)}`,
        `${id} plugin ${claude ? 'install' : 'add'} modulator@pathguided`,
        `${sh.env(settings)}${id}`,
      ],
      note: workflow(claude ? '/modulator:' : '$modulator:')
        + (claude ? '' : ' Codex asks you to trust the hooks at the next start. Trust them before you use codex exec, which skips untrusted hooks without a message.')
        + (!hasChecks ? ` Reviews are off. Add ${claude ? '--review-model, --second-look or --witness' : '--review-model or --second-look'} to let a model check each build.`
          : active ? ' Each check by a model is billed by its provider, which receives your changes and messages.'
            : ` Checks by a model do not run in ${config.mode} mode.`)
        + (throughPi.length && !findCommand('pi', env) ? ` ${throughPi.join(' and ')} would run through Pi, which is not on PATH, so install Pi first.` : ''),
    };
  }
  if (id === 'agy') {
    return {
      commands: [`agy plugin install ${plugin('agy')}`, 'agy'],
      note: `${workflow('/modulator:')} To see what Modulator does, type this once in agy: /statusline node ~/.gemini/config/plugins/modulator/src/adapters/agy/status.mjs. `
        + 'The Antigravity CLI has no model review through Modulator.',
    };
  }
  if (id === 'omp') {
    return {
      commands: ['omp plugin install github:PathGuided/modulator', 'omp'],
      note: `${workflow('/modulator-')} It needs Node.js 22.19 or later as "node", or its path in OMP_MODULATOR_NODE. omp has no model review through Modulator.`,
    };
  }
  if (id === 'cursor') {
    const copy = (text) => [
      `const { cpSync, mkdirSync } = require(${text('fs')})`,
      'const [source, target] = process.argv.slice(1)',
      `mkdirSync(require(${text('path')}).dirname(target), { recursive: true })`,
      'mkdirSync(target)',
      'cpSync(source, target, { recursive: true })',
    ].join('; ');
    const write = (text) => `import(${text(adapterUrl('cursor/index.mjs'))}).then(m => m.writeCursorHooks(process.argv[1]))`;
    return {
      commands: [
        nodeCommand(sh, copy, plugin('cursor'), sh.home('.cursor/plugins/local/modulator')),
        nodeCommand(sh, write, sh.cwd('.cursor/hooks.json')),
      ],
      note: `If ~/.cursor/plugins/local/modulator already exists, move it aside before installing. Restart Cursor after the first command. ${workflow('/modulator-')} The Cursor CLI ignores the finish hook of a plugin, so for the CLI also run the second command in the project folder. `
        + 'It writes hooks with the path of this installation, so do not commit them. The print mode of the CLI (-p) does not hold a finish. Cursor has no model review through Modulator.',
    };
  }
  if (id === 'cline') {
    return {
      commands: [`cline plugin install ${REPOSITORY}`, 'cline'],
      note: `${workflow('/modulator-')} Tested in the Cline CLI only, not in the editor extensions. Cline has no model review through Modulator.`,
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
  const pluginUsers = found.filter(({ id }) => USE_PLUGINS.includes(id)).map(({ name }) => name);
  const plugins = pluginUsers.length ? {
    command: `node ${sh.quote(sourcePath('../../scripts/build-plugin.mjs'))} ${sh.home(PLUGINS)}`, harnesses: pluginUsers,
  } : null;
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
    && `pi -e ${sh.quote(sourcePath('../../extensions/modulator.ts'))} --modulator-role build ${piReviewArgs(inline, sh)}`.trimEnd();
  const userPath = userConfig?.path ?? userConfigPath(env);
  const userStatus = userConfig && (dryRun && userConfig.text ? 'preview' : userConfig.status);

  if (flags.json) {
    io.stdout(`${JSON.stringify({
      ok: true, status, dry_run: dryRun, repo_path: root, config_path: configPath, config,
      detected_stacks: stacks, shell, plugins, harnesses, pi_providers: providers, review_model: reviewModel ?? null, second_look: secondLook ?? null,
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
    ...(plugins ? ['', `First, build the plugins for ${plugins.harnesses.join(', ')}`, `  ${plugins.command}`,
      '  # Build into a new or empty folder, and keep it: Claude Code and dsh run the plugin from there. The guide of each agent says how to update.'] : []),
    ...harnesses.flatMap(({ name, commands, note }) => ['', name, ...commands.map((command) => `  ${command}`), `  # ${note}`]),
    ...(harnesses.length ? [] : ['', 'No harness found on PATH (looked for pi, dsh, opencode, kilo, claude, codex, agy, omp, cursor, cline, strix, hermes). Install one, then run init again.']),
    ...(harnesses.length && config.mode === 'active' ? ['', `Install once. The build command turns the finish checks on for its session. To turn them on in every session, run: ${cli} config set role build`] : []),
    ...setup,
    ...(saved.length ? ['', ...saved] : []),
    ...(notes.length ? ['', ...notes.map((note) => `Note: ${note}`)] : []),
    '',
    `After a session, run: ${cli} summary`,
    '',
  ].join('\n'));
  return 0;
}
