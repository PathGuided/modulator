// Paid runner. Send only the bounded public pack history and tool replies.
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { assignments } from '../../trials/paired.mjs';
const hashes = {
  retry: 'f92d51f9d9b1cecd9b487c6170fa6d503dddfc609171395744006965874c5fc1',
  calibration: '4ec1b89d65a4f6b1db26e02ba92b2131795fab24693a1cf4e906951a4670ea42',
};
const routes = {
  'deepseek/deepseek-v4.1-flash-1214': ['pareto-inference/fp8', 'Pareto Inference'],
  'mistralai/mistral-5-nano': ['mistral/contributor', 'Mistral'],
};
const [, , id, destination] = process.argv;
assert(Object.hasOwn(hashes, id) && destination);
const plan = JSON.parse(readFileSync(new URL('./trials/' + id + '/plan.json', import.meta.url)));
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, hashes[id]);
const token = process.env.OPENROUTER_API_KEY;
delete process.env.OPENROUTER_API_KEY;
assert(token && token.length > 10);
const path = resolve(destination);
assert(!Object.hasOwn(process.env,'OPENROUTER_API_KEY'));
assert(relative(resolve(import.meta.dirname, '../../..'), realpathSync(dirname(path))).startsWith('..' + sep));
const { session, tools } = await import('./retry.mjs');
writeFileSync(path, JSON.stringify({ planHash, start: new Date().toISOString() }) + '\n', { flag: 'wx', mode: 0o600 });
const log = row => appendFileSync(path, JSON.stringify(row) + '\n');
let spent = 0;
for (const [i, job] of jobs.entries()) {
  const { model, task, arm } = job;
  const [pin, provider] = routes[model];
  let turns = 0, usd = 0;
  const started = Date.now();
  const result = await session(task, arm, async messages => {
    const body = JSON.stringify({
      model, messages, tools, temperature: 0, max_tokens: 8192, stream: false,
      reasoning: { effort: 'low' }, usage: { include: true }, provider: { only: [pin], allow_fallbacks: false },
    });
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
    assert(!/auth failed/i.test(JSON.stringify(choice)), 'Authentication failure');
    return choice;
  });
  const elapsedMs = Date.now() - started;
  log({ i, outcome: { ...job, turns, ...result, elapsedMs, usd } });
  console.log(i, model, task, arm, result.mark, 'turns', turns, 'reads', result.reads.length, 'running', spent);
}
