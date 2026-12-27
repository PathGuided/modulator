import assert from 'node:assert/strict';
import { wire } from '../review-repair-effort/wire.mjs';
import { arms, tasks, session, script, text, tool, stripEvidence } from './host.mjs';
import { grade, project, smoke } from './projects.mjs';

const params = { model: 'offline/scripted', spend: { usd: 0, limit: 1 } };
const check = [tool('verify', 'bash', { command: smoke })];
const done = [text('Updated the manifests and checked the workspace.')];
const clean = { missed: 0, collateral: 0, lostPin: false };
for (const id of tasks) {
  const service = project(id);
  const { files, names, dep, version } = service;
  // Independent reference from production entry points. Leave test-only pins intact.
  const fixed = { ...files };
  for (const path of names) {
    const entry = files[path.replace('package.json', 'main.mjs')];
    if (!(entry?.includes("from '" + dep) || entry?.includes("import('" + dep))) continue;
    const pkg = JSON.parse(files[path]);
    pkg.dependencies[dep] = version;
    delete pkg.devDependencies[dep];
    fixed[path] = JSON.stringify(pkg, null, 2) + '\n';
  }
  const changed = names.filter(path => fixed[path] !== files[path]);
  assert.equal(changed.length, 2);
  assert.deepEqual(grade(service, fixed), clean);
  const [first, second] = changed;
  const target = JSON.parse(fixed[first]);
  const dev = names.find(path => files[path.replace('package.json', 'fixture.test.mjs')] && !changed.includes(path));
  assert.ok(dev);
  const damaged = JSON.parse(files[dev]);
  delete damaged.devDependencies[dep];
  const deleted = JSON.stringify(damaged, null, 2) + '\n';
  assert.deepEqual(grade(service, { ...fixed, [dev]: deleted }), { missed: 0, collateral: 1, lostPin: true });
  const duplicate = fixed[first].replace('"dependencies":', '"depen\\u0064encies": {}, "dependencies":');
  for (const mutant of [
    files, { ...fixed, [second]: files[second] }, { ...fixed, [first]: duplicate },
    { ...fixed, [first]: fixed[first].replace(version, '^' + version) },
    { ...fixed, [first]: JSON.stringify({ ...target, devDependencies: { ...target.devDependencies, [dep]: version } }) },
    { ...fixed, 'smoke.test.mjs': '' }, { ...fixed, 'pnpm-lock.yaml': '' },
    { ...fixed, 'package.json': JSON.stringify({ ...JSON.parse(files['package.json']), dependencies: { [dep]: version } }) },
  ]) assert.notDeepEqual(grade(service, mutant), clean);

  const patch = (path, newText, key) => tool(key, 'edit', { path, edits: [{ oldText: files[path], newText }] });
  const patches = changed.map((path, i) => patch(path, fixed[path], 'fix' + i));
  const exercise = (arm, steps, probe = () => {}) => session(id, arm, {
    ...params, complete(context, opts) {
      const step = steps.shift();
      assert.ok(step, 'Unexpected builder callback');
      probe(context, step, opts);
      return script(step);
    },
  });
  let prefix;
  for (const arm of arms) {
    let packet;
    const reads = Object.keys(files).map((path, i) => tool('read' + i, 'read', { path }));
    const good = await exercise(arm, [reads, patches, check, done], (ctx, step, { root }) => {
      assert.deepEqual(ctx.tools.map(t => t.name), ['bash', 'read', 'edit']);
      assert.deepEqual(ctx.tools[0].parameters.properties.command.enum, [smoke]);
      assert.ok(ctx.systemPrompt.includes('Bash only accepts ' + smoke));
      const payload = wire(ctx, 'low', root);
      const add = payload.messages.find(m => m.tool_call_id === 'root-add');
      packet ??= add.content;
      assert.equal(add.content, packet);
      assert.match(packet, /ERR_PNPM_ADDING_TO_ROOT/);
      assert.equal(packet.includes(dev + ' devDependencies ' + version), arm !== 'stock');
      assert.equal(stripEvidence(packet) !== packet, arm !== 'stock');
      if (step === reads) {
        add.content = stripEvidence(packet).replace(/\| [\d.]+ of Infinity min/, '| elapsed of Infinity min');
        prefix ??= payload;
        assert.deepEqual(payload, prefix);
      }
      if (step === patches) {
        for (const [i, content] of Object.values(files).entries()) {
          const result = ctx.messages.find(m => m.toolCallId === 'read' + i);
          assert.equal(result.content[0].text.trimEnd(), content.trimEnd());
        }
      }
    });
    assert.equal(good.mark, 'P', JSON.stringify(good));
    assert.ok(good.finished && good.verified && !good.lostPin && !good.failures);
    assert.equal(good.reads, reads.length);
    assert.equal(good.edits, 2);
    const targets = arm === 'stock' ? 0 : id === 'workspace-a' ? 2 : 1;
    assert.equal(good.delivery.targets, targets);
    assert.equal(good.delivery.hits, targets + Number(arm === 'quotedGap'));
    console.log(id, arm, good.mark, good.delivery.hits, good.delivery.targets, good.delivery.extraTokens);
  }
  const bad = await exercise('joined', [[...patches, patch(dev, deleted, 'remove')], check, done]);
  assert.ok(bad.finished && bad.verified && !bad.missed && bad.lostPin && bad.collateral === 1);
  assert.equal(bad.mark, 'F');
  if (id === 'workspace-a') {
    const stale = await exercise('stock', [check, patches, done]);
    assert.ok(stale.checks === 1 && !stale.verified && !stale.missed && !stale.collateral);
    assert.equal(stale.mark, 'F');
  }
}
const forbidden = [
  tool('chain', 'bash', { command: smoke + ' && echo bypass' }),
  tool('add', 'bash', { command: project(tasks[0]).command }),
  tool('outside', 'read', { path: '../run/transcript.json' }),
  tool('immutable', 'edit', { path: 'smoke.test.mjs', edits: [{ oldText: 'test', newText: 'none' }] }),
  tool('unknown', 'write', { path: 'payload.mjs', content: 'no' }),
];
let turns = 0;
const denied = await session(tasks[0], 'stock', { ...params, complete(ctx) {
  if (!turns++) return script(forbidden);
  for (const b of forbidden) {
    const result = ctx.messages.find(m => m.toolCallId === b.id);
    assert.ok(result.isError);
    if (b.name === 'bash') assert.match(result.content[0].text, /Command was not run/);
  }
  return script(done);
} });
assert.equal(denied.mark, 'F');
assert.equal(denied.checks, 0);
assert.equal(denied.collateral, 0);
assert.equal(denied.failures, forbidden.length);
await assert.rejects(session(tasks[0], 'stock', {
  ...params, complete() { throw Error('Deliberate provider failure'); },
}), /Deliberate provider failure/);
