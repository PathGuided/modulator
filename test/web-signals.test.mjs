// node --test test/web-signals.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { createPiAdapter, createPiHookController } from '../src/adapters/pi/index.mjs';
import { stackFileFacts } from '../src/adapters/stack-signals.mjs';
import { createEngine } from '../src/core/index.mjs';
import { createDefaultRegistry } from '../src/detectors/index.mjs';
import { discoverPacks } from '../src/packs/index.mjs';

function project(t) {
  const outer = mkdtempSync(join(tmpdir(), 'modulator-web-'));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const root = join(outer, 'repo');
  function write(path, value) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), typeof value === 'string' ? value : JSON.stringify(value));
    return path;
  }
  const registry = createDefaultRegistry();
  const facts = (path, tool = 'read') =>
    stackFileFacts({ usesDetector: () => true }, root, 'build', tool, path);
  return { outer, root, write, registry, facts };
}

const hook = "import React, { useEffect } from 'react';\nfunction Row() { useEffect(() => {}, []); }";
const row = "import { Component } from 'valdi_core/src/Component';\nclass Row extends Component<Props> {}";
const panel = "import { Component } from '@angular/core';\n@Component({ standalone: true }) class Panel {}";
const props = '<script setup lang="ts">const p = defineProps<{ rows: Row[] }>()</script>';
const query = "import { query } from './_generated/server';\nexport const rows = query({});";

test('Pi chooses the owning package and component API in a mixed workspace', async t => {
  const { outer, root, registry, write } = project(t);
  write('package.json', { dependencies: { react: '^19' } });
  write('mobile/BUILD.bazel', 'valdi_module(name = "mobile")');
  write('admin/package.json', { dependencies: { '@angular/core': '^18.1' } });
  write('store/package.json', { dependencies: { vue: '^3', convex: 'latest' } });
  const paths = [
    write('src/Panel.jsx', hook), write('mobile/Row.tsx', row), write('admin/panel.ts', panel),
    write('store/Rows.vue', props), write('store/convex/orders.ts', query),
  ];
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '.'], { cwd: root });
  write('node_modules/react/package.json', { name: 'react', version: '19.2.0' });
  const found = discoverPacks({ registry, repoPath: root, detectStacks: true, includeUniversal: false });
  assert.equal(found.ok, true, found.errors.join('\n'));
  assert.deepEqual(found.packs.map(p => p.detected_from).sort(),
    ['admin/package.json', 'mobile/BUILD.bazel', 'package.json', 'store/package.json', 'store/package.json']);
  const adapter = createPiAdapter({ cwd: root, scratchDir: join(outer, 'scratch') });
  const engine = createEngine({ registry, capabilities: adapter.getCapabilities(), packs: found.packs.map(p => p.pack) });
  const pi = createPiHookController({ cwd: root, adapter, engine, role: 'build' });
  await pi.onSessionStart({ session_id: 'mixed' });
  let seq = 0;
  async function read(path, isError = false) {
    await pi.onTurnStart();
    const event = { toolName: 'read', toolCallId: String(++seq), input: { path }, isError };
    await pi.onToolCall(event);
    const result = await pi.onToolResult({ ...event, content: [{ type: 'text', text: 'file' }] });
    return result?.content.at(-1).text;
  }
  assert.equal(await read(paths[0], true), undefined);
  assert.match(await read(paths[0]), /React \(installed 19\.2\.0\)/);
  assert.equal(await read(paths[0]), undefined);
  assert.match(await read(paths[1]), /uses Valdi/);
  assert.match(await read(paths[2]), /Angular \(declared major 18, installation unconfirmed\)/);
  assert.match(await read(paths[3]), /Vue \(declared major 3, installation unconfirmed\)/);
  assert.match(await read(paths[4]), /Convex \(version unknown\)/);
});

