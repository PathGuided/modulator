import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { createPiAdapter, createPiHookController } from '../src/adapters/pi/index.mjs';
import { stackFileFacts } from '../src/adapters/stack-signals.mjs';
import { runCli } from '../src/cli/modulator.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { runCoverageScreen } from '../src/eval/coverage-screen.mjs';
import { tailwindScenarios } from '../src/eval/tailwind-scenarios.mjs';
import { detectStacks } from '../src/packs/detect-stacks.mjs';
import { discoverPacks } from '../src/packs/index.mjs';

const path = 'src/input.css';
const v3 = '@tailwind base;\n@tailwind components;\n@tailwind utilities;';
const v4 = '@import "tailwindcss";';
const config = '@config "../theme.cjs";';
const theme = '@theme { --color-wave: #123abc; }';
const legacy = { dependencies: { tailwindcss: '^3.4' }, scripts: { watch: 'npx tailwindcss -i ./src/input.css -o public/app.css --watch' } };
const modern = {
  devDependencies: { tailwindcss: '^4.1', '@tailwindcss/cli': '4.1.0' },
  scripts: { 'build:css': 'npx @tailwindcss/cli -i ./src/input.css -o public/app.css --minify' },
};

function project(t) {
  const outer = mkdtempSync(join(tmpdir(), 'modulator-tailwind-'));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const root = join(outer, 'repo');
  function write(file, value) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), typeof value === 'string' ? value : JSON.stringify(value));
    return file;
  }
  function install(dir = '', version = '4.1.0', name = 'tailwindcss') {
    write(dir + 'node_modules/' + name + '/package.json', { name, version });
  }
  const facts = (file, input) => stackFileFacts({ usesDetector: () => true }, root,
    'build', input ? 'edit' : 'read', file, input);
  return { root, outer, write, install, facts };
}

test('Pi delivers one advisory per decision in a mixed checkout, followed by a distinct removal warning', async t => {
  const { root, outer, write, install } = project(t);
  write('apps/old/package.json', legacy);
  write('apps/site/package.json', modern);
  const old = write('apps/old/' + path, v3);
  const site = write('apps/site/' + path, v4 + config + theme);
  write('apps/site/theme.cjs', 'module.exports = { theme: {} };');
  const output = write('apps/site/public/app.css', v4 + config);
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '.'], { cwd: root });
  install('apps/old/', '3.4.17');
  install();
  install('', '4.1.0', '@tailwindcss/cli');
  const registry = createDefaultRegistry();
  const found = discoverPacks({ registry, repoPath: root, detectStacks: true, includeUniversal: false });
  assert.equal(found.ok, true, found.errors.join('\n'));
  assert.deepEqual(found.packs.map(p => p.detected_from), ['apps/old/package.json']);
  const adapter = createPiAdapter({ cwd: root, scratchDir: join(outer, 'scratch') });
  const engine = createEngine({ registry, capabilities: adapter.getCapabilities(), packs: found.packs.map(p => p.pack) });
  const pi = createPiHookController({ cwd: root, adapter, engine, role: 'build' });
  await pi.onSessionStart({ session_id: 'tailwind' });
  let seq = 0;
  async function run(file, edit, isError = false) {
    await pi.onTurnStart();
    const event = { toolName: edit ? 'edit' : 'read', toolCallId: String(++seq), input: { path: file, ...edit }, isError };
    await pi.onToolCall(event);
    if (edit && !isError) write(file, edit.newText);
    const result = await pi.onToolResult({ ...event, content: [{ type: 'text', text: 'ok' }] });
    return result?.content.at(-1).text;
  }
  assert.equal(await run(output), undefined);
  assert.equal(await run(old, null, true), undefined);
  assert.match(await run(old), /installed 3\.4\.17.*theme\.extend/);
  assert.equal(await run(old), undefined);
  assert.match(await run(site), /installed 4\.1\.0.*CSS wins/);
  const edit = { oldText: v4 + config + theme, newText: v4 + theme };
  assert.equal(await run(site, edit, true), undefined);
  assert.match(await run(site, edit), /removed @config/);
  assert.match(await run(site), /matching @theme namespace/);
  assert.equal(await run(site), undefined);
});

