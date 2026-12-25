import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { DEFAULT_PARITY_TOOLS, collectResults, exportBlindBundle, importBlindGrades } from '../ab.mjs';
import { parseJsonl } from '../../src/run-metrics.mjs';
import { readRunV2Records } from '../visualize-ab.mjs';
import { arms, buildPrompt, checkIds, fixtures, guidance } from './fixtures.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const total = (rows, key) => rows.every(r => Number.isFinite(r[key]) && r[key] >= 0)
  ? Number(rows.reduce((sum, r) => sum + r[key], 0).toFixed(6)) : null;

function validateRun(design, r) {
  const staticArm = r.arm === 'dev-static';
  const validGuidance = staticArm
    ? r.upfrontGuidanceStaged === true && r.upfrontGuidanceSha256 === sha(guidance)
    : !r.upfrontGuidanceStaged;
  if (!arms.includes(r.arm) || !fixtures.some(t => t.name === r.task) ||
      r.repeat !== 1 || r.tools !== DEFAULT_PARITY_TOOLS || r.engine !== 'v2' || r.role !== 'build' ||
      r.stacks?.length || r.silentRules?.length || r.disabledRules?.length ||
      r.model !== design.model || r.budgetMs !== design.timeoutMs ||
      r.seed !== design.seed || r.thinking !== design.thinking || !validGuidance ||
      !isDeepStrictEqual(r.expectedCheckIds, checkIds) || r.noReview !== (r.arm !== 'p2-default-pack')) {
    throw new Error('Unexpected assignment or treatment: ' + r.task + '/' + r.arm);
  }
}

export function summarize(design, results) {
  const rows = new Map();
  for (const r of results) {
    validateRun(design, r);
    const id = r.task + '/' + r.arm;
    if (rows.has(id) || r.blindGraded !== true) throw new Error('Duplicate or ungraded assignment: ' + id);
    const ok = key => r.checks.find(check => check.id === key)?.ok ?? null;
    rows.set(id, {
      task: r.task, arm: r.arm, accepted: r.pass === true && r.contaminationAudit?.clean === true,
      local: ok('local'), independent: ok('acceptance'), exit: r.exitReason, clean: r.contaminationAudit?.clean,
      modelsObserved: r.modelsObserved, turns: r.turns, wallMs: r.wallMs, costUsd: r.costIncomplete ? null : r.costUsd,
      delivered: r.delivered, staticBytesStaged: r.upfrontGuidanceBytes ?? 0, review: r.selfReview,
    });
  }
  const assignments = arms.flatMap(arm => fixtures.map(({ name: task }) =>
    rows.get(task + '/' + arm) ?? { task, arm, accepted: false, exit: 'missing' }));
  const forArm = arm => assignments.filter(r => r.arm === arm);
  const count = (items, predicate) => items.filter(predicate).length;
  const totals = arms.map(arm => {
    const runs = forArm(arm);
    const accepted = count(runs, r => r.accepted);
    const costUsd = total(runs, 'costUsd');
    return { arm, assigned: runs.length, accepted, missing: count(runs, r => r.exit === 'missing'),
      localPassed: count(runs, r => r.local), missedByLocal: count(runs, r => r.local && r.independent === false),
      reviewed: count(runs, r => r.review?.outcome === 'reviewed'), wallMs: total(runs, 'wallMs'),
      costUsd, costPerPassUsd: accepted && costUsd !== null ? costUsd / accepted : null };
  });
  const pairs = arms.flatMap((arm, i) => arms.slice(0, i).map(baseline => {
    const base = forArm(baseline);
    const current = forArm(arm);
    return { baseline, arm, paired: current.length,
      gains: count(current, (r, j) => r.accepted && !base[j].accepted),
      regressions: count(current, (r, j) => !r.accepted && base[j].accepted) };
  }));
  return { tier: design.tier, harness: design.harness, model: design.model, totals, pairs, assignments };
}

export function report(root) {
  const design = read(join(root, 'design.json'));
  for (const file of ['fixtures.mjs', 'grade.mjs', 'offline.mjs', 'run.mjs', '../ab.mjs']) {
    if (sha(readFileSync(join(import.meta.dirname, file))) !== design.sha256[file]) throw new Error('Changed pilot input: ' + file);
  }
  const tasks = read(join(root, 'inputs/tasks.json')).tasks;
  if (!isDeepStrictEqual(design.arms, arms) || !isDeepStrictEqual(design.tasks, tasks) ||
      !isDeepStrictEqual(tasks.map(t => t.prompt), fixtures.map(buildPrompt)) ||
      design.guidance !== guidance || design.repeats !== 1) throw new Error('Changed pilot design');
  const runs = join(root, 'runs');
  // Keep a missing assignment in the denominator, but reject a substituted model.
  const results = collectResults(runs);
  const observed = new Map();
  for (const r of results) {
    validateRun(design, r);
    const dir = join(runs, r.task, r.arm + '-' + r.repeat);
    const models = new Set();
    const events = join(dir, 'events.jsonl');
    for (const event of parseJsonl(existsSync(events) ? readFileSync(events, 'utf8') : '')) {
      const m = event.message;
      if (event.type === 'message_end' && m?.role === 'assistant' && m.provider && m.model) {
        models.add(m.provider + '/' + m.model);
      }
    }
    if ([...models].some(model => model !== design.model)) throw new Error('Unexpected model on ' + r.task);
    observed.set(dir, [...models]);
  }
  const out = join(root, 'evaluation');
  mkdirSync(out);
  if (!results.length) {
    const empty = summarize(design, []);
    writeFileSync(join(out, 'report.json'), JSON.stringify(empty, null, 2) + '\n');
    return empty;
  }
  const blind = join(out, 'blind');
  const mapPath = join(out, 'map.json');
  const { manifest } = exportBlindBundle(runs, blind, {mapPath});
  const inputs = manifest.submissions.map(({submission_id, task, artifact_sha256, artifact_path}) => ({
    submission_id, task, artifact_sha256, patch: readFileSync(join(blind, artifact_path), 'utf8'),
  }));
  const inputPath = join(blind, 'inputs.json');
  writeFileSync(inputPath, JSON.stringify(inputs));
  const gradesPath = join(out, 'grades.json');
  const grades = execFileSync(process.execPath, [join(import.meta.dirname,'offline.mjs'), out, inputPath]);
  writeFileSync(gradesPath, grades, {flag:'wx'});
  importBlindGrades(runs, {gradesPath, mapPath});
  const graded = collectResults(runs);
  for (const r of graded) {
    const dir = join(runs, r.task, r.arm + '-' + r.repeat);
    r.modelsObserved = observed.get(dir);
    r.delivered = readRunV2Records(dir)
      .filter(rec => rec.mode === 'active' && rec.delivery?.status === 'delivered')
      .map(({role, opportunity, delivery}) => ({
        role, rule: opportunity.rule_id, action: opportunity.action_type,
        turn: opportunity.turn, bytes: delivery.injected_bytes,
      }));
  }
  const summary = summarize(design, graded);
  writeFileSync(join(out, 'report.json'), JSON.stringify(summary, null, 2) + '\n');
  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw new Error('Pass a completed pilot directory');
  const summary = report(resolve(process.argv[2]));
  console.table(summary.totals);
  console.table(summary.pairs);
}
