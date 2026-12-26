// Offline qualification. Only run the trusted, unchanged smoke-test fixtures.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assignments } from '../../trials/paired.mjs';
import { check } from './compiler.mjs';
import { tasks } from './projects.mjs';
import { config, start } from './session.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
const files = ['compiler.mjs', 'projects.mjs', 'session.mjs'];
export const sourceHashes = Object.fromEntries(files.map(name => [name, hash(readFileSync(new URL(name, import.meta.url)))]));

function smoke(task) {
  const dir = mkdtempSync(join(tmpdir(), 'ts-checkpoint-'));
  try {
    mkdirSync(join(dir, 'src'));
    for (const [name, text] of Object.entries(task.files)) writeFileSync(join(dir, name), text);
    execFileSync(process.execPath, ['--test', 'smoke.test.mjs'], {
      cwd: dir, env: { PATH: process.env.PATH }, timeout: 5000, stdio: 'pipe',
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function schedule(plan) {
  const result = assignments(plan);
  assert.deepEqual(sourceHashes, plan.files);
  assert.deepEqual(plan.tasks, tasks.map(t => t.id));
  assert.deepEqual(plan.healthy, tasks.filter(t => t.healthy).map(t => t.id));
  assert.equal(plan.packDigest, config.packs[0].digest);
  const prompts = [];
  for (const task of tasks) {
    for (const model of plan.models) {
      for (const arm of Object.keys(plan.arms)) {
        const { prompt } = start(task, model, arm);
        prompts.push([task.id, model, arm, hash(prompt)]);
      }
    }
  }
  const promptHash = hash(JSON.stringify(prompts));
  if (plan.promptHash) assert.equal(promptHash, plan.promptHash);
  return { ...result, promptHash };
}

export function qualify() {
  return tasks.map(task => {
    smoke(task);
    const baseline = check(task.files);
    assert.ok(baseline.typeOnly);
    const broken = [...new Set(baseline.diagnostics.map(d => d.path))];
    assert.deepEqual(broken, task.healthy ? [] : ['src/client.ts'], task.id);
    const reference = { ...task.files, ...task.reference };
    assert.deepEqual(check(reference, task.hidden), { typeOnly: true, diagnostics: [] }, task.id);
    return { id: task.id, smoke: true, broken, reference: true };
  });
}

if (import.meta.main) {
  const plan = JSON.parse(readFileSync(new URL('trials/consumer-compatibility/plan.json', import.meta.url)));
  const { planHash, promptHash, jobs } = schedule(plan);
  const cases = qualify();
  console.log({ planHash, promptHash, assignments: jobs.length, smoke: cases.length,
    broken: cases.filter(c => c.broken.length).length, references: cases.length });
}
