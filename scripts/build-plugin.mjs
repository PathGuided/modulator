#!/usr/bin/env node
// Write the installable plugins into a new folder: node scripts/build-plugin.mjs <out folder>
//
// Each host gets a folder of its own. One shared folder cannot work: Claude Code and Antigravity always read
// `skills/`, but need other command names and tool names in it, and Codex and Cursor read a `hooks/hooks.json`
// that is meant for Claude Code. With Codex, a shared folder would also ask for a new review of the hooks
// after a change that only concerns another host.
// The files are copies, because Codex leaves out symbolic links when it installs a plugin.
// Pure Node >=22.19 ESM, zero external dependencies.

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAgyHooks } from '../src/adapters/agy/index.mjs';
import { buildClaudeHooks } from '../src/adapters/claude-code/index.mjs';
import { CODEX_HOOK_EVENTS } from '../src/adapters/codex/index.mjs';
import { buildCursorHooks } from '../src/adapters/cursor/index.mjs';
import { DSH_ENGINE_RANGE } from '../src/adapters/dsh/index.mjs';
import { SCHEMA_PATHS } from '../src/contracts/schemas.mjs';
import { DEFAULT_BUNDLED_PACKS_DIR } from '../src/packs/loader.mjs';
import { WORKFLOW_COMMANDS } from '../src/workflow/commands.mjs';
import { renderSpecSkill } from '../src/workflow/spec-skills.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const MANIFEST = {
  name: 'modulator',
  version: pkg.version,
  description: 'Write a spec, build it and review it with your coding agent. Modulator holds the finish of a build until the checks of your project pass.',
  author: { name: 'PathGuided', url: pkg.homepage },
  homepage: pkg.homepage,
  repository: pkg.repository.url.replace(/\.git$/, ''),
  license: pkg.license,
};
const MARKETPLACE = 'pathguided';

/**
 * One entry for each host. `entry` is the program whose imports the plugin needs, and `also` a second one.
 * `files` gives the JSON files of the host, and `skill` is the host for `renderSpecSkill`. Skill names have no prefix where the host
 * puts the name of the plugin before them. `note` is what the README says about the limits of the host.
 * `copy` names what else the plugin takes from the repository, and where it goes. Such a host needs no
 * skills from here: Hermes has its own in the repository, and the dsh plugin reads those of Pi.
 * `install` has the commands for the README, which take the folder that the user builds into as `~/modulator-plugins`.
 * `runs` replaces what the README says about the program, for a host where it is no hook.
 */