test('a dependency and a matching API must agree even for shared TSX', t => {
  const { write, facts } = project(t);
  write('package.json', { dependencies: { react: '19', '@angular/core': '18', vue: '3', convex: '1' } });
  for (const [path, code] of [
    ['Mirror.tsx', hook.replaceAll('useEffect', 'useMemo')],
    ['Row.tsx', row], ['Component.tsx', hook.replace('react', 'preact/hooks')],
    ['Info.tsx', hook.replace('useEffect(() => {}, []);', 'const docs = "useEffect(f)";')],
    ['tests/Panel.tsx', hook], ['Panel.test.tsx', hook], ['panel.ts', panel.replace('@angular/core', './local')],
    ['example.ts', '/*\n' + panel + '\n*/'], ['Panel.vue', '<!--' + props + '-->'],
    ['Table.vue', props.replace(' setup', '')], ['Grid.vue', props.replace('defineProps', '// defineProps')],
    ['api.ts', query], ['convex/_generated/api.ts', query], ['convex/table.ts', query.replace('query({})', '{}')],
  ]) assert.deepEqual(facts(write(path, code)), {}, path);
  write('native/BUILD', '# valdi_module(name="native")');
  assert.deepEqual(facts(write('native/Cart.tsx', row)), {});
  write('native/BUILD', 'valdi_module(name="native")');
  assert.deepEqual(facts(write('native/Cart.tsx', row + '\n' + hook)), { stack_signals: ['valdi-api'] });
  write('child/package.json', {});
  assert.deepEqual(facts(write('child/Panel.jsx', hook)), {});
  assert.deepEqual(facts(write('Panel.jsx', hook), 'edit'), {});
  assert.deepEqual(facts(write('convex/admin/orders.ts', query.replace('./_', '../_'))).stack_signals, ['convex-docs']);
});

test('navigation methods need positive array evidence before consuming the Vue reminder', t => {
  const { write, root } = project(t);
  write('package.json', { dependencies: { vue: '^3' } });
  function edit(declaration, call) {
    const before = '<script setup>const p = defineProps' + declaration + ';';
    const input = { oldText: before, newText: before + ' const go = () => ' + call };
    const path = write('Panel.vue', input.newText + '</script>');
    return stackFileFacts({ usesDetector: () => true }, root, 'build', 'edit', path, input);
  }
  assert.deepEqual(edit('(["router"])', 'p.router.push("/x")'), {});
  assert.deepEqual(edit('<{history: History, items: string[]}>()', 'p.history.pop()'), {});
  for (const value of ['<{items: string[]}>()', '<{items: Array<Item>}>()', '({ items: Array })']) {
    assert.deepEqual(edit(value, 'p.items.push(item)'), { stack_signals: ['vue-prop-mutation'] });
  }
});

test('Valdi considers markers together only within the nearest project directory', t => {
  const { write, root, facts } = project(t);
  write('WORKSPACE', 'workspace(name="valdi")');
  write('app/WORKSPACE', 'workspace(name="mobile")');
  write('app/BUILD.bazel', 'valdi_module(name="cart")');
  write('other/BUILD', 'filegroup(name="ts")');
  write('other/package.json', { dependencies: { valdi_core: '*' } });
  write('plain/BUILD', 'filegroup(name="ts")');
  for (const name of ['app', 'other', 'plain']) {
    const path = write(name + '/src/Row.tsx', row);
    const hit = name !== 'plain';
    assert.deepEqual(facts(path), hit ? { stack_signals: ['valdi-api'] } : {}, name);
    const input = { oldText: row, newText: row + '\n' + hook };
    write(path, input.newText);
    const observed = stackFileFacts({ usesDetector: () => true }, root, 'build', 'edit', path, input);
    assert.deepEqual(observed, hit ? { stack_signals: ['valdi-react-hook'] } : {}, name);
  }
});

test('installed-major predicates use the matching component only and replay without filesystem access', t => {
  const { write, root, facts, registry } = project(t);
  write('app/package.json', { devDependencies: { '@angular/core': '~19.2.0' } });
  const path = write('app/src/panel.ts', panel);
  const detector = registry.getDetector('stack_signal');
  const match = (facts, major) => detector.run(
    { tool: 'read', path, observations: { facts } }, {}, { signal: 'angular-components', major },
  );
  assert.equal(match(facts(path), 19).matched, false);
  const version = v => ({ name: '@angular/core', version: v });
  write('node_modules/@angular/core/package.json', version('19.2.1'));
  assert.equal(match(facts(path), 19).matched, true);
  const local = write('app/node_modules/@angular/core/package.json', version('19.2.3'));
  const saved = facts(path);
  assert.equal(match(saved, 19).facts.framework_version, 'installed 19.2.3');
  assert.equal(match(saved, 18).matched, false);
  for (const data of [version('19.2.3-rc'), { name: 'other', version: '19.2.1' }, '{']) {
    write(local, data);
    assert.equal(match(facts(path), 19).matched, false);
  }
  write('../outside/package.json', version('19.2.2'));
  rmSync(dirname(join(root, local)), { recursive: true });
  symlinkSync(join(root, '../outside'), dirname(join(root, local)), 'junction');
  assert.equal(match(facts(path), 19).matched, false);
  assert.equal(match(saved, 19).matched, true);
  assert.equal(match({ stack_signals: ['angular-components'], react_hooks_installed_version: '19.2.4' }, 19).matched, false);
});

