// `modulator init`: write a minimal `.modulator/config.json` and print the commands for each installed harness.
import { accessSync, constants, existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkoutRoot } from '../adapters/dsh/index.mjs';
import { buildOpenCodeAdapterCapabilities } from '../adapters/opencode/index.mjs';
import { checkRuleCapabilities } from '../contracts/index.mjs';
import { detectStacks } from '../packs/detect-stacks.mjs';
import {
  MODULATOR_CONFIG_FILE, MODULATOR_DIR_NAME, loadBundledPacks, loadRepoConfig, redactText, validateRepoConfig,
} from '../packs/index.mjs';
import { canonicalizeRepoPath, checkStoreFile, isPathInsideDir, writeFileAtomic } from '../packs/local-files.mjs';

const HARNESSES = Object.freeze({ pi: 'Pi', dsh: 'DeepSeek Harness', opencode: 'OpenCode', claude: 'Claude Code' });
const RE_MODEL = /^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.:@/+-]*$/; // No character that a shell would expand.
const RE_PROVIDER = /^[A-Za-z0-9][\w.-]{0,63}$/;
const sourcePath = (path) => fileURLToPath(new URL(path, import.meta.url));

/** Check the values that `init` prints inside shell commands. */
export function checkInitFlags(flags) {
  if (flags['state-dir'] !== undefined) throw new Error('Invalid option for init: --state-dir');
  if (flags.cwd !== undefined && flags.repo !== undefined) throw new Error('Use either --cwd or --repo');
  for (const name of ['review-model', 'second-look']) {
    if (flags[name] !== undefined && !RE_MODEL.test(flags[name])) throw new Error(`Expected --${name} <provider/model>`);
  }
}

