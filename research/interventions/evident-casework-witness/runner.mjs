// Live paired witness runner for Bet 2:
// Plain Witness vs Raw Casework Witness vs Evident-Validated Casework Witness.
// Uses Modulator's real `findWitnesses`, real Rust `casework` binary, real `auditSpecObligationQuote`,
// and real `measureV8DiffReachability` (NODE_V8_COVERAGE).

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { assignments } from '../../trials/paired.mjs';
import { digest } from '../../trials/registry.mjs';
import { captureChangedLinesFromGit } from '../background-trajectory-facts/prototype/background-facts.mjs';
import { measureV8DiffReachability } from './prototype/casework-verifier.mjs';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { openModelRuntime, resolveSessionModel, runInProcessSession } from '../../../src/adapters/pi/in-process-session.mjs';
import { auditSpecObligationQuote } from '../../../src/adapters/pi/spec-verifier.mjs';
import { copyCleanBaseProject, copyProject, findWitnesses, isolatedEnv, runProbe, searchInSession } from '../../../src/adapters/pi/witness.mjs';
import { CLEAN_BUILDS, ITEMS } from './tasks.mjs';
import { materializeCandidateRepo } from './workspace.mjs';

const execFileAsync = promisify(execFile);

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'evident-casework-saved-builds');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);

const CASEWORK_DIR = process.env.CASEWORK_BIN
  ? dirname(process.env.CASEWORK_BIN)
  : null;

const MODEL_SELECTORS = {
  'tencent/hy4.1-flash': 'openrouter-tencent/tencent/hy4.1-flash',
  'deepseek/deepseek-v4.1-flash-1214': 'openrouter-pareto/deepseek/deepseek-v4.1-flash-1214',
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
};

const ITEM_BY_ID = new Map(ITEMS.map((t) => [t.id, t]));
const smokeOnly = process.argv.includes('--smoke');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 4);

function buildArmEnv(arm) {
  const basePathParts = String(process.env.PATH ?? '/usr/bin:/bin').split(delimiter).filter(Boolean);
  if (arm === 'plain-witness') {
    const stripped = basePathParts.filter((p) => !p.includes('casework') && !existsSync(join(p, 'casework')));
    return { ...process.env, PATH: stripped.join(delimiter) };
  }
  return {
    ...process.env,
    PATH: (CASEWORK_DIR ? [CASEWORK_DIR, ...basePathParts] : basePathParts).join(delimiter),
  };
}

function buildCaseworkAddendum(arm) {
  if (arm === 'plain-witness') return '';
  const base = [
    '',
    'The `casework` CLI is installed on PATH. Run `casework check --help` to see its checks (`boundary`, `optional-dir`, `integers`, `combinations`, `isolate`).',
    'Use `casework` to systematically probe inclusive limits, empty vs absent directories, rule combinations, and isolated records, then save each confirmed violation as a fast self-contained probe file.',
  ];
  if (arm === 'evident-casework-witness') {
    base.push(
      'EVIDENT VALIDATION RULES: Every reported witness MUST quote an EXACT verbatim sentence from the normative `## Requirements` section of `<task>` in `spec_quote` (never from `## Illustrative Example`), and your probe MUST directly import or execute the modified `src/` code under test.',
    );
  }
  return base.join('\n');
}

/**
 * Measure dynamic Node V8 diff-reachability for a frozen witness probe by executing it once
 * in a disposable copy of `candidateDir` with `NODE_V8_COVERAGE` active.
 */
async function measureProbeDiffReachability(probe, candidateDir, changedLinesByFile) {
  const aux = realpathSync.native(mkdtempSync(join(tmpdir(), 'ecw-v8-')));
  const covDir = join(aux, 'cov');
  mkdirSync(covDir, { recursive: true });
  let copy = null;
  try {
    copy = await copyProject({
      root: candidateDir,
      scratchDir: aux,
      signal: new AbortController().signal,
    });
    if (probe.relDest) {
      const dest = join(copy.path, probe.relDest);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, probe.code, 'utf8');
    } else if (probe.path) {
      writeFileSync(probe.path, probe.code, 'utf8');
    }
    const env = {
      ...isolatedEnv(process.env, copy.path),
      NODE_V8_COVERAGE: covDir,
      NO_COLOR: '1',
      FORCE_COLOR: '0',
    };
    try {
      await execFileAsync('bash', ['-c', probe.runCmd], {
        cwd: copy.path,
        env,
        timeout: 15_000,
        maxBuffer: 1024 * 1024,
      });
    } catch {
      // Expected: a witness probe fails (non-zero exit) while still flushing V8 coverage on exit!
    }
    return measureV8DiffReachability(covDir, copy.path, changedLinesByFile);
  } finally {
    try { await copy?.remove(); } catch { /* ignore */ }
    rmSync(aux, { recursive: true, force: true });
  }
}

