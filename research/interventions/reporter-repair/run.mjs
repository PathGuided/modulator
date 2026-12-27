import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';

const key = process.env.OPENROUTER_API_KEY;
delete process.env.OPENROUTER_API_KEY;
assert(key && key.length > 10);
const home = mkdtempSync(join(tmpdir(), 'reporter-home-'));
process.env.HOME = home;
try {
  const { build } = await import('./host.mjs');
  const { label, payload, decode, ROUTES, models } = await import('./payload.mjs');
  const { tasks } = await import('./services.mjs');
  const { assignments } = await import('../../trials/paired.mjs');
  const { default: plan } = await import('./trials/pilot/plan.json', { with: { type: 'json' } });
  const { jobs, planHash } = assignments(plan);
  assert.equal(planHash, '8993116d6565a9ef20f472aa1fee24dc7ac6a6ccf5348e00d9924d045ca0cbf5');
  assert.deepEqual(plan.tasks, tasks);
  assert.deepEqual(plan.models, models);
  const file = process.argv[2];
  const log = join(realpathSync(dirname(resolve(file))), basename(file));
  assert(relative(realpathSync(resolve(import.meta.dirname, '../../..')), log).startsWith('..' + sep));
  writeFileSync(log, JSON.stringify({ planHash, start: new Date().toISOString() }) + '\n', { flag: 'wx', mode: 0o600 });
  const record = value => appendFileSync(log, JSON.stringify(value) + '\n');
  const prefixes = new Map();
  let spent = 0;
  for (const [i, job] of jobs.entries()) {
    const [model, pin, backend] = ROUTES[job.model];
    let turns = 0, cost = 0, invalid;
    const ask = async (context, root) => {
      const request = payload(context, model, root);
      const body = JSON.stringify(request);
      assert.deepEqual(request.provider, { only: [pin], allow_fallbacks: false });
      assert(!body.includes(key));
      if (!turns) {
        const id = model + '/' + job.task;
        if (!prefixes.has(id)) prefixes.set(id, body);
        assert(prefixes.get(id) === body, 'Unexpected difference before live continuation.');
      }
      const reserve = ((Buffer.byteLength(body) + 2048) * 0.09 + request.max_tokens * 0.28) / 1e6;
      assert(spent + reserve < plan.budgetUsd, 'Insufficient headroom for the next call.');
      record({ i, stage: 'sent', turn: ++turns, model, pin, reserve });
      const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST', body, redirect: 'error',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      });
      const reply = await response.json();
      assert(response.ok && !reply.error, 'Provider failure. Reconcile before continuing.');
      const { usage, provider } = reply;
      const choice = reply.choices?.[0];
      assert(Number.isFinite(usage?.cost) && usage.cost >= 0);
      spent += usage.cost;
      cost += usage.cost;
      record({ i, stage: 'billed', turn: turns, model: reply.model, provider, usd: usage.cost,
        input: usage.prompt_tokens, output: usage.completion_tokens, stop: choice?.finish_reason });
      assert.equal(provider, backend);
      assert.equal(reply.model, model);
      assert(spent < plan.budgetUsd && usage.cost <= reserve);
      assert(!/auth failed/i.test(JSON.stringify(choice)));
      assert(['length', 'stop', 'tool_calls'].includes(choice?.finish_reason));
      if (choice.finish_reason === 'length') invalid = 'C';
      else {
        try {
          const result = decode(choice, usage);
          if (result.content.some(b => b.type === 'text' || b.type === 'toolCall')) return result;
        } catch (err) { if (!(err instanceof SyntaxError || err instanceof TypeError)) throw err; }
        invalid = 'I';
      }
      throw Error('Unusable reply');
    };
    const start = Date.now();
    let result;
    try { result = await build(job.task, job.arm, label(model), ask); }
    catch (err) {
      if (!invalid) throw err;
      result = { mark: invalid, turns, elapsedMs: Date.now() - start };
    }
    assert.equal(result.turns, turns);
    record({ i, outcome: { ...job, ...result, usd: cost } });
    console.log(i, job.task, job.arm, result.mark, turns, result.prompt, result.checks, spent);
  }
} finally {
  rmSync(home, { recursive: true, force: true });
}
