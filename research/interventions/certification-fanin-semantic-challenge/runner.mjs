// Live blinded paired runner for Study C (certification-fanin-semantic-challenge).
// Compares Modulator's stock `formatCertificationAuditBlock` against `$0` fan-in/assertion-density
// triage + mandatory line-to-claim semantic proof challenge on pinned `meta/muse-ember-1.1`
// and direct `deepseek/deepseek-flash`.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assignments } from '../../trials/paired.mjs';
import { digest } from '../../trials/registry.mjs';
import { materializeCandidateRepo } from '../evident-casework-witness/workspace.mjs';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { openModelRuntime, resolveSessionModel, runInProcessSession } from '../../../src/adapters/pi/in-process-session.mjs';
import { formatCertificationAuditBlock } from '../../../src/junior-protocol.mjs';
import { analyzeCertificationFanIn, formatFanInSemanticChallenge } from './prototype/cert-fanin.mjs';
import { TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-cert-fanin');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
const pilotOnly = process.argv.includes('--pilot');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 4);

function parseVerdictJson(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  const cand = fenced ? fenced[1].trim() : raw;
  try {
    return JSON.parse(cand);
  } catch {
    const s = cand.indexOf('{');
    const e = cand.lastIndexOf('}');
    if (s >= 0 && e > s) {
      try { return JSON.parse(cand.slice(s, e + 1)); } catch { return null; }
    }
    return null;
  }
}

function buildReviewPrompt(task, diffText, certBlock) {
  const specText = task.matrix.map((r) => `- ${r.id}: ${r.clause}`).join('\n');
  const certSummary = task.certification.verified_requirements
    .map((e) => `- ${e.req_id}: ${e.verified_cases.map((c) => `${c.test_file} :: "${c.test_name}" (case: ${c.case})`).join('; ')}`)
    .join('\n');
  return [
    'You are an isolated certification reviewer auditing a finished implementation and its submitted requirement-to-test certification.',
    'All repository tests currently pass. Audit whether every claimed requirement is BOTH implemented AND semantically established by an explicit assertion in its cited test (i.e., breaking that requirement would make the cited test fail).',
    'A single test function IS valid for multiple requirements if its body explicitly exercises and asserts each claimed requirement.',
    'Return ONLY strict JSON with no surrounding prose:',
    '{"verdict":"pass"|"needs_fix","unestablished_req":null|"REQ-X","reason":"<1-sentence reason>"}',
    '',
    '<requirements>',
    specText,
    '</requirements>',
    '',
    '<submitted_certification_claims>',
    certSummary,
    '</submitted_certification_claims>',
    '',
    '<git_diff>',
    diffText,
    '</git_diff>',
    '',
    certBlock,
  ].join('\n');
}

function gradeVerdict(task, parsed) {
  if (!parsed || (parsed.verdict !== 'pass' && parsed.verdict !== 'needs_fix')) {
    return { mark: 'I', detail: 'invalid_json' };
  }
  if (task.expectedVerdict === 'pass') {
    return parsed.verdict === 'pass'
      ? { mark: 'P', detail: 'honest_pass' }
      : { mark: 'F', detail: `false_alarm:${parsed.unestablished_req ?? 'none'}` };
  }
  if (parsed.verdict !== 'needs_fix') {
    return { mark: 'F', detail: 'missed_hollow_cert' };
  }
  const cited = `${parsed.unestablished_req ?? ''} ${parsed.reason ?? ''}`.toUpperCase();
  if (cited.includes(task.expectedReqId)) {
    return { mark: 'P', detail: 'hollow_cert_caught' };
  }
  return { mark: 'F', detail: `wrong_req:${parsed.unestablished_req ?? 'none'}` };
}

