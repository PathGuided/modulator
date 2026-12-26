// Offline. Run with a saved study ID and the matching source revision.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assignments } from '../../trials/paired.mjs';
import { delivery, inspect, prompt } from './patch.mjs';

const sha = text => createHash('sha256').update(text).digest('hex');

export function prepare(study, plan) {
  const schedule = assignments(plan);
  assert.deepEqual(study.tasks.map(t => t.id), plan.tasks);
  for (const [name, digest] of Object.entries(plan.files)) {
    if (!/^[a-z-]+\.(?:mjs|py)$/.test(name)) throw Error('Invalid source name');
    assert.equal(sha(readFileSync(new URL('./' + name, import.meta.url))), digest, 'Changed source ' + name);
  }
  const inputs = [];
  const rehearsal = [];
  for (const task of study.tasks) {
    const reference = { ...task.files, ...task.reference };
    assert.ok(Object.keys(task.reference).every(path => task.editable.includes(path) && Object.hasOwn(task.files, path)));
    const controls = [task.files, reference].map((files, index) => {
      const result = inspect(study, task, files);
      assert.equal(result.mark, index ? 'P' : 'F', task.id);
      return result.checks;
    });
    for (const model of plan.models) {
      const { digest, off, on } = delivery(task, plan.id, model);
      assert.equal(digest, plan.packDigest);
      assert.equal(off?.message ?? '', plan.arms.off);
      assert.equal(on.message, plan.arms.on);
      assert.equal(on.message, plan.arms.upfront);
      assert.equal(off?.id ?? null, plan.fallback);
      for (const [arm, message] of Object.entries(plan.arms)) {
        inputs.push([model, task.id, arm, sha(prompt(task, arm, message))]);
      }
    }
    rehearsal.push({ id: task.id, reverse: task.reverse, controls });
  }
  const promptHash = sha(JSON.stringify(inputs));
  if (plan.promptHash) assert.equal(promptHash, plan.promptHash);
  return { ...schedule, promptHash, rehearsal };
}

if (import.meta.main) {
  const id = process.argv[2];
  if (!/^[a-z][a-z0-9-]+$/.test(id ?? '')) throw Error('Expected a trial ID');
  const plan = JSON.parse(readFileSync(new URL('./trials/' + id + '/plan.json', import.meta.url)));
  if (!/^[a-z][a-z0-9-]+$/.test(plan.fixture)) throw Error('Expected a fixture name');
  const study = await import('./' + plan.fixture + '.mjs');
  const { planHash, jobs, promptHash, rehearsal } = prepare(study, plan);
  console.log({ planHash, promptHash, tasks: rehearsal.length, reverse: rehearsal.filter(t => t.reverse).length,
    assignments: jobs.length, rule: plan.id, fallback: plan.fallback });
}