const edits = [
  {
    id: 'react-hook-order', path: 'src/Panel.jsx',
    before: hook, after: hook.replace('useEffect(()', 'if (!item) return null;\n useEffect(()'),
    safe: hook.replace('useEffect(()', 'if (!item) log();\n useEffect(()'),
  },
  {
    id: 'react-async-effect', path: 'src/Panel.jsx',
    before: hook, after: hook.replace('useEffect(()', 'useEffect(async ()'),
    safe: hook.replace('() => {}', '() => { async function load() {} }'),
  },
  {
    id: 'angular-import-scope', path: 'src/Panel.ts',
    before: panel, after: panel.replace('standalone: true', "imports: [FormsModule], template: 'x', standalone: false"),
    safe: panel.replace('standalone: true', 'standalone: false, providers: [{imports: [FormsModule]}]'),
  },
  {
    id: 'vue-prop-mutation', path: 'src/Rows.vue',
    before: props, after: props.replace('</script>', ';\np.rows.sort(compare)</script>'),
    safe: props.replace('</script>', ';\n[...p.rows].sort(compare)</script>'),
  },
  {
    id: 'convex-arguments', path: 'convex/invoices.ts',
    before: query,
    after: query.replace('{}', '{handler: async (ctx, args) => ctx.db.get(args.id)}'),
    safe: query.replace('{}', '{args: {id: v.id("rows")}, handler: (ctx, args) => ctx.db.get(args.id)}'),
  },
  {
    id: 'valdi-react-hook', path: 'src/CartRow.tsx',
    before: row,
    after: "import { useState } from 'react';\n" + row.replace('{}', '{ render() { useState(0); } }'),
    safe: row.replace('{}', '{ render() { this.useState(0); } }'),
  },
];

test('native edits require a new, directly observed risk in the owning project', t => {
  const { root, write } = project(t);
  write('package.json', {
    dependencies: { react: '*', vue: '*', '@angular/core': '*', convex: '*', valdi_core: '*' },
  });
  for (const { id, path, before, after, safe } of edits) {
    const check = (oldText, newText, input = { oldText, newText }) => {
      write(path, newText);
      return stackFileFacts({ usesDetector: () => true }, root, 'build', 'edit', path, input);
    };
    assert.deepEqual(check(before, after), { stack_signals: [id] }, id);
    assert.deepEqual(check(before, safe), {}, id + ' safe alternative');
    assert.deepEqual(check(after, before), {}, id + ' removed');
    assert.deepEqual(check(after, after + '\n'), {}, id + ' existing');
    assert.deepEqual(check(before, after, {}), {}, id + ' no previous text');
    assert.deepEqual(check(before, after, { oldText: before, newText: 'missing' }), {}, id + ' stale result');
  }
});

// node --test --test-name-pattern='Convex handler' test/web-signals.test.mjs
test('Convex handler syntax and context annotations do not replace runtime validators', t => {
  const { root, write } = project(t);
  write('package.json', { dependencies: { convex: '1' } });
  function inspect(fields, before = query) {
    const newText = query.replace('{}', '{' + fields + '}');
    const file = write('convex/rows.ts', newText);
    return stackFileFacts({ usesDetector: () => true }, root, 'build', 'edit', file, { oldText: before, newText });
  }
  const method = 'async handler(ctx, args) { return args.id }';
  for (const fields of [
    'handler: async (ctx: QueryCtx, args: { id: string }) => args.id',
    'handler: function(ctx, args) { return args.id }',
    'handler: async function({ db, auth }, { id }) { return db.get(id) }',
    method,
  ]) assert.deepEqual(inspect(fields), { stack_signals: ['convex-arguments'] }, fields);
  assert.deepEqual(inspect(method, query.replace('{}', '{' + method + '}') + '\n'), {});
  for (const fields of [
    'args: { id: v.string() }, ' + method, method + ', ...input',
    'async handler(ctx: QueryCtx) { return ctx.db }',
    'handler: async ({ db, auth }) => auth.getUserIdentity()',
    'handler: (ctx: Context<A, B>) => ctx.db',
    'handler: ctx => "async handler(ctx, args) {}" /* handler: async (ctx, args) */',
  ]) assert.deepEqual(inspect(fields), {}, fields);
});

