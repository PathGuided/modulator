import assert from 'node:assert/strict';
import { appendFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve, relative, sep } from 'node:path';
import { assignments } from '../../trials/paired.mjs';
import { ROUTES } from '../store-reference-landmark-toc/tasks.mjs';
import { wire, decode } from '../review-repair-effort/wire.mjs';
import { review } from './host.mjs';
import { pilot } from './tasks.mjs';
import calibration from './trials/pilot/plan.json' with { type: 'json' };
import { help, permit, extraCommands } from './policy.mjs';
import { execFileSync } from 'node:child_process';
import replication from './trials/panel/plan.json' with { type: 'json' };
const confirm = process.argv.includes('--panel');
const plan = confirm ? replication : calibration;
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, confirm ? '6122e17b8c8fb110038e2a20bcdc96386c00e145f7fe196886553f3fea548205' : '4b590176a9635a30de963e7bde1c42a612554be964dbd4180b6ec50f64de94d4');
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
  assert.equal(execFileSync("ruff", ["--version"], { encoding: "utf8" }).trim(), "ruff 0.17.8");
  let cost = 0, turns = 0, invalid, declined = 0;
  const start = Date.now();
  const ask = async (context, root) => {
    const payload = wire(context, 'low', root);
    const extra = confirm ? extraCommands(fixtures[job.task]) : [];
    payload.tools.find(t => t.function.name === 'bash').function.description += ' ' + help +
      (confirm ? ' Also accepts ' + extra.join(', ') + '.' : '');
    payload.model = model;
    payload.provider = { only: [pin], allow_fallbacks: false };
    payload.max_tokens = 16384;
    const body = JSON.stringify(payload);
    assert(!body.includes(key));
    if (!turns) {
      const k = model + '/' + fixtures[job.task].id;
      const base = structuredClone(payload);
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
        if (calls.length && calls.every(c => c.name === 'bash' && !permit(c.arguments?.command, extra))) declined++;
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
