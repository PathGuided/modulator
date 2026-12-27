import assert from 'node:assert/strict';
import { appendFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve, relative, sep } from 'node:path';
import { assignments } from '../../trials/paired.mjs';
import { ROUTES } from '../store-reference-landmark-toc/tasks.mjs';
import { wire, decode } from '../review-repair-effort/wire.mjs';
import { review } from './review.mjs';
import { pilot } from './tasks.mjs';
import calibration from './trials/pilot/plan.json' with { type: 'json' };

import replication from './trials/panel/plan.json' with { type: 'json' };
const confirm = process.argv.includes('--panel');
const plan = confirm ? replication : calibration;
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, confirm ? '9f2b4569a42c7014d817e4d057bd96b254b3e08f4648a356d10b566edcbc3a64' : '4e6fdd2b90911c3d9458194084ceb64ea4e89cd8435900f0c2e2550104f1bda3');
const allowed = ['node test.mjs', 'git diff HEAD', 'git status --short', 'git diff --check', 'ls'];
function expose(payload) {
  const bash = payload.tools.find(t => t.function.name === 'bash').function;
  bash.parameters.properties.command.enum = allowed;
  bash.description += ' This sandbox accepts only the exact commands ' + allowed.join(', ') + '.';
  const blocked = new Set();
  for (const message of payload.messages) {
    for (const call of message.tool_calls ?? []) {
      if (call.function.name === 'bash' && JSON.parse(call.function.arguments).command === '') blocked.add(call.id);
    }
    if (message.role === 'tool' && blocked.has(message.tool_call_id)) {
      assert(message.content.includes('Not run.'));
      message.content = 'Sandbox declined that command. Use one exact command from this list: ' + allowed.join(', ') + '.';
    }
  }
}

const fixtures = confirm ? (await import('./panel.mjs')).panel : pilot;
assert.deepEqual(Object.keys(fixtures), plan.tasks);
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
  const label = (provider === 'Mistral' ? 'openrouter-mistral-contributor/' : 'openrouter-pareto/') + model;
  let cost = 0, turns = 0, invalid, declined = 0;
  const start = Date.now();
  const ask = async (context, root, record) => {
    const payload = wire(context, 'low', root);
    expose(payload);
    payload.model = model;
    payload.provider = { only: [pin], allow_fallbacks: false };
    payload.max_tokens = 16384;
    const body = JSON.stringify(payload);
    assert(!body.includes(key));
    if (!turns) {
      const k = model + '/' + fixtures[job.task].id;
      const base = structuredClone(payload);
      if (record) {
        const last = base.messages.at(-1);
        assert(last.content.endsWith('\n\n' + record));
        last.content = last.content.slice(0, -record.length - 2);
      }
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
  try { result = await review(fixtures[job.task], job.arm, label, ask, plan.budgetUsd); }
  catch (e) {
    if (!invalid) throw e;
    result = { mark: invalid, turns, elapsedMs: Date.now() - start };
  }
  assert.equal(result.turns, turns);
  log({ i, outcome: { ...job, ...result, usd: cost } });
  console.log(i, job.task, job.arm, result.mark, result.verdict, spent);
}
