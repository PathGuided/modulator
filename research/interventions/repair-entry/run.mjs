// One serial calibration block. Keep only metadata after each disposable session.
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { assignments } from '../../trials/paired.mjs';
import { model, session } from './host.mjs';
import { services } from '../review-repair-effort/services.mjs';
import { approved, decode, mayStart, reserve, wire } from './wire.mjs';
import plan from './trials/calibration/plan.json' with { type: 'json' };

const key = process.env.OPENROUTER_API_KEY;
delete process.env.OPENROUTER_API_KEY;
assert.ok(key && key.length > 10);
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, '6e719f70f3a1a31b541414861faadf9452b26c49be9578e60a4f007537c9969e');
assert.ok(process.argv[2] && process.env.TMPDIR);
const root = realpathSync(tmpdir());
assert.ok(relative(resolve(import.meta.dirname, '../../..'), root).startsWith('..' + sep));
assert.match(process.argv[2], /^[a-zA-Z0-9_-]+$/);
const dir = join(root, process.argv[2]);
mkdirSync(dir, { mode: 0o700 });
const path = join(dir, 'checkpoint.jsonl');
writeFileSync(path, JSON.stringify({ planHash, start: new Date().toISOString() }) + '\n', { mode: 0o600, flag: 'wx' });
const log = row => appendFileSync(path, JSON.stringify(row) + '\n');
const prefixes = new Map();
let spent = 0;
for (const [i, job] of jobs.entries()) {
  let usd = 0, calls = 0, reasoning = 0, cached = 0, output = 0, tools = 0, input = 0;
  let invalid, start, firstTools = [];
  const ask = async (context, level, root) => {
    start ??= Date.now();
    const { reasoning: setting, ...payload } = wire(context, level, root);
    if (!calls) {
      if (!prefixes.has(job.task)) prefixes.set(job.task, payload);
      assert.ok(JSON.stringify(prefixes.get(job.task)) === JSON.stringify(payload), 'Exposure differs');
    }
    const body = JSON.stringify({ ...payload, reasoning: setting });
    assert.ok(!body.includes(key));
    assert.ok(mayStart(spent, plan.budgetUsd), 'Insufficient reserve');
    log({ i, turn: ++calls, stage: 'sent', reserve, spent, level });
    const sent = Date.now();
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST', redirect: 'error', body,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }
    });
    const reply = await response.json();
    assert.ok(response.ok && !reply.error, 'Check billing before any continuation');
    const { usage, provider } = reply;
    const choice = reply.choices?.[0];
    assert.ok(Number.isFinite(usage?.cost) && usage.cost >= 0);
    usd += usage.cost;
    spent += usage.cost;
    const thought = usage.completion_tokens_details?.reasoning_tokens ?? null;
    log({ i, turn: calls, stage: 'billed', model: reply.model, provider, usd: usage.cost, spent, thought,
      ms: Date.now() - sent, stop: choice?.finish_reason, input: usage.prompt_tokens, output: usage.completion_tokens });
    assert.equal(provider, approved);
    assert.equal(reply.model, model);
    assert.ok(usage.cost <= reserve && spent < plan.budgetUsd);
    assert.ok(!/auth failed/i.test(JSON.stringify(choice)));
    assert.ok([thought ?? 0, usage.completion_tokens, usage.prompt_tokens].every(n => Number.isSafeInteger(n) && n >= 0));
    reasoning = thought === null || reasoning === null ? null : reasoning + thought;
    if (calls === 1) firstTools = (choice.message?.tool_calls ?? []).map(t => {
      const name = t.function?.name;
      return ['bash','read','write','edit'].includes(name) ? name : 'unknown';
    });
    cached += usage.prompt_tokens_details?.cached_tokens ?? 0;
    input += usage.prompt_tokens;
    output += usage.completion_tokens;
    tools += choice?.message?.tool_calls?.length ?? 0;
    assert.ok(['length', 'stop', 'tool_calls'].includes(choice?.finish_reason));
    if (choice.finish_reason === 'length') invalid = 'C';
    else {
      try {
        const result = decode(choice, usage);
        if (result.content.some(b => b.type === 'text' || b.type === 'toolCall')) return result;
      } catch (e) { if (!(e instanceof SyntaxError || e instanceof TypeError)) throw e; }
      invalid = 'I';
    }
    throw new Error('Unusable response');
  };
  let grade;
  try { grade = await session(services[job.task], job.arm, ask); }
  catch (e) {
    if (!invalid) throw e;
    grade = { mark: invalid, ms: Date.now() - start };
  }
  const outcome = { ...job, ...grade, firstTools, usd, calls, tools, input, cached, output, reasoning };
  log({ i, outcome });
  console.log(outcome, { spent });
}
