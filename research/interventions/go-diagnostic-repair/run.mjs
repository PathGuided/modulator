// Paid. Run only after offline checks and verification of the current pins.
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { assignments } from '../../trials/paired.mjs';
import { calibration, faults } from './faults.mjs';
import { workspace, submit, testReport } from './workspace.mjs';
import { prepareGrader } from './grader.mjs';
import { build, tools } from './builder.mjs';

const hashes = {
  'native-read': '2c777871ff69a1d8e0c7b3622c03c86bd831ce3c03b87ba568826d8a9fb99393',
  calibration: '2ec9ae2ec0bdc9716901ae544b99d192179f5ccbaf3636cee2b5b34a11b67531',
};
const routes = {
  'deepseek/deepseek-v4.1-flash-1214': ['pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistral/contributor', 'Mistral'],
};
const [, , id, destination] = process.argv;
assert(Object.hasOwn(hashes, id) && destination);
const plan = JSON.parse(readFileSync(new URL('./trials/' + id + '/plan.json', import.meta.url)));
const { jobs, planHash } = assignments(plan);
assert.equal(hashes[id], planHash);
const token = process.env.OPENROUTER_API_KEY;
delete process.env.OPENROUTER_API_KEY;
assert(token && token.length > 10);
const native = id === 'calibration' ? null : await import('./native-read.mjs');
const runBuilder = native?.nativeBuild ?? build;
const declarations = native?.declarations ?? tools;
const path = resolve(destination);
assert(relative(resolve(import.meta.dirname, '../../..'), path).startsWith('..' + sep));
writeFileSync(path, JSON.stringify({ planHash, start: new Date().toISOString() }) + '\n', { flag: 'wx', mode: 0o600 });
const log = row => appendFileSync(path, JSON.stringify(row) + '\n');
const root = mkdtempSync(join(tmpdir(), 'builder-trial-'));
let spent = 0;
try {
  const grade = prepareGrader(root);
  assert(grade(workspace(root)).pass);
  const inputs = new Map();
  for (const task of plan.tasks) {
    const changes = (id === 'calibration' || id === 'native-read' ? calibration : faults)[task];
    const cwd = workspace(root, changes);
    inputs.set(task, { cwd, changes, fixture: testReport(cwd) });
  }
  for (const [i, job] of jobs.entries()) {
    const { cwd, changes, fixture } = inputs.get(job.task);
    const { model } = job;
    const [pin, provider] = routes[model];
    let turns = 0, usd = 0;
    const started = Date.now();
    const result = await runBuilder(cwd, fixture, job.arm, async messages => {
      const body = JSON.stringify({ model, messages, tools: declarations, temperature: 0, max_tokens: 8192, stream: false,
        reasoning: { effort: 'low' }, usage: { include: true }, provider: { only: [pin], allow_fallbacks: false } });
      assert(!/\/Users\/|\/private\/|\/var\/folders\/|auth failed/i.test(body) && !body.includes(token));
      const reserve = ((Buffer.byteLength(body) + 2048) * 0.06 + 8192 * 0.25) / 1e6;
      assert(spent + reserve < plan.budgetUsd, 'Stop before budget');
      const turn = ++turns;
      log({ i, turn, stage: 'sent', model, pin, reserve });
      const sent = Date.now();
      const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST', body, redirect: 'error',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      });
      const reply = await response.json();
      assert(response.ok && !reply.error, 'Request failed, verify billing');
      const choice = reply.choices?.[0];
      const { cost, prompt_tokens: input, completion_tokens: output } = reply.usage ?? {};
      assert(Number.isFinite(cost) && cost >= 0);
      spent += cost;
      usd += cost;
      log({ i, turn, stage: 'billed', model: reply.model, provider: reply.provider, cost, spent,
        input, output, ms: Date.now() - sent, stop: choice?.finish_reason });
      assert.equal(reply.model, model);
      assert.equal(reply.provider, provider);
      assert(cost <= reserve && spent < plan.budgetUsd);
      assert(Number.isSafeInteger(input) && Number.isSafeInteger(output));
      assert(['stop', 'tool_calls', 'length'].includes(choice?.finish_reason));
      assert(!/auth failed/i.test(JSON.stringify(choice)));
      return choice;
    });
    const elapsedMs = Date.now() - started;
    const candidate = result.edits && workspace(root, changes);
    const verdict = result.mark ? { reason: 'protocol' } : submit(candidate, result.edits)
      ? grade(candidate) : { pass: false, reason: 'rejected edits' };
    const mark = result.mark ?? (verdict.pass ? 'P' : 'F');
    log({ i, outcome: { ...job, turns, actions: result.actions, telemetry: result.telemetry, mark, reason: verdict.reason, elapsedMs, usd } });
    console.log(i, provider, job.task, job.arm, mark, verdict.reason, turns, spent);
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
