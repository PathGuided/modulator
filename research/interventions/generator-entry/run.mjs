import assert from 'node:assert/strict';
import { appendFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve, relative, sep } from 'node:path';
import { assignments } from '../../trials/paired.mjs';
import { ROUTES } from '../store-reference-landmark-toc/tasks.mjs';
import { wire, decode } from '../review-repair-effort/wire.mjs';
import { session, tasks } from './host.mjs';
import plan from './trials/pilot/plan.json' with { type: 'json' };

const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '6bc6360fc3408ec69592bdf38e55a4422f31cf826ee319b4e5bb6fbe4fc97e47');
assert.deepEqual(tasks, plan.tasks);
const file = process.argv[2];
const path = resolve(realpathSync(dirname(resolve(file))), basename(file));
assert(relative(realpathSync(resolve(import.meta.dirname, '../../..')), path).startsWith('..' + sep));
const key = process.env.OPENROUTER_API_KEY;
delete process.env.OPENROUTER_API_KEY;
assert(key && key.length > 10);
writeFileSync(path, JSON.stringify({ planHash, start: new Date().toISOString() }) + '\n', { mode: 0o600, flag: 'wx' });
const log = row => appendFileSync(path, JSON.stringify(row) + '\n');
const prefixes = new Map();
let spent = 0;

for (const [i, job] of jobs.entries()) {
  const [model, pin, provider] = ROUTES[job.model];
  const label = (provider === 'Tencent' ? 'openrouter-tencent/' : provider === 'Mistral' ? 'openrouter-mistral-contributor/' : 'openrouter-pareto/') + model;
  let cost = 0, turns = 0, invalid, declined = 0;
  const start = Date.now();
  const ask = async (context, { root }) => {
    const payload = wire(context, 'low', root);
    if (provider === 'Tencent') payload.reasoning.effort = 'high';
    payload.model = model;
    payload.provider = { only: [pin], allow_fallbacks: false };
    payload.max_tokens = 16384;
    // Normalize only timing, token estimates and TAP durations from the
    // identical scripted prefix. Keep failure text and source locations.
    for (const m of payload.messages) if (m.role === 'tool' && ['smoke', 'consumer', 'page'].includes(m.tool_call_id)) {
      m.content = m.content.replace(/\| [\d.]+ of Infinity min/g, '| elapsed of Infinity min')
        .replace(/\| context \d+ of /g, '| context estimate of ')
        .replace(/duration_ms:?\s+[\d.]+/g, 'duration_ms <elapsed>');
    }
    const body = JSON.stringify(payload);
    assert(!body.includes(key));
    if (!turns) {
      const k = model + '/' + job.task;
      const base = structuredClone(payload);
      const page = base.messages.find(m => m.role === 'tool' && m.tool_call_id === 'page');
      assert(page);
      page.content = page.content.replace(/\n\[modulator\] (?:Possible writer of this file: .*|Earlier header marks this file as generated or protected\.)(?=\n\[harness\]|$)/, '');
      if (!prefixes.has(k)) prefixes.set(k, JSON.stringify(base));
      assert(prefixes.get(k) === JSON.stringify(base), 'Unexpected first request difference');
    }
    const reserve = ((Buffer.byteLength(body) + 2048) * 0.06 + payload.max_tokens * 0.25) / 1e6;
    assert(spent + reserve < plan.budgetUsd);
    log({ i, stage: 'sent', turn: ++turns, model, pin, reserve });
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST', body, redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    });
    const reply = await response.json();
    assert(response.ok && !reply.error, 'Provider failure. Reconcile before continuing.');
    const { usage } = reply;
    const choice = reply.choices?.[0];
    assert(Number.isFinite(usage?.cost) && usage.cost >= 0);
    spent += usage.cost;
    cost += usage.cost;
    log({ i, stage: 'billed', turn: turns, model: reply.model, provider: reply.provider, usd: usage.cost,
      input: usage.prompt_tokens, output: usage.completion_tokens, stop: choice?.finish_reason });
    assert.equal(reply.provider, provider);
    assert.equal(reply.model, model);
    assert(spent < plan.budgetUsd && usage.cost <= reserve);
    assert(!/auth failed/i.test(JSON.stringify(choice)));
    assert(['length', 'stop', 'tool_calls'].includes(choice?.finish_reason));
    if (choice.finish_reason === 'length') invalid = 'C';
    else {
      try {
        const result = decode(choice, usage);
        const calls = result.content.filter(b => b.type === 'toolCall');
        const allowed = payload.tools.find(t => t.function.name === 'bash').function.parameters.properties.command.enum;
        if (calls.length && calls.every(c => c.name === 'bash' && !allowed.includes(c.arguments?.command))) declined++;
        else declined = 0;
        if (declined === 3) { invalid = 'I'; throw Error('Persistent sandbox refusal'); }
        if (result.content.some(b => b.type === 'text' || b.type === 'toolCall')) return result;
      } catch (e) { if (!(e instanceof SyntaxError || e instanceof TypeError)) throw e; }
      invalid = 'I';
    }
    throw Error('Unusable provider response');
  };
  let result;
  try {
    const completed = await session(job.task, job.arm, {
      model: label, complete: ask, spend: { usd: 0, limit: plan.budgetUsd },
    });
    const { calls: turns, ms: elapsedMs, ...metrics } = completed;
    result = { turns, elapsedMs, ...metrics };
  } catch (e) {
    if (!invalid) throw e;
    result = { mark: invalid, turns, elapsedMs: Date.now() - start };
  }
  assert.equal(result.turns, turns);
  log({ i, outcome: { ...job, ...result, usd: cost } });
  console.log(i, job.task, job.arm, result.mark, result.checks, spent);
}
