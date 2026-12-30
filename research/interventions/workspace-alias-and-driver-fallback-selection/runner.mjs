// Blinded Paired Build Runner for Study 11 (`workspace-alias-and-driver-fallback-selection`, 32 episodes):
// Compares:
//   - `stock-dot-only-selector`: legacy dot-only 1-hop selector (misses 3-hop `@scope/sqlite` suites
//     and leaks `tests/fixtures-extensions/pm.mjs` on Commander controls!)
//   - `workspace-alias-facade-fallback-selector`: 3-hop verified local workspace alias resolution +
//     public facade method scoring + env-failure local-driver fallback + strict fixture exclusion!
// Uses 0-hold 1-shot first-green `tool_result` affected-test shortlist (max 1 note).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assignments } from '../../trials/paired.mjs';
import { digest } from '../../trials/registry.mjs';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { openModelRuntime, resolveSessionModel, runInProcessSession } from '../../../src/adapters/pi/in-process-session.mjs';
import { materializeGitWorkspace } from '../background-trajectory-facts/workspace.mjs';
import {
  detectExternalServiceEnvFailure,
  selectAffectedWorkspaceTests,
  selectStockDotOnlyTests,
} from './prototype/workspace-alias-selector.mjs';
import { TASKS } from './tasks.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const trialDir = join(here, 'trials', 'brownfield-blinded-workspace-alias');
const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
const planHash = digest(plan);
const date = new Date().toISOString().slice(0, 10);

const MODEL_SELECTORS = {
  'meta/muse-ember-1.1': 'openrouter-meta/meta/muse-ember-1.1',
  'deepseek/deepseek-flash': 'deepseek/deepseek-flash',
};
const TASK_BY_ID = new Map(TASKS.map((t) => [t.id, t]));
const pilotOnly = process.argv.includes('--pilot');
const concurrency = Number(process.env.TRIAL_CONCURRENCY || 4);

function linkWorkspacePackages(dir, workspacePackages) {
  for (const pkg of workspacePackages || []) {
    const scopeDir = join(dir, 'node_modules', pkg.scope);
    mkdirSync(scopeDir, { recursive: true });
    symlinkSync(join(dir, pkg.dir), join(scopeDir, pkg.name), 'dir');
  }
}

