// In-memory edits. Never execute model submissions.
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve, relative, sep } from 'node:path';
import { assignments } from '../../trials/paired.mjs';
import { ROUTES } from '../store-reference-landmark-toc/tasks.mjs';
import { session } from './build.mjs';
import { projects } from './projects.mjs';
import { check } from './check-command.mjs';

const hashes = {
  pilot: 'f1e7adaf392d772fb97ba8db43cdbc1f77cc7519a86d2a27f465098fd0ca52d1',
};
const [, , id, file] = process.argv;
assert(Object.hasOwn(hashes, id) && file);
const plan = JSON.parse(readFileSync(new URL('./trials/' + id + '/plan.json', import.meta.url)));
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, hashes[id]);
const path = resolve(realpathSync(dirname(resolve(file))), basename(file));
assert(relative(realpathSync(resolve(import.meta.dirname, '../../..')), path).startsWith('..' + sep));
const token = process.env.OPENROUTER_API_KEY;
delete process.env.OPENROUTER_API_KEY;
assert(token && token.length > 10);

writeFileSync(path, JSON.stringify({ planHash, start: new Date().toISOString() }) + '\n', { flag: 'wx', mode: 0o600 });
const log = row => appendFileSync(path, JSON.stringify(row) + '\n');

const initial = {};
for (const task of plan.tasks) {
  const spec = projects[id][task];
  initial[task] = check(spec, spec.files);
  assert(initial[task].timeout && initial[task].frames.length, 'No initial frame for ' + task);
}
log({ initial });
let spent = 0;
for (const [i, job] of jobs.entries()) {
  let cost = 0, turn = 0;
  const started = Date.now();
  const result = await session(projects[id][job.task], job.arm, initial[job.task], async (messages, tools) => {
    const [model, pin, provider] = ROUTES[job.model];
    turn++;
    const body = JSON.stringify({ model, tools, messages, usage: { include: true },
      reasoning: { effort: provider === 'Tencent' ? 'high' : 'low' }, temperature: 0,
      max_tokens: 16384, stream: false, provider: { only: [pin], allow_fallbacks: false } });
    assert(!/\/Users\/|\/private\/|\/var\/folders\/|auth failed/i.test(body));
    const reserve = ((Buffer.byteLength(body) + 2048) * 0.06 + 16384 * 0.25) / 1e6;
    assert(spent + reserve < plan.budgetUsd && !body.includes(token));
    log({ i, turn, stage: 'sent', model, pin, reserve });
    const start = Date.now();
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST', body, redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    });
    const r = await response.json();
    assert(response.ok && !r.error, 'Request failed. Check billing.');
    const elapsedMs = Date.now() - start;
    const { cost: usd, prompt_tokens: input, completion_tokens: output } = r.usage ?? {};
    assert(Number.isFinite(usd) && usd >= 0);
    spent += usd;
    cost += usd;
    const choice = r.choices?.[0];
    log({ i, turn, stage: 'billed', model: r.model, provider: r.provider, input, output, usd, elapsedMs, stop: choice?.finish_reason });
    assert.equal(r.provider, provider);
    assert.equal(r.model, model);
    assert(spent < plan.budgetUsd && usd <= reserve);
    assert(Number.isSafeInteger(input) && Number.isSafeInteger(output));
    assert(['stop', 'length', 'tool_calls'].includes(choice?.finish_reason));
    assert(!/auth failed/i.test(JSON.stringify(choice)));
    return choice;
  });
  assert.equal(result.turns, turn);
  log({ i, outcome: { ...job, ...result, usd: cost, elapsedMs: Date.now() - started } });
  console.log(i, job.model, job.task, job.arm, result, spent);
}
