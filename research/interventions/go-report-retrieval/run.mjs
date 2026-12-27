// Explicit paid runner. Standalone offline verification is in analyze.mjs.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { resolve, relative, sep } from 'node:path';
import assert from 'node:assert/strict';
import { assignments } from '../../trials/paired.mjs';
import { ROUTES } from '../store-reference-landmark-toc/tasks.mjs';
import { fixtures } from './evidence.mjs';
import { session } from './session.mjs';

const hashes = {
  calibration: 'ceb82adef9c899d9918cd1063e3b6bc430eff666fdf0dc8bf81362597f4805ff',
  triage: '54f660d8f58cf3aae2210c770dc9b2c124162f66d4173fa09618b7f117f390ae',
};
const [, , trial, destination] = process.argv;
assert(Object.hasOwn(hashes, trial) && destination);
const output = resolve(destination);
assert(relative(resolve(import.meta.dirname, '../../..'), output).startsWith('..' + sep));
assert(!existsSync(output));
const plan = JSON.parse(readFileSync(new URL('./trials/' + trial + '/plan.json', import.meta.url)));
const { planHash, jobs } = assignments(plan);
assert.equal(planHash, hashes[trial]);
const key = process.env.OPENROUTER_API_KEY;
assert(key && key.length > 10);
delete process.env.OPENROUTER_API_KEY;
const examples = await fixtures(plan.tasks);
const log = event => appendFileSync(output, JSON.stringify(event) + '\n', { mode: 0o600 });
log({ planHash, start: new Date().toISOString() });
let spent = 0, pending = 0;
async function run(i) {
  const job = jobs[i];
  const [model, only, provider] = ROUTES[job.model];
  assert(['Pareto Inference', 'Mistral'].includes(provider));
  let usd = 0, elapsedMs = 0, usageIn = 0, usageOut = 0, turn = 0;
  const outcome = await session(examples[job.task], job.arm, async messages => {
    const body = JSON.stringify({
      model, provider: { only: [only], allow_fallbacks: false }, messages, temperature: 0,
      max_tokens: 4096, reasoning: { effort: 'low' }, stream: false, usage: { include: true },
    });
    assert(!/\/Users\/|\/private\/|\/var\/folders\/|auth failed/i.test(body) && !body.includes(key));
    // Charge every input byte as one uncached token, plus framing, and reserve
    // the entire output allowance at prices above both pinned rates.
    const reserve = ((Buffer.byteLength(body) + 512) * 0.06 + 4096 * 0.25) / 1e6;
    assert(spent + pending + reserve < plan.budgetUsd, 'Insufficient reserve');
    pending += reserve;
    turn++;
    log({ i, turn, model, only, provider, reserve, stage: 'sent' });
    const start = Date.now();
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST', body, redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    });
    const r = await response.json();
    assert(response.ok && !r.error, 'Provider request failed, check billing before resuming');
    const cost = r.usage?.cost, ms = Date.now() - start;
    assert(Number.isFinite(cost) && cost >= 0);
    spent += cost;
    pending -= reserve;
    usd += cost;
    elapsedMs += ms;
    const { prompt_tokens: input, completion_tokens: tokens } = r.usage;
    const choice = r.choices?.[0];
    log({ i, turn, stage: 'billed', model: r.model, provider: r.provider, cost, total: spent,
      ms, input, tokens, stop: choice?.finish_reason });
    assert.equal(r.provider, provider);
    assert.equal(r.model, model);
    assert(cost <= reserve && spent < plan.budgetUsd);
    assert(Number.isSafeInteger(input) && Number.isSafeInteger(tokens));
    usageIn += input;
    usageOut += tokens;
    if (choice.finish_reason === 'tool_calls') return { content: '', cutoff: false };
    assert(['stop', 'length'].includes(choice.finish_reason));
    const content = choice.message?.content;
    assert(!/auth failed/i.test(content));
    return { content, cutoff: choice.finish_reason === 'length' };
  }, trial === 'triage');
  log({ i, outcome: { ...job, ...outcome, usd, elapsedMs, usageIn, usageOut } });
  console.log(i, provider, job.task, job.arm, outcome.mark, outcome.turns, spent);
}
let next = 0;
async function worker() {
  while (next < jobs.length) await run(next++);
}
await Promise.all(Array.from({ length: trial === 'triage' ? 2 : 1 }, worker));