const shellQuote = (text) => /^[\w./:@+-]+$/.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`;

/** Find a command on PATH without running it. */
function findCommand(name, env) {
  const path = Object.entries(env).find(([key]) => key.toUpperCase() === 'PATH')?.[1] ?? '';
  const names = process.platform === 'win32' ? ['.exe', '.cmd', '.bat'].map((ext) => name + ext) : [name];
  for (const dir of path.split(delimiter).filter(isAbsolute)) {
    for (const file of names.map((entry) => join(dir, entry))) {
      try {
        accessSync(file, constants.X_OK);
        if (statSync(file).isFile()) return file;
      } catch { /* Not here. */ }
    }
  }
  return null;
}

/** Names of the providers in Pi's configuration. The files also hold credentials, so nothing else leaves this function. */
export function listPiProviders(env = process.env) {
  const dir = env.PI_CODING_AGENT_DIR || join(env.HOME || homedir(), '.pi', 'agent');
  const namesIn = (file, select) => {
    try {
      return Object.keys(select(JSON.parse(readFileSync(join(dir, file), 'utf8'))) ?? {});
    } catch {
      return []; // The error is dropped because a JSON error quotes the text around it.
    }
  };
  const names = [...namesIn('auth.json', (auth) => auth), ...namesIn('models.json', (models) => models.providers)];
  return [...new Set(names)].filter((name) => RE_PROVIDER.test(name) && !redactText(name).redacted).sort();
}

/** Rules in these stack packs that stop OpenCode from starting when the config names the stack. */
function rulesOpenCodeCannotRun(stacks) {
  const capabilities = buildOpenCodeAdapterCapabilities();
  return loadBundledPacks({ stacks, includeUniversal: false }).packs
    .flatMap(({ pack }) => pack.rules)
    .filter((rule) => rule.enabled !== false && !checkRuleCapabilities(rule, capabilities).ok)
    .map((rule) => rule.id);
}

function nextSteps(id, { config, reviewModel, secondLook, env }) {
  const task = '"Implement and verify the change"';
  if (id === 'pi') {
    const piReviewer = reviewModel ?? secondLook;
    return {
      commands: [
        'pi install git:github.com/PathGuided/modulator',
        `pi --modulator-role build${piReviewer ? ` --modulator-review-model ${piReviewer}` : ''}`,
      ],
      note: `Install once. The build role turns on finish checks${config.mode === 'active' ? ' and may start one review, billed by your provider' : ''}.`,
    };
  }
  if (id === 'dsh') {
    const settings = [
      'MODULATOR_ROLE=build',
      reviewModel && `DSH_MODULATOR_REVIEW_MODEL=${reviewModel}`,
      secondLook && `DSH_MODULATOR_SECOND_LOOK=${secondLook}`,
    ].filter(Boolean).join(' ');
    const lines = ['- insert:', '    - id: modulator', `      name: ${JSON.stringify(sourcePath('../adapters/dsh/plugin.mjs'))}`];
    return {
      commands: [
        `printf '%s\\n' ${lines.map(shellQuote).join(' ')} > "$HOME/modulator-patch.yml"`,
        `${settings} dsh --profile headless --patch "$HOME/modulator-patch.yml" ${task}`,
      ],
      note: 'Create the patch file once. In active mode, a build with changes may start one automatic review'
        + (secondLook ? ' and a separate second look' : '')
        + '. Each provider bills its requests and receives your changes, messages and any attached spec.'
        + ' Set DSH_MODULATOR_DISABLE_RULES=fresh-self-review to skip automatic review and any second look.',
    };
  }
  if (id === 'opencode') {
    const off = rulesOpenCodeCannotRun(config.stacks ?? []);
    const plugin = pathToFileURL(sourcePath('../adapters/opencode/plugin.mjs')).href;
    return {
      commands: [`${off.length ? `OPENCODE_MODULATOR_DISABLE_RULES=${off.join(',')} ` : ''}MODULATOR_ROLE=build opencode run ${task}`],
      note: `First add to opencode.json: "plugin": [${JSON.stringify(plugin)}]. OpenCode 2.x: see docs/adapters/opencode-adapter.md.${
        off.length ? ' OpenCode cannot hold a finish, so it needs those stack checks off to start.' : ''}`,
    };
  }
  if (id === 'claude') {
    // Claude Code takes the model name alone. Another provider's model reviews through Pi.
    const reviewer = (model) => model.startsWith('anthropic/') ? ['claude', model.slice('anthropic/'.length)] : ['pi', model];
    const [program, model] = reviewModel ? reviewer(reviewModel) : [];
    const throughPi = [reviewModel, secondLook].filter((name) => name && reviewer(name)[0] === 'pi');
    const settings = [
      program && `CLAUDE_MODULATOR_REVIEW_CMD=${program} CLAUDE_MODULATOR_REVIEW_MODEL=${model}`,
      secondLook && `CLAUDE_MODULATOR_SECOND_LOOK=${reviewer(secondLook).join(':')}`,
    ].filter(Boolean).join(' ');
    const adapter = pathToFileURL(sourcePath('../adapters/claude-code/index.mjs')).href;
    const print = `import(${JSON.stringify(adapter)}).then(m => console.log(JSON.stringify(m.buildClaudeSettingsSnippet({ role: "build" }), null, 2)))`;
    return {
      commands: [
        `node -e ${shellQuote(print)} > "$HOME/modulator-claude.json"`,
        `${settings ? `${settings} ` : ''}claude --settings "$HOME/modulator-claude.json"`,
      ],
      note: 'Create the settings file once. It adds hooks for the sessions you start with it. '
        + (!settings ? 'Reviews are off. Add --review-model or --second-look to turn them on.'
          : config.mode === 'active' ? 'Each review is billed by its provider and receives your changes and messages.'
            : `Reviews do not run in ${config.mode} mode.`)
        + (throughPi.length && !findCommand('pi', env) ? ` ${throughPi.join(' and ')} would review through Pi, which is not on PATH, so install Pi first.` : ''),
    };
  }
  const harness = findCommand('modulator-harness', env) ? 'modulator-harness' : `node ${shellQuote(sourcePath('./harness.mjs'))}`;
  const mode = config.mode === 'active' ? '' : ` --mode ${config.mode}`; // The harness does not read the mode in the config.
  return {
    commands: [
      `${harness} build ../spec.md${mode}${reviewModel ? ` --review-model ${reviewModel}` : ''}${secondLook ? ` --second-look ${secondLook}` : ''}`,
      `${harness} review main..HEAD${mode}`,
    ],
    note: 'Unattended, experimental, and uses your Pi models. A build needs a clean checkout, so commit .modulator/config.json first.',
  };
}

export function cmdInit(flags, io, env = process.env) {
  const root = resolve(flags.cwd ?? flags.repo ?? process.cwd());
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new Error(`Project directory does not exist: ${root}`);
  const configPath = join(root, MODULATOR_DIR_NAME, MODULATOR_CONFIG_FILE);
  if (!isPathInsideDir(configPath, root)) throw new Error(`Refused to write outside the project: ${configPath}`);

  const stacks = detectStacks(root);
  const config = {
    schema_version: 'pathguided-modulator-config/v2',
    // An empty list would turn automatic detection off for a stack that is added later.
    ...(stacks.length ? { stacks: stacks.map(({ stack }) => stack) } : {}),
    mode: flags.mode ?? 'active',
  };
  const check = validateRepoConfig(config);
  if (!check.ok) throw new Error(`Generated config is invalid: ${check.errors.join('; ')}`);
  const text = `${JSON.stringify(config, null, 2)}\n`;

  const exists = Boolean(checkStoreFile(configPath));
  const unchanged = exists && readFileSync(configPath, 'utf8') === text;
  const dryRun = Boolean(flags['dry-run']);
  if (exists && !unchanged && !flags.force && !dryRun) {
    const error = `Refusing to overwrite ${configPath}. Use --dry-run to see the new config or --force to replace it.`;
    if (flags.json) io.stdout(`${JSON.stringify({ ok: false, status: 'refused', config_path: configPath, error }, null, 2)}\n`);
    else io.stderr(`${error}\n`);
    return 1;
  }
  const dropped = unchanged ? [] : Object.keys(loadRepoConfig(root).config ?? {}).filter((key) => !Object.hasOwn(config, key));
  const status = unchanged ? 'unchanged' : dryRun ? 'preview' : exists ? 'replaced' : 'created';
  if (status === 'created' || status === 'replaced') writeFileAtomic(configPath, text);

  const reviewModel = flags['review-model'];
  const secondLook = flags['second-look'];
  const found = Object.keys(HARNESSES).map((id) => ({ id, name: HARNESSES[id], path: findCommand(id, env) })).filter(({ path }) => path);
  const hasPi = found.some(({ id }) => id === 'pi');
  const reviewsWithoutPi = found.some(({ id }) => id === 'dsh' || id === 'claude');
  if (hasPi) found.push({ id: 'modulator-harness', name: 'modulator-harness', path: sourcePath('./harness.mjs') });
  const harnesses = found.map((harness) => ({ ...harness, ...nextSteps(harness.id, { config, reviewModel, secondLook, env }) }));
  const providers = hasPi ? listPiProviders(env) : [];

  const notes = [];
  if (dropped.length) notes.push(`${dryRun ? 'Replacing the config would remove' : 'Removed'} these settings: ${dropped.join(', ')}.`);
  if (stacks.length) notes.push('The stacks list replaces automatic detection. Run "modulator init --force" after you add a stack.');
  const checkout = checkoutRoot(root);
  if (canonicalizeRepoPath(checkout) !== canonicalizeRepoPath(root)) {
    notes.push(`dsh, OpenCode and Claude Code read the config of the checkout root, ${checkout}, not of this folder.`);
  }
  if (secondLook) {
    if (hasPi) {
      notes.push('The harness can ask for a second look after a passing review in active mode. Its provider bills the request and receives the task and changes.');
      notes.push(reviewModel
        ? 'Pi has one review and uses --review-model.'
        : `Pi has no separate second look. Its command uses ${secondLook} for the review instead.`);
    } else if (!reviewsWithoutPi) {
      notes.push('Pi, dsh and Claude Code are not on PATH, so no command uses --second-look.');
    }
  }
  if (reviewModel) {
    if (hasPi) {
      notes.push('The config cannot store a review model. Pass the flag, or set PI_MODULATOR_REVIEW_MODEL for Pi. Its provider bills the review and receives your code changes, spec and messages.');
    } else if (!reviewsWithoutPi) {
      notes.push(`Pi, dsh and Claude Code are not on PATH, so no command uses ${reviewModel}.`);
    }
  } else if (!secondLook && providers.length > 1) {
    const names = `${providers.slice(0, 4).join(', ')}${providers.length > 4 ? ', ...' : ''}`;
    notes.push(`Pi has ${providers.length} providers (${names}). For a review by another model, add --modulator-review-model <provider/model>. Its provider bills the review and receives your code changes, spec and messages.`);
  }

  if (flags.json) {
    io.stdout(`${JSON.stringify({
      ok: true, status, dry_run: dryRun, repo_path: root, config_path: configPath, config,
      detected_stacks: stacks, harnesses, pi_providers: providers, review_model: reviewModel ?? null, second_look: secondLook ?? null, notes,
    }, null, 2)}\n`);
    return 0;
  }
  const title = {
    created: `Created ${configPath}`,
    replaced: `Replaced ${configPath}`,
    unchanged: `${configPath} is up to date`,
    preview: `Dry run. ${exists ? 'With --force, init would replace' : 'Init would create'} ${configPath}:\n${text.trimEnd()}`,
  }[status];
  const cli = findCommand('modulator', env) ? 'modulator' : `node ${shellQuote(sourcePath('./modulator.mjs'))}`;
  io.stdout([
    title,
    `Stacks: ${stacks.map(({ stack, file }) => `${stack} (${file})`).join(', ') || 'none found, so the general rules apply'}`,
    `Mode:   ${config.mode}`,
    ...harnesses.flatMap(({ name, commands, note }) => ['', name, ...commands.map((command) => `  ${command}`), `  # ${note}`]),
    ...(harnesses.length ? [] : ['', 'No harness found on PATH (looked for pi, dsh, opencode, claude). Install one, then run init again.']),
    ...(notes.length ? ['', ...notes.map((note) => `Note: ${note}`)] : []),
    '',
    `After a session, run: ${cli} summary`,
    '',
  ].join('\n'));
  return 0;
}