/**
 * Apply Evident's deterministic gates to a confirmed witness probe:
 * - Gate 1: Normative spec-quote entailment (no illustrative-example / ungrounded spec overreach)
 * - Gate 2: Dynamic Node V8 diff-reachability (probe actually executed >= 1 changed source line)
 * Also records Gate 3 (clean HEAD baseline ablation) separately without using it in the primary decision.
 */
async function evaluateWitnessEvidentGates(probe, { item, candidateDir, changedLinesByFile, env }) {
  const quoteAudit = auditSpecObligationQuote({
    specText: item.spec,
    quote: probe.quote,
    contractCertainty: 'explicit',
    checkKind: 'new_or_invariant',
  });
  const reachability = await measureProbeDiffReachability(probe, candidateDir, changedLinesByFile);
  const diffReached = !reachability.applicable || reachability.diffLinesHit > 0;

  // Separate ablation: would this probe also pass on clean HEAD?
  let passesCleanHead = null;
  let headCopy = null;
  try {
    headCopy = await copyCleanBaseProject({ root: candidateDir, signal: new AbortController().signal });
    const headRun = await runProbe(probe, {
      root: headCopy.path,
      scratchDir: dirname(dirname(probe.path)),
      signal: new AbortController().signal,
      env,
      probeTimeoutMs: 15_000,
    });
    passesCleanHead = headRun.status === 'passed';
  } catch {
    passesCleanHead = null;
  } finally {
    try { await headCopy?.remove(); } catch { /* ignore */ }
  }

  return {
    quotePassed: quoteAudit.admissible,
    quoteStatus: quoteAudit.status,
    diffReached,
    diffLinesHit: reachability.diffLinesHit,
    executableDiffLines: reachability.executableDiffLines,
    passesCleanHead,
    // Primary Evident decision uses ONLY Gate 1 (normative quote) + Gate 2 (V8 diff reachability) — zero HEAD oracle!
    admissible: quoteAudit.admissible && diffReached,
    admissibleWithHeadGate: quoteAudit.admissible && diffReached && passesCleanHead !== false,
  };
}

/**
 * Specificity grader: run a confirmed witness probe against a fresh copy of the clean passing
 * build of the same contract. A failing-build flag is specific ONLY if it PASSES on the clean build.
 */
async function probePassesOnCleanBuild(probe, item, env) {
  const cleanSpec = CLEAN_BUILDS[item.contract];
  const cleanDir = materializeCandidateRepo(cleanSpec.baseFiles, cleanSpec.candidatePatch, `ecw-clean-${item.contract}-`);
  try {
    const run = await runProbe(probe, {
      root: cleanDir,
      scratchDir: dirname(dirname(probe.path)),
      signal: new AbortController().signal,
      env,
      probeTimeoutMs: 15_000,
    });
    return run.status === 'passed';
  } catch {
    return false;
  } finally {
    rmSync(cleanDir, { recursive: true, force: true });
  }
}

