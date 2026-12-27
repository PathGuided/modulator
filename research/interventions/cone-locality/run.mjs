// In-memory edits. Never execute model submissions.
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve, relative, sep } from 'node:path';
import { assignments } from '../../trials/paired.mjs';
import { ROUTES } from '../store-reference-landmark-toc/tasks.mjs';
import { session } from './live.mjs';
import { projects } from './projects.mjs';

const hashes = {
  panel: '13ea01f1a6f972c12ac75e259cb2b43d8b2f5f4a5d4b09f9dfb817aad3a4afd5',
  pilot: 'd2bb1f3b635132264869d30dfe2355fb626d8597061bf30744ac8129e4a1d726',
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

let spent = 0;
for (const [i, job] of jobs.entries()) {
  const partner = job.model.startsWith('deepseek/') ? 'mistralai/mistral-5-nano' : 'deepseek/deepseek-v4.1-flash-1214';
  let cost = 0, turn = 0;
  const started = Date.now();
  const result = await session(projects[id][job.task], job.arm, job.model, async (messages, tools) => {
    const [model, pin, provider] = ROUTES[turn ? partner : job.model];
    turn++;
    const body = JSON.stringify({ model, tools, messages, usage: { include: true },
      reasoning: { effort: 'low' }, temperature: 0,
      max_tokens: 8192, stream: false, provider: { only: [pin], allow_fallbacks: false } });
    assert(!/\/Users\/|\/private\/|\/var\/folders\/|auth failed/i.test(body));
    const reserve = ((Buffer.byteLength(body) + 2048) * 0.06 + 8192 * 0.25) / 1e6;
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