const TARGETS = {
  'claude-code': {
    entry: 'src/adapters/claude-code/hook.mjs',
    files: (entry) => ({
      '.claude-plugin/plugin.json': { ...MANIFEST, displayName: 'Modulator' },
      'hooks/hooks.json': { hooks: buildClaudeHooks(`\${CLAUDE_PLUGIN_ROOT}/${entry}`) },
    }),
    install: ['claude plugin marketplace add ~/modulator-plugins', 'claude plugin install modulator@pathguided'],
    skill: {
      hostName: 'Claude Code', skillName: (name) => name, command: (name) => `/modulator:${name}`,
      tools: { read: 'Read', edit: 'Edit', write: 'Write', bash: 'Bash', grep: 'Grep', find: 'Glob', oldText: 'old_string' },
    },
  },
  codex: {
    entry: 'src/adapters/codex/hook.mjs',
    files: (entry) => ({
      '.codex-plugin/plugin.json': {
        ...MANIFEST,
        hooks: './hooks/codex-hooks.json',
        interface: { displayName: 'Modulator', shortDescription: 'Spec, build and review with finish checks', developerName: 'PathGuided', category: 'Developer Tools' },
      },
      'hooks/codex-hooks.json': {
        hooks: Object.fromEntries(Object.entries(CODEX_HOOK_EVENTS).map(([event, { matcher, timeout }]) => [event, [{
          ...(matcher ? { matcher } : {}),
          hooks: [{ type: 'command', command: `node "\${PLUGIN_ROOT}/${entry}"`, timeout }],
        }]])),
      },
    }),
    install: ['codex plugin marketplace add ~/modulator-plugins', 'codex plugin add modulator@pathguided'],
    skill: {
      hostName: 'Codex', skillName: (name) => name, command: (name) => `$modulator:${name}`,
      tools: { read: 'cat', edit: 'apply_patch', write: 'apply_patch', bash: 'shell', grep: 'rg', find: 'rg --files' },
    },
    note: 'Codex asks you to review the hooks at the next start, and again after each update. Until you trust them, `$modulator:build` runs without checks. An update also stops the checks of open sessions, so start a new session after it.',
    // Codex has its own setting for a skill that only the user starts.
    skillFiles: { 'agents/openai.yaml': 'policy:\n  allow_implicit_invocation: false\n' },
  },
  cursor: {
    entry: 'src/adapters/cursor/hook.mjs',
    files: (entry) => ({
      '.cursor-plugin/plugin.json': { ...MANIFEST, author: { name: MANIFEST.author.name }, hooks: './hooks/cursor-hooks.json' },
      // Cursor runs `stop` in the folder of the project, so the path must not be relative.
      'hooks/cursor-hooks.json': { version: 1, hooks: mapValues(buildCursorHooks(`"\${CURSOR_PLUGIN_ROOT}/${entry}"`), (hook) => [hook]) },
    }),
    install: ['mkdir -p ~/.cursor/plugins/local && mkdir ~/.cursor/plugins/local/modulator && cp -R ~/modulator-plugins/cursor/. ~/.cursor/plugins/local/modulator'],
    update: 'If `~/.cursor/plugins/local/modulator` already exists, move it aside before installing.',
    skill: {
      hostName: 'Cursor', command: (name) => `/modulator-${name}`,
      tools: { read: 'Read', edit: 'Write', write: 'Write', bash: 'Shell', grep: 'Grep' },
    },
    note: 'The Cursor CLI ignores the finish hook of a plugin, so nothing holds the finish there. The [Cursor guide](https://github.com/PathGuided/modulator/blob/main/docs/adapters/cursor-adapter.md) has a setup that does.',
  },
  agy: {
    entry: 'src/adapters/agy/hook.mjs',
    also: 'src/adapters/agy/status.mjs',
    files: (entry) => ({
      'plugin.json': { $schema: 'https://antigravity.google/schemas/v1/plugin.json', ...MANIFEST, displayName: 'Modulator' },
      // `agy` runs hooks in the folder of the plugin and has no variable for it.
      'hooks.json': buildAgyHooks(`node ./${entry}`),
    }),
    install: ['agy plugin install ~/modulator-plugins/agy'],
    skill: {
      hostName: 'Antigravity CLI', skillName: (name) => name, command: (name) => `/modulator:${name}`,
      tools: { read: 'read_file', edit: 'edit_file', write: 'write_file', bash: 'run_command', grep: 'grep_search', find: 'find_by_name', oldText: 'Target' },
    },
    note: '`/modulator:build` turns the checks on for the session. To see what Modulator did, type this once: `/statusline node ~/.gemini/config/plugins/modulator/src/adapters/agy/status.mjs`',
  },
  hermes: {
    entry: 'src/adapters/hermes/bridge.mjs',
    copy: Object.fromEntries(['__init__.py', 'review.py', 'commands'].map((name) => [`src/adapters/hermes/${name}`, name])),
    // Hermes reads `plugin.yaml`. A `package.json` here would make it install npm packages.
    files: () => ({
      'plugin.yaml': readFileSync(join(ROOT, 'src/adapters/hermes/plugin.yaml'), 'utf8')
        .replace(/^version: .+$/m, `version: ${pkg.version}`),
    }),
    install: ['plugins="${HERMES_HOME:-$HOME/.hermes}/plugins"', 'mkdir -p "$plugins" && mkdir "$plugins/modulator" && cp -R ~/modulator-plugins/hermes/. "$plugins/modulator" && hermes plugins enable modulator'],
    update: 'If `$plugins/modulator` already exists, move it aside before installing.',
    skill: { hostName: 'Hermes', command: (name) => `/modulator:${name}` },
    runs: 'The plugin starts a local Node.js program in the project of a session. It can refuse a tool call or hold a finish. At the end of a build, a read-only reviewer checks the change with your Hermes model, and your provider bills it.',
  },
  dsh: {
    entry: 'src/adapters/dsh/plugin.mjs',
    also: 'src/adapters/dsh/client.js',
    copy: { 'pi-skills': 'pi-skills' },
    files: (entry) => ({
      'package.json': {
        ...MANIFEST,
        name: 'dsh-modulator',
        type: 'module',
        engines: { ...pkg.engines, dsh: DSH_ENGINE_RANGE },
        exports: {
          '.': `./${entry}`, './client': './src/adapters/dsh/client.js',
          './cordis.patch.yml': './cordis.patch.yml', './locale/*.json': './locale/*.json', './package.json': './package.json',
        },
        files: ['src', 'packs', 'schema', 'pi-skills', 'locale', 'cordis.patch.yml', 'NOTICE'],
        dsh: {
          bundle: { patch: './cordis.patch.yml' },
          client: { platform: 'web', inject: ['locale', 'ui-conversation', 'ui-plugin-manager', 'ui-renderer', 'ui-settings'].map((name) => `@deepseek-ai/dsh-client-${name}`) },
        },
        peerDependencies: { '@deepseek-ai/schemastery': '*' },
        peerDependenciesMeta: { '@deepseek-ai/schemastery': { optional: true } },
      },
      'cordis.patch.yml': '- insert:\n    - id: modulator\n      name: dsh-modulator\n',
      'locale/en.json': { meta: { title: 'Modulator', description: 'Checks that a build is finished before the agent stops' } },
      'locale/zh.json': { meta: { title: 'Modulator', description: '在 Agent 结束之前检查构建是否完成' } },
    }),
    install: ['dsh plugin --profile web add ~/modulator-plugins/dsh', 'dsh plugin --profile headless add ~/modulator-plugins/dsh'],
    skill: { hostName: 'dsh', command: (name) => `/modulator-${name}` },
    note: 'The installer can say that the `skills` of this package wait for approval. The commands work without it.',
    runs: 'The plugin runs inside `dsh`. It can refuse a tool call or hold a finish. At the end of a build, it starts a second `dsh` that reviews the change with your model, and your provider bills it.',
  },
};