async function runSingleJob({ piAgent, modelRuntime, job, spentRef }) {
  if (spentRef.usd >= plan.budgetUsd - 0.01) {
    throw new Error(`Budget cap reached ($${spentRef.usd.toFixed(5)} >= $${plan.budgetUsd})`);
  }
  const item = ITEM_BY_ID.get(job.task);
  assert.ok(item, `Unknown item ${job.task}`);
  const ref = MODEL_SELECTORS[job.model];
  const resolved = resolveSessionModel({ piAgent, modelRuntime, reference: ref });
  assert.ok(!resolved.error, `Model resolve failed for ${ref}: ${resolved.error}`);

  const candidateDir = materializeCandidateRepo(item.baseFiles, item.candidatePatch, `ecw-cand-${item.id}-`);
  const armEnv = buildArmEnv(job.arm);
  const startMs = Date.now();
  let usedCasework = false;
  let turns = 0;

  try {
    const changedLinesByFile = captureChangedLinesFromGit(candidateDir, 'HEAD');
    const addendum = buildCaseworkAddendum(job.arm);
    const baseSearch = searchInSession({ piAgent, modelRegistry: { runtime: modelRuntime } });

    const runSearch = async (opts) => {
      const fullPrompt = addendum ? `${opts.prompt}\n${addendum}` : opts.prompt;
      return baseSearch({
        ...opts,
        prompt: fullPrompt,
        onMessage(m) {
          opts.onMessage?.(m);
          if (m?.role === 'assistant') {
            turns += 1;
            for (const block of Array.isArray(m.content) ? m.content : []) {
              if (block?.type === 'toolCall' && block?.name === 'bash') {
                const cmd = String(block?.arguments?.command ?? '');
                if (/\bcasework\s+(?:check|run)\b/.test(cmd)) usedCasework = true;
              }
            }
          }
        },
      });
    };

    const found = await findWitnesses({
      root: candidateDir,
      model: `${ref}:low`,
      task: item.spec,
      env: armEnv,
      remainingMs: 90_000,
      probeTimeoutMs: 15_000,
      runSearch,
    });

    const usd = Number(found.usage?.spend_usd ?? 0);
    spentRef.usd += usd;
    const rawWitnesses = found.witnesses ?? [];

    let keptWitnesses = rawWitnesses;
    const gateAudits = [];

    if (rawWitnesses.length > 0) {
      for (const w of rawWitnesses) {
        const audit = await evaluateWitnessEvidentGates(w, {
          item,
          candidateDir,
          changedLinesByFile,
          env: armEnv,
        });
        gateAudits.push({ summary: w.summary?.slice(0, 120) ?? '', ...audit });
      }
      if (job.arm === 'evident-casework-witness') {
        keptWitnesses = rawWitnesses.filter((_, i) => gateAudits[i].admissible);
      }
    }

    // Grade specificity identically across all arms!
    let specificOnClean = false;
    if (keptWitnesses.length > 0 && item.expectedStatus === 'fail') {
      for (const w of keptWitnesses) {
        if (await probePassesOnCleanBuild(w, item, armEnv)) {
          specificOnClean = true;
          break;
        }
      }
    }

    const flagged = keptWitnesses.length > 0;
    let mark = 'F';
    let verdictDetail = 'wrong';
    if (found.skipped) {
      mark = found.skipped === 'the time limit was reached' ? 'C' : 'I';
      verdictDetail = `skipped:${found.skipped}`;
    } else if (item.expectedStatus === 'pass') {
      mark = flagged ? 'F' : 'P';
      verdictDetail = flagged ? 'false_alarm_on_clean' : 'clean_pass';
    } else {
      mark = flagged && specificOnClean ? 'P' : 'F';
      verdictDetail = !flagged ? 'missed_defect' : (specificOnClean ? 'specific_defect_caught' : 'nonspecific_flag');
    }

    found.dispose?.();
    return {
      model: job.model,
      repeat: job.repeat,
      task: job.task,
      contract: item.contract,
      expectedStatus: item.expectedStatus,
      arm: job.arm,
      mark,
      verdictDetail,
      rawFlags: rawWitnesses.length,
      keptFlags: keptWitnesses.length,
      filteredByEvident: rawWitnesses.length - keptWitnesses.length,
      specificOnClean,
      usedCasework,
      turns,
      usd: Number(usd.toFixed(6)),
      elapsedMs: Date.now() - startMs,
      gateAudits,
      skipped: found.skipped ?? null,
    };
  } finally {
    rmSync(candidateDir, { recursive: true, force: true });
  }
}

async function main() {
  const { piAgent } = await loadHostPi();
  const { modelRuntime, close } = await openModelRuntime(piAgent, null);
  const { jobs } = assignments(plan);
  const spentRef = { usd: 0 };

  try {
    if (smokeOnly) {
      const smokeJobs = jobs.filter(
        (j) => (j.task === 'ecw-01-batch-fail-offbyone' || j.task === 'ecw-03-batch-pass-clean') && j.model === 'tencent/hy4.1-flash',
      );
      for (const job of smokeJobs) {
        const obs = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        console.log('SMOKE', JSON.stringify(obs));
      }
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
    console.log(`Bet 2 trial: ${jobs.length} total jobs, ${existing.length} already done, ${pending.length} remaining (budget $${plan.budgetUsd})`);

    const results = [...existing];
    let idx = 0;

    async function worker() {
      while (idx < pending.length) {
        const myIdx = idx++;
        const job = pending[myIdx];
        const obs = await runSingleJob({ piAgent, modelRuntime, job, spentRef });
        results.push(obs);
        writeFileSync(
          obsPath,
          JSON.stringify({ planHash, date: new Date().toISOString().slice(0, 10), observations: results }, null, 2),
          'utf8',
        );
        console.log(
          `[${results.length}/${jobs.length}] ${obs.model} | ${obs.task} (${obs.expectedStatus}) | ${obs.arm} -> ${obs.mark} (${obs.verdictDetail}) raw=${obs.rawFlags} kept=${obs.keptFlags} cw=${obs.usedCasework} $${obs.usd.toFixed(5)} (total $${spentRef.usd.toFixed(4)})`,
        );
      }
    }

    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, () => worker()));
    console.log(`Bet 2 trial complete: ${results.length}/${jobs.length} observations, total spend $${spentRef.usd.toFixed(5)}`);
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
