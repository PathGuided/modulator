// Development trials only. Never execute a proposed action or store model text.
import { createHash } from 'node:crypto';
import { readFileSync, openSync, writeSync, closeSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { actionPrompt, gradeAction } from './index.mjs';
import { createSeededRng } from '../../../src/eval/stats.mjs';
import { checkPlan, digest } from '../../trials/registry.mjs';

const routes = new Map([
  ['meta/muse-ember-1.1', { provider: 'Meta', prompt: 0.07, completion: 0.35 }],
  ['tencent/hy4.1-flash', { provider: 'Tencent', prompt: 0.035, completion: 0.1405 }],
]);
const maxTokens = 8000;
const hash = text => createHash('sha256').update(text).digest('hex');

export function schedule(plan) {
  checkPlan(plan);
  if (plan.stage !== 'decision' || plan.models.length * plan.repeats * plan.tasks.length * Object.keys(plan.arms).length > 200) {
    throw new Error('Expected a small action screen');
  }
  const random = createSeededRng(plan.seed);
  const jobs = [];
  for (const model of plan.models) {
    const route = routes.get(model);
    if (!route) throw new Error('Unsupported OpenRouter model');
    for (let repeat = 1; repeat <= plan.repeats; repeat++) {
      const block = [];
      for (const task of plan.tasks) {
        const base = actionPrompt({ taskId: task, arm: 'baseline' });
        for (const [arm, note] of Object.entries(plan.arms)) {
          const prompt = note ? base + '\n\n' + note : base;
          // Reserve one input token per byte and a buffer for message framing.
          const reserve = ((Buffer.byteLength(prompt) + 256) * route.prompt + maxTokens * route.completion) / 1e6;
          block.push({ model, repeat, task, arm, prompt, reserve });
        }
      }
      for (let i = block.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [block[i], block[j]] = [block[j], block[i]];
      }
      jobs.push(...block);
    }
  }
  return jobs;
}

export function scorecard(plan, rows) {
  const [header, ...records] = rows;
  const jobs = schedule(plan);
  if (header?.planHash !== digest(plan) || records.length !== jobs.length * 2 ||
      !Number.isFinite(Date.parse(header.started))) {
    throw new Error('Changed plan or incomplete schedule');
  }
  const scores = plan.models.flatMap(model => Object.keys(plan.arms).map(arm =>
    ({ model, arm, marks: [], usd: 0 })));
  for (const [i, job] of jobs.entries()) {
    const reservation = records[2 * i], reply = records[2 * i + 1];
    for (const key of ['model', 'repeat', 'arm', 'task']) {
      if (reservation[key] !== job[key] || reply[key] !== job[key]) throw new Error('Assignment mismatch');
    }
    if (reservation.promptHash !== hash(job.prompt) || reply.provider !== routes.get(job.model).provider ||
        !/^[0-9a-f]{64}$/.test(reply.responseHash) ||
        !Number.isFinite(reply.usd) || reply.usd < 0 || typeof reply.cutoff !== 'boolean' ||
        !Array.isArray(reply.problems) || reply.accepted !== (!reply.cutoff && !reply.problems.length)) {
      throw new Error('Invalid receipt');
    }
    const row = scores.find(r => r.model === job.model && r.arm === job.arm);
    const index = (job.repeat - 1) * plan.tasks.length + plan.tasks.indexOf(job.task);
    row.marks[index] = reply.cutoff ? 'C' : reply.accepted ? 'P' : reply.problems.includes('invalid-response') ? 'I' : 'F';
    row.usd += reply.usd;
  }
  return { planHash: header.planHash, date: header.started.slice(0, 10),
    scores: scores.map(row => ({ ...row, marks: row.marks.join(''), usd: Number(row.usd.toFixed(12)) })) };
}

async function request(job) {
  const { provider, prompt, completion } = routes.get(job.model);
  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(120000),
    headers: { Authorization: 'Bearer ' + process.env.OPENROUTER_API_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: job.model, messages: [{ role: 'user', content: job.prompt }],
      temperature: 0.3, reasoning: { effort: 'low' }, max_tokens: maxTokens,
      provider: { only: [provider.toLowerCase()], allow_fallbacks: false, max_price: { prompt, completion } },
    }),
  });
  if (!response.ok) throw new Error('OpenRouter HTTP ' + response.status);
  return response.json();
}

export async function run(jobs, budget, log, send) {
  let spent = 0;
  for (const { prompt, reserve, ...key } of jobs) {
    if (!(spent + reserve <= budget)) throw new Error('Budget exhausted');
    log({ ...key, reserve, promptHash: hash(prompt) });
    const data = await send({ ...key, prompt });
    const usd = data.usage?.cost;
    const choice = data.choices?.[0];
    if (!Number.isFinite(usd) || usd < 0) throw new Error('Missing cost');
    spent += usd;
    if (data.model !== key.model || data.provider !== routes.get(key.model).provider ||
        !['length', 'stop'].includes(choice?.finish_reason) || spent > budget) {
      log({ ...key, usd, aborted: true });
      throw new Error('Unexpected route, stop reason or cost');
    }
    const text = choice.message?.content;
    const grade = gradeAction(key.task, text);
    const cutoff = choice.finish_reason === 'length';
    log({ ...key, usd, provider: data.provider, cutoff, accepted: !cutoff && grade.accepted,
      problems: cutoff ? ['cutoff'] : grade.problems, responseHash: hash(String(text)) });
  }
}

if (import.meta.main) {
  const [path, flag, out] = process.argv.slice(2);
  const plan = JSON.parse(readFileSync(path, 'utf8'));
  if (flag === '--score') {
    const rows = readFileSync(out, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    console.log(JSON.stringify(scorecard(plan, rows), null, 2));
    process.exit(0);
  }
  const jobs = schedule(plan);
  const estimate = jobs.reduce((sum, j) => sum + j.reserve, 0);
  console.log({ requests: jobs.length, reservedUsd: estimate, budgetUsd: plan.budgetUsd });
  if (!flag) process.exit(0);
  if (flag !== '--live' || !out || !process.env.OPENROUTER_API_KEY ||
      !(estimate <= plan.budgetUsd && plan.budgetUsd <= 0.12)) throw new Error('Check --live output, key and budget');
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const dir = relative(realpathSync(root), realpathSync(dirname(out)));
  if (!isAbsolute(dir) && dir !== '..' && !dir.startsWith('..' + sep)) throw new Error('Keep receipts outside checkout');
  const fd = openSync(out, 'wx', 0o600);
  const log = row => writeSync(fd, JSON.stringify(row) + '\n');
  try {
    log({ planHash: digest(plan), started: new Date().toISOString() });
    await run(jobs, plan.budgetUsd, log, request);
  } finally {
    closeSync(fd);
  }
}