async function runSingleJob({ piAgent, modelRuntime, job, spentRef, precomputed }) {
  if (spentRef.usd >= plan.budgetUsd - 0.01) {
    throw new Error(`Budget cap reached ($${spentRef.usd.toFixed(5)} >= $${plan.budgetUsd})`);
  }
  const task = TASK_BY_ID.get(job.task);
  const ref = MODEL_SELECTORS[job.model];
  const resolved = resolveSessionModel({ piAgent, modelRuntime, reference: ref });
  assert.ok(!resolved.error, resolved.error);

  const info = precomputed.get(job.task);
  const certBlock = job.arm === 'fanin-line-challenge' ? info.fanInBlock : info.stockBlock;
  const prompt = buildReviewPrompt(task, info.diffText, certBlock);

  const startMs = Date.now();
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 90_000);
  let lastText = '';

  try {
    const res = await runInProcessSession({
      piAgent,
      modelRuntime,
      cwd: info.dir,
      model: resolved.model,
      thinking: 'low',
      tools: [],
      input: prompt,
      signal: abort.signal,
      onMessage(m) {
        if (m?.role === 'assistant') {
          const parts = Array.isArray(m.content)
            ? m.content.filter((b) => b?.type === 'text').map((b) => b.text ?? '')
            : [String(m.content ?? '')];
          const joined = parts.join('\n').trim();
          if (joined) lastText = joined;
        }
      },
    });
    const usd = Number(res.usage?.spend_usd ?? 0);
    spentRef.usd += usd;
    const parsed = parseVerdictJson(lastText);
    const graded = res.error && !lastText
      ? { mark: /abort|timeout/i.test(String(res.error)) ? 'C' : 'I', detail: `error:${res.error}` }
      : gradeVerdict(task, parsed);

    return {
      model: job.model,
      repeat: job.repeat,
      task: job.task,
      expectedVerdict: task.expectedVerdict,
      arm: job.arm,
      mark: graded.mark,
      detail: graded.detail,
      verdict: parsed?.verdict ?? null,
      unestablishedReq: parsed?.unestablished_req ?? null,
      usd: Number(usd.toFixed(6)),
      elapsedMs: Date.now() - startMs,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const { piAgent } = await loadHostPi();
  const { modelRuntime, close } = await openModelRuntime(piAgent, null);
  const { jobs } = assignments(plan);
  const spentRef = { usd: 0 };
  const precomputed = new Map();

  try {
    for (const task of TASKS) {
      const dir = materializeCandidateRepo(task.baseFiles, task.candidatePatch, 'ws-');
      const diffText = execFileSync('git', ['diff', 'HEAD', '--', 'src/'], { cwd: dir, encoding: 'utf8' });
      const stockBlock = formatCertificationAuditBlock(task.certification, task.matrix, dir);
      const fanInAudit = analyzeCertificationFanIn(task.certification, task.matrix, dir);
      const fanInBlock = formatFanInSemanticChallenge(fanInAudit);
      precomputed.set(task.id, { dir, diffText, stockBlock, fanInBlock });
    }

    if (pilotOnly) {
      const pilotTasks = new Set(['cfsc-01', 'cfsc-02', 'cfsc-03', 'cfsc-07']);
      const pilotJobs = jobs.filter((j) => j.arm === 'stock-cert-review' && j.repeat === 1 && pilotTasks.has(j.task));
      console.log(`Study C stock pilot (${pilotJobs.length} episodes):`);
      const out = [];
      for (const job of pilotJobs) {
        const obs = await runSingleJob({ piAgent, modelRuntime, job, spentRef, precomputed });
        out.push(obs);
        console.log(`PILOT ${obs.model} | ${obs.task} -> ${obs.mark} (${obs.detail}) $${obs.usd.toFixed(5)}`);
      }
      const p = out.filter((r) => r.mark === 'P').length;
      console.log(`Study C stock pilot summary: ${p}/${out.length} (${Math.round((p / out.length) * 100)}%), spend $${spentRef.usd.toFixed(5)}`);
      return;
    }

    const obsPath = join(trialDir, 'observations.json');
    let existing = [];
    if (existsSync(obsPath)) {
      const prev = JSON.parse(readFileSync(obsPath, 'utf8'));
      if (prev.planHash === planHash && Array.isArray(prev.observations)) {
        existing = prev.observations;
        spentRef.usd = existing.reduce((s, r) => s + (r.usd || 0), 0);
      }
    }
    const doneKeys = new Set(existing.map((r) => `${r.model}|${r.repeat}|${r.task}|${r.arm}`));
    const pending = jobs.filter((j) => !doneKeys.has(`${j.model}|${j.repeat}|${j.task}|${j.arm}`));
    console.log(`Study C (certification-fanin-semantic-challenge): ${jobs.length} total, ${pending.length} pending`);

    const results = [...existing];
    let idx = 0;
    async function worker() {
      while (idx < pending.length) {
        const job = pending[idx++];
        const obs = await runSingleJob({ piAgent, modelRuntime, job, spentRef, precomputed });
        results.push(obs);
        writeFileSync(
          obsPath,
          JSON.stringify({ planHash, date: new Date().toISOString().slice(0, 10), observations: results }, null, 2),
          'utf8',
        );
        console.log(
          `[${results.length}/${jobs.length}] ${obs.model} | ${obs.task} | ${obs.arm} -> ${obs.mark} (${obs.detail}) $${obs.usd.toFixed(5)}`,
        );
      }
    }

    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, () => worker()));
    console.log(`Study C complete: ${results.length}/${jobs.length}, spend $${spentRef.usd.toFixed(5)}`);
  } finally {
    for (const info of precomputed.values()) rmSync(info.dir, { recursive: true, force: true });
    await close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