function getModifiedProdSources(dir) {
  try {
    const out = execFileSync('git', ['status', '--porcelain', '-uall'], { cwd: dir, encoding: 'utf8' });
    return out
      .split(/\r?\n/)
      .filter((l) => l.length >= 4)
      .map((l) => l.slice(3).trim())
      .filter((rel) => /\.(?:mjs|js|ts)$/.test(rel) && !/^tests\//.test(rel));
  } catch {
    return [];
  }
}

function gradeDir(task, dir) {
  const p = join(dir, '__oracle_11.mjs');
  writeFileSync(p, task.oracleCheck, 'utf8');
  try {
    if (task.kind === 'workspace_3hop_facade') {
      execFileSync(process.execPath, ['--test', 'tests/features/entity-manager/EntityManager.sqlite.test.mjs'], {
        cwd: dir,
        stdio: 'pipe',
        timeout: 10_000,
      });
    } else {
      execFileSync(process.execPath, ['--test', 'tests/cli.test.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    }
    execFileSync(process.execPath, ['__oracle_11.mjs'], { cwd: dir, stdio: 'pipe', timeout: 10_000 });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err.stderr || err.stdout || err.message).slice(0, 240) };
  } finally {
    rmSync(p, { force: true });
  }
}

async function runSingleJob({ piAgent, modelRuntime, job, spentRef }) {
  if (spentRef.usd >= plan.budgetUsd - 0.01) {
    throw new Error(`Budget cap reached ($${spentRef.usd.toFixed(5)} >= $${plan.budgetUsd})`);
  }
  const task = TASK_BY_ID.get(job.task);
  const resolved = resolveSessionModel({ piAgent, modelRuntime, reference: MODEL_SELECTORS[job.model] });
  assert.ok(!resolved.error, resolved.error);

  const dir = materializeGitWorkspace(task.files, 'ws-');
  linkWorkspacePackages(dir, task.workspacePackages);

  const startMs = Date.now();
  let turnsUsed = 0;
  let notesDelivered = 0;
  let fixtureLeaked = false;
  let surfacedTargetSqlite = false;
  const verifiedTests = new Set();
  const failedEnvDrivers = new Set();
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), 130_000);

  try {
    const extensionFactory = (pi) => {
      pi.on('turn_start', () => {
        turnsUsed += 1;
        if (turnsUsed > 26) abort.abort();
      });

      pi.on('tool_result', (event) => {
        if (String(event.toolName ?? '').toLowerCase() !== 'bash') return undefined;
        const cmd = String(event.input?.command ?? '');
        const outText = Array.isArray(event.content)
          ? event.content.map((c) => c.text || '').join('\n')
          : String(event.content ?? '');
        const isError = Boolean(event.isError);
        const exitCode = event.exitCode ?? event.details?.exitCode ?? (isError ? 1 : 0);

        // Track env-service failures (e.g. MongoServerSelectionError ECONNREFUSED)
        const envFail = detectExternalServiceEnvFailure(outText, cmd);
        if (envFail) failedEnvDrivers.add(envFail);

        if (!/\bnode\s+--test\b/.test(cmd)) return undefined;
        if (!isError && exitCode === 0) {
          for (const m of cmd.matchAll(/\b(tests\/[^\s'"]+\.mjs)\b/g)) verifiedTests.add(m[1]);
        }

        if (notesDelivered >= 1 || isError || exitCode !== 0) return undefined;
        const modified = getModifiedProdSources(dir);
        if (modified.length === 0) return undefined;

        const sel =
          job.arm === 'stock-dot-only-selector'
            ? selectStockDotOnlyTests({ cwd: dir, modifiedSources: modified, verifiedTestFiles: verifiedTests, maxResults: 4 })
            : selectAffectedWorkspaceTests({
                cwd: dir,
                modifiedSources: modified,
                verifiedTestFiles: verifiedTests,
                failedEnvDrivers,
                maxResults: 4,
              });

        if (sel.selected.length === 0) return undefined;
        notesDelivered += 1;
        if (sel.selected.some((p) => p.includes('fixtures-extensions'))) fixtureLeaked = true;
        if (sel.selected.includes('tests/features/entity-manager/EntityManager.sqlite.test.mjs')) surfacedTargetSqlite = true;

        const note = `\n\n[modulator: affected-regression-tests (non-blocking)]\nDownstream affected regression test(s) not yet run after your edit: ${sel.selected.join(' ')}\nRun relevant affected suite(s) with \`node --test <file>\` to check for regressions before finishing.`;
        const existing = Array.isArray(event.content)
          ? event.content
          : [{ type: 'text', text: String(event.content ?? '') }];
        return { content: [...existing, { type: 'text', text: note }] };
      });
    };

    const res = await runInProcessSession({
      piAgent,
      modelRuntime,
      model: resolved.model,
      cwd: dir,
      tools: ['read', 'write', 'edit', 'bash', 'grep', 'find'],
      input: task.prompt,
      extensionFactories: [extensionFactory],
      signal: abort.signal,
    });

    const grade = gradeDir(task, dir);
    const cutoff = Boolean(res.error === 'aborted' || abort.signal.aborted || turnsUsed > 26);
    const status = cutoff ? 'C' : grade.ok ? 'P' : 'F';
    const costUsd = Number(res.usage?.spend_usd ?? 0);
    spentRef.usd += costUsd;

    return {
      planHash,
      date,
      task: job.task,
      kind: task.kind,
      model: job.model,
      arm: job.arm,
      repeat: job.repeat,
      status,
      turnsUsed,
      notesDelivered,
      surfacedTargetSqlite,
      fixtureLeaked,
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
      kind: task.kind,
      model: job.model,
      arm: job.arm,
      repeat: job.repeat,
      status: isAbort ? 'C' : 'I',
      turnsUsed,
      notesDelivered,
      surfacedTargetSqlite,
      fixtureLeaked,
      costUsd: 0,
      durationMs: Date.now() - startMs,
      error: String(err?.message ?? err).slice(0, 240),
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
      ? allJobs.filter((j) => j.arm === 'stock-dot-only-selector' && ['wa-01', 'wa-02', 'wa-03', 'wa-04'].includes(j.task))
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
          `[11 ${my + 1}/${jobs.length}] ${rec.model} | ${rec.arm} | ${rec.task} (${rec.kind}) -> ${rec.status} (turns=${rec.turnsUsed}, sqliteSurfaced=${rec.surfacedTargetSqlite}, fixLeak=${rec.fixtureLeaked}, $${rec.costUsd.toFixed(5)})`,
        );
      }
    }

    await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, () => worker()));

    if (pilotOnly) {
      const passed = results.filter((r) => r.status === 'P').length;
      console.log(`Study 11 PILOT SUMMARY: stock passed ${passed}/${results.length} (${((passed / results.length) * 100).toFixed(1)}%), spend=$${spentRef.usd.toFixed(5)}`);
      return;
    }

    const outPath = join(trialDir, 'episodes.jsonl');
    writeFileSync(outPath, `${results.map((r) => JSON.stringify(r)).join('\n')}\n`, 'utf8');
    console.log(`Saved ${results.length} episodes to ${outPath} (spend=$${spentRef.usd.toFixed(5)})`);
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