test('startup needs a literal CLI build input, and an installed major still has to agree at the file', t => {
  const { root, write, install, facts } = project(t);
  write(path, v4);
  const command = 'tailwindcss --input src/input.css';
  for (const pkg of [
    '{', {}, { ...modern, scripts: {} }, { ...modern, scripts: { test: command } },
    { ...modern, dependencies: { tailwindcss: '3' } },
    { ...modern, devDependencies: { tailwindcss: '4' } },
    { ...modern, devDependencies: { ...modern.devDependencies, tailwindcss: 'latest' } },
    { ...modern, scripts: { build: command, dev: 'tailwindcss -i other.css' } },
    { ...legacy, scripts: modern.scripts },
    ...['echo ' + command, command + ' --help', command + ' && true', command + ' -i x.css',
      'tailwindcss -i $INPUT', 'tailwindcss -i ../src/input.css', 'tailwindcss -i /src/input.css',
      'tailwindcss -o src/input.css', command + ' -o src/input.css', 'npx ' + command]
      .map(build => ({ ...modern, scripts: { build } })),
  ]) {
    write('package.json', pkg);
    assert.deepEqual(detectStacks(root).filter(p => p.stack === 'tailwind'), [], JSON.stringify(pkg));
  }
  write('package.json', { ...modern, scripts: { build: command } });
  assert.deepEqual(detectStacks(root), [{ stack: 'tailwind', file: 'package.json' }]);
  assert.deepEqual(facts(path), {});
  install();
  assert.deepEqual(facts(path), {});
  install('', '3.4.17', '@tailwindcss/cli');
  assert.deepEqual(facts(path), {});
  install('', '4.1.0', '@tailwindcss/cli');
  assert.deepEqual(facts(path), {
    stack_signals: ['tailwind-v4-entry'], tailwind_v4_entry_declared_major: 4, tailwind_v4_entry_installed_version: '4.1.0',
  });
  for (const version of ['4.2.0-beta.1', '3.4.17', '4.0']) {
    install('', version);
    assert.deepEqual(facts(path), {});
  }
});

test('nested ownership and CSS syntax defeat path, string, comment and partial matches', t => {
  const { write, install, facts } = project(t);
  install();
  install('', '4.1.0', '@tailwindcss/cli');
  write('package.json', modern);
  for (const css of [
    v3, v4 + v3, '/* ' + v4 + ' */', '.x { content: \'@import "tailwindcss";\'; }',
    '.x {' + v4 + '}', '.x {}' + v4, v4 + '@import "./other.css";', v4 + '/*',
    v4 + '@media screen {' + config + '}', v4 + config + config, v4 + '@config var(--path);',
    v4 + '@theme {', v4 + ' '.repeat(128 * 1024),
  ]) assert.deepEqual(facts(write(path, css)), {}, css.slice(0, 60));
  const fake = '/* ' + config + ' */ .example { content: \'@config "old.js";\'; }';
  assert.deepEqual(facts(write(path, v4 + fake)).stack_signals, ['tailwind-v4-entry']);
  assert.deepEqual(facts(write(path, v4 + '@config "#theme";' + theme)).stack_signals, ['tailwind-v4-compat']);
  assert.deepEqual(facts(write('src/archive.css', v4)), {});
  for (const nested of ['{', {}, legacy]) {
    write('src/package.json', nested);
    assert.deepEqual(facts(path), {});
  }
  write('apps/site/package.json', modern);
  write('apps/site/node_modules/tailwindcss/package.json', '{');
  assert.deepEqual(facts(write('apps/site/' + path, v4)), {});
  for (const dir of ['examples/', 'tests/', 'node_modules/demo/']) {
    write(dir + 'package.json', modern);
    assert.deepEqual(facts(write(dir + path, v4)), {});
  }
});

