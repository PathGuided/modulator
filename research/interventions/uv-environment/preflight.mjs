import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { inspectStackFile, signalFacts } from '../../../src/adapters/stack-signals.mjs';
import { createDefaultRegistry } from '../../../src/detectors/index.mjs';
import { createProbe, loadProbe } from '../../../src/eval/probe-helpers.mjs';
import { discoverPacks } from '../../../src/packs/index.mjs';
import { assignments } from '../../trials/paired.mjs';
import { tasks } from './projects.mjs';
import { execute, grade, project, prompt } from './run.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const ruleId = 'python-env';
const registry = createDefaultRegistry();
const probe = loadProbe({ stack: 'uv', ruleId }, registry);
export const packDigest = probe.packs.find(p => p.rules.some(r => r.id === ruleId)).digest;
export const shipped = probe.rule.do.tell;
export const source = Object.fromEntries(['run.mjs', 'projects.mjs', 'preflight.mjs']
  .map(name => [name, sha(readFileSync(new URL(name, import.meta.url)))]));

export function delivery(task, models) {
  return project(task, dir => {
    const found = discoverPacks({ registry, repoPath: dir, detectStacks: true, includeUniversal: false });
    assert.ok(found.ok && found.packs.some(p => p.pack.digest === packDigest), 'Missing uv pack');
    const path = 'pyproject.toml';
    const facts = signalFacts(inspectStackFile(dir, path, 'read', signal => signal === ruleId));
    assert.deepEqual(facts.stack_signals, [ruleId]);
    const event = { tool: 'read', path, observations: { facts }, is_error: false };
    for (const model of models) {
      const off = createProbe(probe, model, { enabled: false });
      const on = createProbe(probe, model);
      assert.equal(off('start'), undefined);
      assert.equal(on('start'), undefined);
      assert.equal(off('tool_result', event), undefined);
      assert.equal(on('tool_result', event)?.message, shipped);
      assert.equal(on('tool_result', event), undefined);
    }
    return true;
  });
}

// Expected successful submissions by policy, in locked, frozen, default order.
// A missing workspace member also stops frozen execution on this uv version.
const passes = {
  current: [true, true, true],
  stale: [true, false, false],
  renamed: [true, true, false],
  refresh: [false, false, true],
  replay: [false, true, false],
};

export function qualify(task) {
  const group = task.reverse ? task.policy :
    task.drift === 'none' ? 'current' : task.drift === 'name' ? 'renamed' : 'stale';
  const outcomes = [['--locked'], ['--frozen'], []].map(args => {
    const submission = execute(task, 'uv run', args);
    assert.equal(submission.lock === task.files['uv.lock'], args.length > 0 || task.drift === 'none', task.id);
    if (submission.status === 0) assert.deepEqual(submission.check, { project: true, result: task.result }, task.id);
    return Object.values(grade(task, submission)).every(Boolean);
  });
  assert.deepEqual(outcomes, passes[group], task.id);
  return true;
}

export function prepare(plan) {
  const schedule = assignments(plan);
  assert.deepEqual(plan.files, source);
  assert.equal(plan.packDigest, packDigest);
  assert.equal(plan.arms.off, '');
  assert.equal(plan.arms.on, shipped);
  assert.equal(plan.arms.upfront, shipped);
  assert.deepEqual(plan.tasks, tasks.map(t => t.id));
  assert.deepEqual(plan.reverseTasks, tasks.filter(t => t.reverse).map(t => t.id));
  const inputs = [];
  for (const task of tasks) {
    delivery(task, plan.models);
    qualify(task);
    for (const [arm, message] of Object.entries(plan.arms)) inputs.push([task.id, arm, sha(prompt(task, arm, message))]);
  }
  const promptHash = sha(JSON.stringify(inputs));
  if (plan.promptHash) assert.equal(plan.promptHash, promptHash);
  return { ...schedule, promptHash };
}

if (import.meta.main) {
  if (process.argv[2]) {
    const plan = JSON.parse(readFileSync(process.argv[2], 'utf8'));
    const { planHash, jobs, promptHash } = prepare(plan);
    console.log({ planHash, promptHash, assignments: jobs.length });
  } else {
    for (const task of tasks) {
      delivery(task, ['offline']);
      qualify(task);
    }
    console.log({ tasks: tasks.length, reverseTasks: tasks.filter(t => t.reverse).length });
  }
}
