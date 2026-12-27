// One billed decision per assignment. The model never gets a command executor.
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, relative, sep } from 'node:path';
import { assignments } from '../../trials/paired.mjs';
import { ROUTES } from '../store-reference-landmark-toc/tasks.mjs';
import { fixture, tools } from './choice.mjs';
import { grade } from './choice-grade.mjs';

const hashes = {
  'choice-calibration': '0eb26c237edae4093a6b0eb64a150f25850b40af77227b99e5997c2f359eefd4',
};
const [, , id, file] = process.argv;
assert(Object.hasOwn(hashes, id) && file);
const plan = JSON.parse(readFileSync(new URL('./trials/' + id + '/plan.json', import.meta.url)));
const { jobs, planHash } = assignments(plan);
assert.equal(planHash, hashes[id]);
const token = process.env.OPENROUTER_API_KEY;
delete process.env.OPENROUTER_API_KEY;
assert(token && token.length > 10);
const path = resolve(file);
assert(relative(resolve(import.meta.dirname, '../../..'), path).startsWith('..' + sep));
writeFileSync(path, JSON.stringify({ planHash, start: new Date().toISOString() }) + '\n', { flag: 'wx', mode: 0o600 });
const log = row => appendFileSync(path, JSON.stringify(row) + '\n');
let spent = 0;
for (const [i, job] of jobs.entries()) {
  const [model, pin, provider] = ROUTES[job.model];
  const f = fixture(job.task, job.arm);
  const body = JSON.stringify({ model, tools, messages: f.messages, usage: { include: true },
    reasoning: { effort: provider === 'Tencent' ? 'high' : 'low' }, temperature: 0,
    max_tokens: 4096, stream: false, provider: { only: [pin], allow_fallbacks: false } });
  const reserve = ((Buffer.byteLength(body) + 2048) * 0.06 + 4096 * 0.25) / 1e6;
  assert(spent + reserve < plan.budgetUsd && !body.includes(token));
  log({ i, stage: 'sent', model, pin, reserve });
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
  const choice = r.choices?.[0];
  log({ i, stage: 'billed', model: r.model, provider: r.provider, input, output, usd, elapsedMs, stop: choice?.finish_reason });
  assert.equal(r.provider, provider);
  assert.equal(r.model, model);
  assert(spent < plan.budgetUsd && usd <= reserve);
  assert(Number.isSafeInteger(input) && Number.isSafeInteger(output));
  assert(['stop', 'length', 'tool_calls'].includes(choice?.finish_reason));
  assert(!/auth failed/i.test(JSON.stringify(choice)));
  const result = grade(choice, f);
  log({ i, outcome: { ...job, ...result, usd, elapsedMs } });
  console.log(i, provider, job.task, job.arm, result.mark, result.kind, result.matched, spent);
}
