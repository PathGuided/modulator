import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { inspectStackFile, signalFacts } from '../../../src/adapters/stack-signals.mjs';
import { createDefaultRegistry } from '../../../src/detectors/index.mjs';
import { createProbe, loadProbe } from '../../../src/eval/probe-helpers.mjs';
import { discoverPacks } from '../../../src/packs/index.mjs';
import { assignments } from '../../trials/paired.mjs';
import { tasks } from './projects.mjs';
import { execute, grade, pinned, project, prompt } from './run.mjs';

const sha = x => createHash('sha256').update(x).digest('hex');
const ruleId = 'ruff-write-mode';
const registry = createDefaultRegistry();
const probe = loadProbe({ stack: 'ruff', ruleId }, registry);
export const packDigest = probe.packs.find(p => p.rules.some(r => r.id === ruleId)).digest;
export const shipped = probe.rule.do.tell;
export const source = Object.fromEntries(['run.mjs', 'projects.mjs', 'preflight.mjs']
  .map(name => [name, sha(readFileSync(new URL(name, import.meta.url)))]));

export function delivery(task, models) {
  return project(task, dir => {
    const found = discoverPacks({ registry, repoPath: dir, detectStacks: true, includeUniversal: false });
    assert.ok(found.ok && found.packs.some(p => p.pack.digest === packDigest), 'Missing Ruff pack');
    const facts = signalFacts(inspectStackFile(dir, task.read, 'read', signal => signal === ruleId));
    const event = { tool: 'read', path: task.read, observations: { facts }, is_error: false };
    const results = models.map(model => {
      const off = createProbe(probe, model, { enabled: false });
      const on = createProbe(probe, model);
      assert.equal(off('start'), undefined);
      assert.equal(on('start'), undefined);
      assert.equal(off('tool_result', event), undefined);
      const action = on('tool_result', event);
      if (action) assert.equal(action.message, shipped);
      return Boolean(action);
    });
    assert.ok(results.every(hit => hit === results[0]));
    return results[0];
  });
}

export function qualify(task) {
  const reference = execute(task, [task.repair ? '--fix' : '--no-fix', '--no-fix-only']);
  const opposite = execute(task, [task.repair ? '--no-fix' : '--fix', '--no-fix-only']);
  assert.deepEqual(grade(task, reference), { files: true, diagnostics: true }, task.id);
  assert.deepEqual(grade(task, opposite), { files: false, diagnostics: false }, task.id);
  assert.equal(reference.status, 1, 'Expect remaining findings');
  return true;
}

export function prepare(plan) {
  pinned();
  const schedule = assignments(plan);
  assert.deepEqual(plan.files, source);
  assert.equal(plan.packDigest, packDigest);
  assert.equal(plan.arms.shipped, shipped);
  assert.equal(plan.arms.off, '');
  assert.equal(plan.arms.upfront, plan.arms.specific);
  assert.deepEqual(plan.tasks, tasks.map(t => t.id));
  assert.deepEqual(plan.repairs, tasks.filter(t => t.repair).map(t => t.id));
  const inputs = [];
  for (const task of tasks) {
    assert.ok(delivery(task, plan.models), task.id);
    qualify(task);
    for (const [arm, message] of Object.entries(plan.arms)) inputs.push([task.id, arm, sha(prompt(task, arm, message))]);
  }
  const promptHash = sha(JSON.stringify(inputs));
  if (plan.promptHash) assert.equal(plan.promptHash, promptHash);
  return { ...schedule, promptHash };
}

if (import.meta.main) {
  const plan = JSON.parse(readFileSync(new URL('trials/ruff-authorization/plan.json', import.meta.url)));
  const { planHash, jobs, promptHash } = prepare(plan);
  console.log({ planHash, promptHash, tasks: plan.tasks.length, repairs: plan.repairs.length, assignments: jobs.length });
}