function mapValues(object, change) {
  return Object.fromEntries(Object.entries(object).map(([key, value]) => [key, change(value)]));
}

// Only the reviews of the Pi extension load the first, and no plugin starts one. A target that reads `pi-skills` copies it.
const NOT_NEEDED = ['extensions/modulator.ts', 'pi-skills'];
const RE_REFERENCE = /\b(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"\n]+)['"]|new URL\(\s*['"](\.{1,2}\/[^'"\n]+)['"],\s*import\.meta\.url/g;

/** Every file that `entry` can load or start: its imports, and the files that it names relative to itself. */
function findProgram(entry, found = new Set()) {
  if (found.has(entry)) return found;
  found.add(entry);
  const code = readFileSync(join(ROOT, entry), 'utf8').replace(/^\s*(?:\/?\*|\/\/).*$/gm, '');
  for (const [, imported, named] of code.matchAll(RE_REFERENCE)) {
    const path = resolve(ROOT, dirname(entry), imported ?? named);
    const file = relative(ROOT, path).replaceAll('\\', '/');
    if (NOT_NEEDED.includes(file) || path.startsWith(DEFAULT_BUNDLED_PACKS_DIR)) continue;
    if (!/\.m?js$/.test(file)) throw new Error(`${entry} uses ${file}. Add it to this script, or to NOT_NEEDED.`);
    findProgram(file, found);
  }
  return found;
}

/** The rule packs and schemas, which the program finds next to `src/`. */
const findData = () => [
  ...readdirSync(DEFAULT_BUNDLED_PACKS_DIR, { recursive: true }).filter((name) => name.endsWith('.json')).map((name) => join(DEFAULT_BUNDLED_PACKS_DIR, name)),
  ...Object.values(SCHEMA_PATHS),
].map((path) => relative(ROOT, path));

const HOOKS_RUN = 'The plugin starts a local Node.js program when a session starts, before and after tool calls, and when the agent finishes. The program reads the project and runs with your permissions. It can refuse a tool call or hold a finish. It sends nothing over the network, unless you configure a review by another model.';

const readme = ({ skill: { hostName, command }, install, update, note, runs = HOOKS_RUN }) => `# Modulator for ${hostName}

Modulator helps ${hostName} implement a spec. During a build, it reminds the agent of open checks and holds the finish until the checks of your project pass.

It needs Node.js ${pkg.engines.node.replace('>=', '')} or later on your \`PATH\`. If you built the plugins in \`~/modulator-plugins\`, install this one with:

\`\`\`sh
${install.join('\n')}
\`\`\`
${update ? `\n${update}\n` : ''}
| Command | Purpose |
| --- | --- |
| \`${command('spec')} <goal>\` | Write a spec |
| \`${command('build')} <spec.md>\` | Build it |
| \`${command('review')} <spec.md>\` | Review the result |
${note ? `\n${note}\n` : ''}
${runs}

The records are in \`~/.local/state/modulator\`. They stay after you remove the plugin.

Set \`MODULATOR_MODE=off\` to turn it off. The [guide](${MANIFEST.repository}/tree/main/docs/adapters) describes the other settings and the limits.
`;

const out = process.argv[2] && resolve(process.argv[2]);
if (!out) throw new Error('Usage: node scripts/build-plugin.mjs <out folder>');
if (existsSync(out) && readdirSync(out).length) throw new Error(`The folder must be new or empty: ${out}`);

function write(file, content) {
  mkdirSync(dirname(join(out, file)), { recursive: true });
  writeFileSync(join(out, file), typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`);
}

for (const [id, target] of Object.entries(TARGETS)) {
  const programs = [target.entry, target.also].filter(Boolean).flatMap((entry) => [...findProgram(entry)]);
  for (const file of [...programs, ...findData(), 'LICENSE', 'NOTICE']) cpSync(join(ROOT, file), join(out, id, file));
  for (const [file, content] of Object.entries(target.files(target.entry))) write(join(id, file), content);
  for (const [from, to] of Object.entries(target.copy ?? {})) cpSync(join(ROOT, from), join(out, id, to), { recursive: true });
  for (const name of target.copy ? [] : WORKFLOW_COMMANDS) {
    const folder = join(id, 'skills', target.skill.skillName?.(name) ?? `modulator-${name}`);
    write(join(folder, 'SKILL.md'), renderSpecSkill(name, target.skill));
    for (const [file, content] of Object.entries(target.skillFiles ?? {})) write(join(folder, file), content);
  }
  write(join(id, 'README.md'), readme(target));
}

// Claude Code and Codex install a plugin only through a marketplace file, so the folder is one for both.
write('.claude-plugin/marketplace.json', {
  name: MARKETPLACE,
  owner: { name: 'PathGuided' },
  description: 'Modulator for coding agents',
  plugins: [{ name: MANIFEST.name, source: './claude-code', description: MANIFEST.description }],
});
write('.agents/plugins/marketplace.json', {
  name: MARKETPLACE,
  interface: { displayName: 'PathGuided' },
  plugins: [{
    name: MANIFEST.name, source: { source: 'local', path: './codex' },
    policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }, category: 'Developer Tools',
  }],
});
