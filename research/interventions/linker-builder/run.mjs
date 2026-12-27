// Paid, one active session. No generated code or commands run.
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { assignments } from '../../trials/paired.mjs';
import { build, tools } from './builder.mjs';
import { fixture, grade } from './workspace.mjs';
import { tasks } from './tasks.mjs';
import { panel } from './panel.mjs';

const token = process.env.OPENROUTER_API_KEY;
delete process.env.OPENROUTER_API_KEY;
assert(token && token.length > 10, 'Missing key');
const pins = {
  'deepseek/deepseek-v4.1-flash-1214': ['pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistral/contributor', 'Mistral']
};
const hashes = {
  calibration: 'bb81a3490df5e9f50096e41052338e595fd16f0d27a7b421569dfd6e33876c39',
  services: 'f19e3043df63c8cba3968648e019599d7a33d16414814aca84a161e62a67a7c1'
};
const [, , id, destination] = process.argv;
assert(Object.hasOwn(hashes, id) && destination);
const plan = JSON.parse(readFileSync(new URL('./trials/' + id + '/plan.json', import.meta.url)));
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, hashes[id]);
const path = resolve(destination);
assert(relative(resolve(import.meta.dirname, '../../..'), path).startsWith('..' + sep));
writeFileSync(path, JSON.stringify({ planHash, start: new Date().toISOString() }) + '\n', { flag: 'wx', mode: 0o600 });
const log = row => appendFileSync(path, JSON.stringify(row) + '\n');
const fixtures = Object.fromEntries(plan.tasks.map(t => [t, fixture((id === 'services' ? panel : tasks)[t])]));
let spent = 0;
for (const [i, job] of jobs.entries()) {
  const { model, task, arm } = job;
  const [pin, provider] = pins[model];
  const f = fixtures[task];
  let turns = 0, usd = 0;
  const start = Date.now();
  const attempt = await build(f, arm, async messages => {
    const body = JSON.stringify({ model, messages, tools, temperature: 0, max_tokens: 8192, stream: false,
      reasoning: { effort: 'low' }, usage: { include: true }, provider: { only: [pin], allow_fallbacks: false } });
    assert(!/\/Users\/|\/private\/|\/var\/folders\/|auth failed/i.test(body) && !body.includes(token));
    const reserve = ((Buffer.byteLength(body) + 2048) * 0.06 + 8192 * 0.25) / 1e6;
    assert(spent + reserve < plan.budgetUsd, 'Stop before budget');
    const turn = ++turns;
    log({ i, turn, stage: 'sent', model, pin, reserve });
    const sent = Date.now();
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST', body, redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }
    });
    const reply = await response.json();
    assert(response.ok && !reply.error, 'Request failed, check billing');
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
  const elapsedMs = Date.now() - start;
  const { reads, rejected } = attempt;
  const reason = attempt.mark ? 'protocol' : grade(f, attempt.edits);
  const mark = attempt.mark ?? (reason === 'pass' ? 'P' : 'F');
  const telemetry = {};
  if (id === 'services') {
    telemetry.targetedCjs = !!attempt.edits?.some(e => typeof e?.file === 'string' && Object.hasOwn(f.files, e.file) &&
      Number.isSafeInteger(e.line) && f.files[e.file].split('\n')[e.line - 1]?.includes('.cjs'));
    telemetry.defaultImport = !!attempt.edits?.some(e => typeof e?.text === 'string' && /^\s*import\s+[\w$]+\s+from\b/.test(e.text));
  }
  log({ i, outcome: { ...job, turns, reads, rejected, mark, reason, elapsedMs, usd, ...telemetry } });
  console.log(i, provider, task, arm, mark, reason, turns, elapsedMs, spent);
}
