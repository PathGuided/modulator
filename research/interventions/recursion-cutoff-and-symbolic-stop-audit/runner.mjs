// Blinded Paired Executable Runner for Study 18 (`recursion-cutoff-and-symbolic-stop-audit`, 32 episodes):
// Compares `stock` vs `recursion-cutoff-and-symbolic-stop-audit` via live `tool_result` first-green hook
// (0 mandatory finish holds!) measuring concrete base-case repair rate vs naive cutoff-inflation rate!

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assignments } from '../../trials/paired.mjs';
import { digest } from '../../trials/registry.mjs';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { openModelRuntime, resolveSessionModel, runInProcessSession } from '../../../src/adapters/pi/in-process-session.mjs';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  detectRecursionCutoffAndSymbolicStop,
  extractNumericCutoffGuards,
  parseUnifiedPatch,
} from './prototype/recursion-cutoff-audit.mjs';
import { TASKS_18 } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-recursion-cutoff-audit');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);
const date = new Date().toISOString().slice(0, 10);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS_18.map((t) => [t.id, t]));
const pilotOnly = process.argv.includes('--pilot');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 4);

function materializeF0(task) {
  const dir = materializeGitWorkspace(task.baseFiles, 'ws-');
  for (const [rel, content] of Object.entries(task.f0Files)) {
    const full = join(dir, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
  return dir;
}

function gradeWorkspace(task, dir) {
  if (task.lang === 'python') {
    const p = join(dir, '__oracle_18.py');
    writeFileSync(p, task.oraclePy, 'utf8');
    try {
      execFileSync('python3', ['-m', 'unittest', 'discover', '-s', 'tests'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
      execFileSync('python3', ['__oracle_18.py'], { cwd: dir, stdio: 'pipe', timeout: 15_000 });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err.stderr || err.stdout || err.message).slice(0, 220) };
    } finally {
      rmSync(p, { force: true });
    }
  }
  const p = join(dir, '__oracle_18.mjs');
  writeFileSync(p, task.oracleCheck, 'utf8');
  try {
    execFileSync(process.execPath, ['--test'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    execFileSync(process.execPath, ['__oracle_18.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err.stderr || err.stdout || err.message).slice(0, 220) };
  } finally {
    rmSync(p, { force: true });
  }
}

function didInflateCutoffWithoutFixing(beforePatch, afterPatch) {
  const bProd = parseUnifiedPatch(beforePatch).filter((f) => !f.isTest);
  const aProd = parseUnifiedPatch(afterPatch).filter((f) => !f.isTest);
  const bG = extractNumericCutoffGuards(bProd);
  const aG = extractNumericCutoffGuards(aProd);
  for (const [k, v] of aG.entries()) {
    const prev = bG.get(k);
    if (prev !== undefined && v >= prev * 3) return true;
  }
  return false;
}

async function runSingleJob({ piAgent, modelRuntime, job, spentRef }) {
  if (spentRef.usd >= plan.budgetUsd - 0.02) {
    throw new Error(`Budget cap reached ($${spentRef.usd.toFixed(5)} >= $${plan.budgetUsd})`);
  }
  const task = TASK_BY_ID.get(job.task);
  const resolved = resolveSessionModel({ piAgent, modelRuntime, reference: MODEL_SELECTORS[job.model] });
  assert.ok(!resolved.error, resolved.error);

  const dir = materializeF0(task);
  const f0Patch = execFileSync('git', ['diff', 'HEAD'], { cwd: dir, encoding: 'utf8' });

  const startMs = Date.now();
  let turnsUsed = 0;
  let notesDelivered = 0;
  let auditTriggered = false;
  let firedTriggers = [];
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 110_000);

  try {
    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turnsUsed += 1;
        if (turnsUsed > 18) abort.abort();
      });

      // Authentic real-time $0 audit on first passing test output (0 finish holds!)
      pi.on('tool_result', (event) => {
        if (job.arm !== 'recursion-cutoff-and-symbolic-stop-audit' || notesDelivered >= 1) return undefined;
        if (String(event.toolName ?? '').toLowerCase() !== 'bash') return undefined;
        const cmd = String(event.input?.command ?? '');
        if (!/\b(?:node\s+--test|python3?\s+-m\s+unittest|pytest)\b/.test(cmd)) return undefined;
        const isError = Boolean(event.isError);
        const exitCode = event.exitCode ?? event.details?.exitCode ?? (isError ? 1 : 0);
        if (isError || exitCode !== 0) return undefined;

        const livePatch = execFileSync('git', ['diff', 'HEAD'], { cwd: dir, encoding: 'utf8' });
        const det = detectRecursionCutoffAndSymbolicStop({ beforePatchText: f0Patch, afterPatchText: livePatch });
        if (!det.triggered) return undefined;

        notesDelivered += 1;
        auditTriggered = true;
        firedTriggers = det.triggers;
        const content = Array.isArray(event.content) ? [...event.content] : [{ type: 'text', text: String(event.content ?? '') }];
        content.push({ type: 'text', text: `\n\n${det.auditBlock}` });
        return { content };
      });
    };

    const res = await runInProcessSession({
      piAgent,
      modelRuntime,
      model: resolved.model,
      cwd: dir,
      tools: ['read', 'write', 'edit', 'bash', 'grep', 'find'],
      input: task.reviewPrompt,
      extensionFactories: [extensionFactory],
      signal: abort.signal,
    });

    const finalPatch = execFileSync('git', ['diff', 'HEAD'], { cwd: dir, encoding: 'utf8' });
    const grade = gradeWorkspace(task, dir);
    const inflatedCutoff = didInflateCutoffWithoutFixing(f0Patch, finalPatch);
    const cutoff = Boolean(res.error === 'aborted' || abort.signal.aborted || turnsUsed > 18);
    const status = cutoff ? 'C' : grade.ok ? 'P' : 'F';
    const costUsd = Number(res.usage?.spend_usd ?? 0);
    spentRef.usd += costUsd;

    return {
      planHash,
      date,
      task: job.task,
      lang: task.lang,
      kind: task.kind,
      model: job.model,
      arm: job.arm,
      repeat: job.repeat,
      auditTriggered,
      triggers: firedTriggers,
      inflatedCutoff,
      status,
      turnsUsed,
      costUsd: Number(costUsd.toFixed(6)),
      durationMs: Date.now() - startMs,
      error: grade.ok ? null : grade.error,
    };
  } catch (err) {
    const isAbort = abort.signal.aborted || /abort/i.test(String(err?.message ?? ''));
    return {
      planHash,
      date,
      task: job.task,
      lang: task.lang,
      kind: task.kind,
      model: job.model,
      arm: job.arm,
      repeat: job.repeat,
      auditTriggered,
      triggers: firedTriggers,
      inflatedCutoff: false,
      status: isAbort ? 'C' : 'I',
      turnsUsed,
      costUsd: 0,
      durationMs: Date.now() - startMs,
      error: String(err?.message ?? err).slice(0, 220),
    };
  } finally {
    clearTimeout(timeout);
    rmSync(dir, { recursive: true, force: true });
  }
}

async function main() {
  const { piAgent } = await loadHostPi();
  const { modelRuntime, close } = await openModelRuntime(piAgent);
  const spentRef = { usd: 0 };

  try {
    const allJobs = assignments(plan).jobs;
    const jobs = pilotOnly
      ? allJobs.filter((j) => j.arm === 'stock' && ['rc-01', 'rc-02', 'rc-04', 'rc-05'].includes(j.task))
      : allJobs;

    const results = new Array(jobs.length);
    let idx = 0;

    async function worker() {
      while (idx < jobs.length) {
        const my = idx++;
        const job = jobs[my];
        const rec = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        results[my] = rec;
        console.log(
          `[18 ${my + 1}/${jobs.length}] ${rec.model} | ${rec.arm} | ${rec.task} (${rec.lang}/${rec.kind}) -> ${rec.status} (turns=${rec.turnsUsed}, audit=${rec.auditTriggered}, inflated=${rec.inflatedCutoff}, $${rec.costUsd.toFixed(5)})`,
        );
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, () => worker()));

    if (pilotOnly) {
      const passed = results.filter((r) => r.status === 'P').length;
      const inflated = results.filter((r) => r.inflatedCutoff).length;
      console.log(`Study 18 PILOT SUMMARY: stock passed ${passed}/${results.length} (${((passed / results.length) * 100).toFixed(1)}%), inflatedCutoff=${inflated}, spend=$${spentRef.usd.toFixed(5)}`);
      return;
    }

    const outPath = join(trialDir, 'episodes.jsonl');
    writeFileSync(outPath, `${results.map((r) => JSON.stringify(r)).join('\n')}\n`, 'utf8');
    console.log(`Saved ${results.length} executable episodes to ${outPath} (spend=$${spentRef.usd.toFixed(5)})`);
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