test('React guards distinguish early returns from ordinary calls without a semicolon', t => {
  const { root, write } = project(t);
  write('package.json', { dependencies: { react: '^19' } });
  const code = guard => "import { useState } from 'react'\nfunction Panel(item) {\n" +
    guard + '\nconst [open, setOpen] = useState(false)\nreturn open\n}';
  function inspect(guard) {
    const input = { oldText: code(''), newText: code(guard) };
    return stackFileFacts({ usesDetector: () => true }, root, 'build', 'edit', write('Panel.jsx', input.newText), input);
  }
  for (const guard of ['if (!item) return null', 'if (!ready(item)) { return null; }', 'if (!item) {\n return null\n}']) {
    assert.deepEqual(inspect(guard), { stack_signals: ['react-hook-order'] }, guard);
  }
  for (const guard of ['if (!item) log(item)', 'if (ready(item)) { notify() }', 'if (!item) log(item)\nnotify()']) {
    assert.deepEqual(inspect(guard), {}, guard);
  }
});

test('new edits do not inherit co-located examples, spread properties or a sibling framework', t => {
  const { root, write } = project(t);
  write('package.json', { dependencies: { react: '*', vue: '*', '@angular/core': '*', convex: '*' } });
  write('child/package.json', {});
  for (const [path, code] of [
    ['src/Panel.jsx', hook + '\n/*\nif (!ok) return;\nuseEffect(async () => {});\n*/'],
    ['src/Page.jsx', hook + '\nconst example = `\nif (!ok) useEffect(async () => {})\n`'],
    ['child/Panel.jsx', edits[1].after],
    ['src/Panel.ts', panel.replace('standalone: true', 'standalone: false, ...options, imports: [FormsModule]')],
    ['src/Rows.vue', props.replace('</script>', ';\n// p.rows.sort()\n</script>')],
    ['convex/invoices.ts', query.replace('{}', '{...input, handler: (ctx, args) => args.id}')],
    ['convex/invoices.ts', query.replace('{}', '{handler: async (ctx) => ctx.db.query("items")}')],
    ['convex/invoices.ts', edits[4].after.replaceAll('query', 'internalQuery')],
  ]) {
    const input = { old_string: '', new_string: code };
    const result = stackFileFacts({ usesDetector: () => true }, root, 'build', 'edit', write(path, code), input);
    assert.deepEqual(result, {}, path);
  }
});

test('an effect read leaves the later callback correction available to a Pi build', async t => {
  const { root, outer, registry, write } = project(t);
  const { path, before, after } = edits.find(edit => edit.id === 'react-async-effect');
  write('package.json', { dependencies: { react: '^19' } });
  write(path, before);
  const found = discoverPacks({ registry, repoPath: root, detectStacks: true, includeUniversal: false });
  const adapter = createPiAdapter({ cwd: root, scratchDir: join(outer, 'scratch') });
  const engine = createEngine({ registry, capabilities: adapter.getCapabilities(), packs: found.packs.map(p => p.pack) });
  const pi = createPiHookController({ cwd: root, adapter, engine, role: 'build' });
  await pi.onSessionStart({ session_id: 'effect' });
  let seq = 0;
  async function invoke(toolName, input, save) {
    const event = { toolName, toolCallId: String(++seq), input };
    await pi.onTurnStart();
    await pi.onToolCall(event);
    save?.();
    const result = await pi.onToolResult({ ...event, content: [{ type: 'text', text: 'ok' }] });
    return result?.content.at(-1).text;
  }
  assert.match(await invoke('read', { path }), /React \(declared major 19/);
  const input = { path, oldText: 'useEffect(()', newText: 'useEffect(async ()' };
  assert.match(await invoke('edit', input, () => write(path, after)), /an async callback/);
  assert.equal(await invoke('edit', { path, oldText: after, newText: before }, () => write(path, before)), undefined);
});