test('removal requires a unique edit to the same v4 input with no remaining config', t => {
  const { write, install, facts } = project(t);
  install();
  install('', '4.1.0', '@tailwindcss/cli');
  write('package.json', modern);
  write(path, v4 + theme);
  const edit = { old_string: config, new_string: theme };
  assert.deepEqual(facts(path, edit).stack_signals, ['tailwind-config-removed']);
  for (const input of [
    {}, { ...edit, new_string: '' }, { ...edit, new_string: 'absent' },
    { ...edit, old_string: '/* ' + config + ' */' }, { oldText: v3 + config, newText: v4 + theme },
  ]) assert.deepEqual(facts(path, input), {});
  for (const css of [v4 + theme + theme, v4 + theme + config, v4 + theme + '@import "settings.css";']) {
    assert.deepEqual(facts(write(path, css), edit), {});
  }
});

test('contrasting decisions replay real file evidence and require the installed major', async t => {
  const { write, install, facts } = project(t);
  const controls = [];
  for (const [ruleId, pair] of Object.entries(Object.groupBy(tailwindScenarios, x => x.ruleId))) {
    assert.deepEqual(pair[0].choices, pair[1].choices);
    assert.notEqual(pair[0].required, pair[1].required);
    const old = ruleId === 'tailwind-v3-entry';
    write('package.json', old ? legacy : modern);
    install('', old ? '3.4.17' : '4.1.0');
    if (!old) install('', '4.1.0', '@tailwindcss/cli');
    write(path, old ? v3 : v4 + (ruleId === 'tailwind-v4-compat' ? config : '') + theme);
    for (const task of pair) {
      const event = task.events[0];
      const edit = event.tool === 'edit' ? { oldText: config, newText: theme } : undefined;
      assert.deepEqual(event.observations.facts, facts(event.path, edit));
      const control = structuredClone(task);
      control.expectTell = false;
      const key = ruleId.replaceAll('-', '_') + '_installed_version';
      if (task === pair[0]) delete control.events[0].observations.facts[key];
      else control.events[0].observations.facts[key] = old ? '4.1.0' : '3.4.17';
      controls.push(control);
      const conflict = structuredClone(task);
      conflict.id += '-conflict';
      conflict.expectTell = false;
      conflict.events[0].observations.facts[ruleId.replaceAll('-', '_') + '_declared_major'] = old ? 4 : 3;
      controls.push(conflict);
    }
  }
  const { items } = await runCoverageScreen({ scenarios: tailwindScenarios });
  assert.equal(items.length, 8);
  assert.ok(items.every(item => item.trigger === 'hit'));
  const absent = await runCoverageScreen({ scenarios: controls });
  assert.ok(absent.items.every(item => item.trigger === 'silent'));
});

test('explain reports the compatibility input without inventing an edit or echoing the config path', async t => {
  const { root, outer, write, install } = project(t);
  write('package.json', modern);
  write(path, v4 + config + theme);
  install();
  install('', '4.1.0', '@tailwindcss/cli');
  async function inspect(operation) {
    let stdout = '', stderr = '';
    const code = await runCli(['explain', '--repo', root, '--state-dir', join(outer, 'state'),
      '--stack', 'tailwind', '--no-universal', '--file', path, '--operation', operation, '--json'], {
      stdout: text => { stdout += text; }, stderr: text => { stderr += text; },
    });
    assert.equal(code, 0, stderr);
    assert.doesNotMatch(stdout, /theme\.cjs/);
    return JSON.parse(stdout).rules.filter(rule => rule.status === 'evidence').map(rule => rule.rule_id);
  }
  assert.deepEqual(await inspect('read'), ['tailwind-v4-compat']);
  assert.deepEqual(await inspect('edit'), []);
});
