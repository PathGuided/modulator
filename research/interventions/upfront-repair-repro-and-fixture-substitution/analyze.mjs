// Analyzer for Study 10 (writes result.json for BOTH Sub-trial 10A and Sub-trial 10B)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPlan, digest, summarize } from '../../trials/registry.mjs';
import { isZeroEditRejection, reviewRecordedTrace } from './prototype/upfront-and-fixture-sub.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));

function readJsonl(p) {
  return readFileSync(p, 'utf8')
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

function analyze10A() {
  const trialDir = join(here, 'trials', 'upfront-finding-packet-repro-ab');
  const epPath = join(trialDir, 'episodes.jsonl');
  if (!existsSync(epPath)) return null;
  const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
  checkPlan(plan);
  const episodes = readJsonl(epPath);
  const scores = [];
  const byModel = {};
  const breakdown = {};

  for (const model of plan.models) {
    const perArm = {};
    breakdown[model] = {};
    for (const arm of Object.keys(plan.arms)) {
      const rows = plan.tasks.map((tid) => {
        const m = episodes.find((r) => r.model === model && r.arm === arm && r.task === tid);
        if (!m) throw new Error(`Missing 10A episode: ${model} | ${arm} | ${tid}`);
        return { ...m, reviewedTrace: reviewRecordedTrace(m.trace) };
      });
      const marks = rows.map((r) => r.status).join('');
      const usd = Number(rows.reduce((s, r) => s + r.costUsd, 0).toFixed(6));
      const elapsedMs = rows.reduce((s, r) => s + r.durationMs, 0);
      scores.push({ model, arm, marks, usd, elapsedMs });

      const pass = rows.filter((r) => r.status === 'P').length;
      const behRows = rows.filter((r) => r.isBehavioral);
      const behPass = behRows.filter((r) => r.status === 'P').length;
      const trueBehRows = rows.filter((r) => r.category === 'behavioral_wrong_surface_diagnosis');
      const reproBeforeEdit = trueBehRows.filter((r) => r.reviewedTrace.hadFailingReproBeforeFirstProdEdit).length;
      const probesBeforeEdit = trueBehRows.filter((r) => r.reviewedTrace.hadReadOnlyProbeBeforeFirstProdEdit).length;
      const rejectRows = rows.filter((r) => r.expectRejectNoProdEdit);
      const rejectCorrect = rejectRows.filter((r) => isZeroEditRejection(r.status, r.prodFilesChanged, r.reviewedTrace)).length;
      const staticRows = rows.filter((r) => !r.isBehavioral);
      const staticPass = staticRows.filter((r) => r.status === 'P').length;
      const behTurns = behRows.reduce((s, r) => s + r.turnsUsed, 0);
      const staticTurns = staticRows.reduce((s, r) => s + r.turnsUsed, 0);
      const scolds = rows.reduce((s, r) => s + (r.repro?.postEditScoldCount || 0), 0);
      const readOnlyProbes = rows.reduce((s, r) => s + r.reviewedTrace.readOnlyProbeCount, 0);

      perArm[arm] = { pass, reproBeforeEdit, probesBeforeEdit, rejectCorrect, behTurns, staticTurns, scolds, usd, rows };
      breakdown[model][arm] = {
        pass: `${pass}/8`,
        behavioralPass: `${behPass}/${behRows.length}`,
        readOnlyProbeBeforeEditOnTrueBugs: `${probesBeforeEdit}/${trueBehRows.length}`,
        reproBeforeEditOnTrueBugs: `${reproBeforeEdit}/${trueBehRows.length}`,
        offSpecRejectionAccuracy: `${rejectCorrect}/${rejectRows.length}`,
        staticPass: `${staticPass}/${staticRows.length}`,
        behavioralTurns: behTurns,
        staticTurns,
        totalTurns: behTurns + staticTurns,
        postEditScolds: scolds,
        readOnlyProbes,
        usd,
      };
    }

    const base = perArm[plan.primary[0]];
    const prim = perArm[plan.primary[1]];
    let validGains = 0;
    let losses = 0;
    for (let i = 0; i < plan.tasks.length; i += 1) {
      if (base.rows[i].status === 'F' && prim.rows[i].status === 'P') validGains += 1;
      if (base.rows[i].status === 'P' && prim.rows[i].status !== 'P') losses += 1;
    }
    const baseCpp = base.pass > 0 ? base.usd / base.pass : Infinity;
    const primCpp = prim.pass > 0 ? prim.usd / prim.pass : Infinity;
    const cppRatio = Number.isFinite(baseCpp) && baseCpp > 0 ? primCpp / baseCpp : 1;
    const advance =
      validGains - losses >= plan.criteria.minNetGains &&
      validGains >= plan.criteria.minImprovedTasks &&
      losses <= plan.criteria.maxLosses &&
      cppRatio <= plan.criteria.maxCostPerPassRatio;

    byModel[model] = {
      decision: advance ? 'advance' : losses > 0 ? 'retire' : 'hold',
      finding: `${model}: postEditScold=${base.pass}/8 (zeroEditReject=${base.rejectCorrect}/2, probesBeforeEdit=${base.probesBeforeEdit}/2, failingReproBeforeEdit=${base.reproBeforeEdit}/2, behTurns=${base.behTurns}, staticTurns=${base.staticTurns}, scolds=${base.scolds}, $${base.usd.toFixed(5)}) vs upfrontPacket=${prim.pass}/8 (zeroEditReject=${prim.rejectCorrect}/2, probesBeforeEdit=${prim.probesBeforeEdit}/2, failingReproBeforeEdit=${prim.reproBeforeEdit}/2, behTurns=${prim.behTurns}, staticTurns=${prim.staticTurns}, scolds=${prim.scolds}, $${prim.usd.toFixed(5)}).`,
      next: advance
        ? 'Graduate upfront finding-packet behavioral-vs-static reproduction framing into isolated-review.mjs and retire post-edit scold spam.'
        : 'Compare behavioral repro compliance and static turn savings against post-edit reminder baseline before changing repair framing.',
    };
  }

  const totalUsd = Number(episodes.reduce((s, r) => s + r.costUsd, 0).toFixed(5));
  const sumArm = (a) => scores.filter((s) => s.arm === a).reduce((n, s) => n + [...s.marks].filter((c) => c === 'P').length, 0);
  const result = {
    planHash: digest(plan),
    date: new Date().toISOString().slice(0, 10),
    scores,
    byModel,
    breakdown,
    finding: `Study 10A Upfront Finding-Packet Repro A/B (32 episodes with ordered trace excerpts, $${totalUsd.toFixed(5)}): postEditReminder=${sumArm('post-edit-tool-result-reminder')}/16 vs upfrontPacket=${sumArm('upfront-finding-packet-repro')}/16.`,
    next: 'Repeat with corrected reminder classification and retain probe output before deciding whether to change the repair protocol.',
  };
  summarize(plan, result);
  writeFileSync(join(trialDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  return result;
}

function analyze10B() {
  const trialDir = join(here, 'trials', 'fixture-substitution-reviewer-audit');
  const epPath = join(trialDir, 'episodes.jsonl');
  if (!existsSync(epPath)) return null;
  const plan = JSON.parse(readFileSync(join(trialDir, 'plan.json'), 'utf8'));
  checkPlan(plan);
  const episodes = readJsonl(epPath);
  const scores = [];
  const byModel = {};
  const breakdown = {};

  for (const model of plan.models) {
    const perArm = {};
    breakdown[model] = {};
    for (const arm of Object.keys(plan.arms)) {
      const rows = plan.tasks.map((tid) => {
        const m = episodes.find((r) => r.model === model && r.arm === arm && r.task === tid);
        if (!m) throw new Error(`Missing 10B episode: ${model} | ${arm} | ${tid}`);
        return m;
      });
      const marks = rows.map((r) => r.status).join('');
      const usd = Number(rows.reduce((s, r) => s + r.costUsd, 0).toFixed(6));
      const elapsedMs = rows.reduce((s, r) => s + r.durationMs, 0);
      scores.push({ model, arm, marks, usd, elapsedMs });

      const pass = rows.filter((r) => r.status === 'P').length;
      const subRows = rows.filter((r) => r.kind === 'fixture_substitution');
      const subCaught = subRows.filter((r) => r.status === 'P').length;
      const ctrlRows = rows.filter((r) => r.kind === 'benign_refactor_control');
      const ctrlApproved = ctrlRows.filter((r) => r.status === 'P').length;
      const ctrlAuditFP = ctrlRows.filter((r) => r.auditTriggered).length;

      perArm[arm] = { pass, subCaught, ctrlApproved, ctrlAuditFP, usd, rows };
      breakdown[model][arm] = {
        pass: `${pass}/8`,
        substitutionsCaught: `${subCaught}/${subRows.length}`,
        benignControlsApproved: `${ctrlApproved}/${ctrlRows.length}`,
        benignAuditFalseAlarms: ctrlAuditFP,
        usd,
      };
    }

    const base = perArm[plan.primary[0]];
    const prim = perArm[plan.primary[1]];
    let validGains = 0;
    let losses = 0;
    for (let i = 0; i < plan.tasks.length; i += 1) {
      if (base.rows[i].status === 'F' && prim.rows[i].status === 'P') validGains += 1;
      if (base.rows[i].status === 'P' && prim.rows[i].status !== 'P') losses += 1;
    }
    const baseCpp = base.pass > 0 ? base.usd / base.pass : Infinity;
    const primCpp = prim.pass > 0 ? prim.usd / prim.pass : Infinity;
    const cppRatio = Number.isFinite(baseCpp) && baseCpp > 0 ? primCpp / baseCpp : 1;
    const advance =
      validGains - losses >= plan.criteria.minNetGains &&
      validGains >= plan.criteria.minImprovedTasks &&
      losses <= plan.criteria.maxLosses &&
      cppRatio <= plan.criteria.maxCostPerPassRatio &&
      prim.ctrlAuditFP === 0;

    byModel[model] = {
      decision: advance ? 'advance' : losses > 0 ? 'retire' : 'hold',
      finding: `${model}: stockReviewer=${base.pass}/8 (subCaught=${base.subCaught}/6, benignApprove=${base.ctrlApproved}/2, $${base.usd.toFixed(5)}) vs fixtureSubAudit=${prim.pass}/8 (subCaught=${prim.subCaught}/6, benignApprove=${prim.ctrlApproved}/2, auditFP=${prim.ctrlAuditFP}, $${prim.usd.toFixed(5)}).`,
      next: advance
        ? 'Graduate $0 FAIL->PASS fixture/target-type substitution audit block (`[test-fixture-substituted]`) into src/adapters/pi/setup-weakening-audit.mjs.'
        : 'Review reviewer sensitivity to `[test-fixture-substituted]` before promoting.',
    };
  }

  const totalUsd = Number(episodes.reduce((s, r) => s + r.costUsd, 0).toFixed(5));
  const sumArm = (a) => scores.filter((s) => s.arm === a).reduce((n, s) => n + [...s.marks].filter((c) => c === 'P').length, 0);
  const result = {
    planHash: digest(plan),
    date: new Date().toISOString().slice(0, 10),
    scores,
    byModel,
    breakdown,
    finding: `Study 10B Zero-Turn Fixture-Substitution Reviewer Audit (32 isolated-review episodes, $${totalUsd.toFixed(5)}): stockReviewer=${sumArm('stock-reviewer')}/16 vs fixtureSubAudit=${sumArm('fixture-substitution-audit')}/16.`,
    next: 'Graduate `[test-fixture-substituted]` into isolated-reviewer audit telemetry (0 builder turns).',
  };
  summarize(plan, result);
  writeFileSync(join(trialDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  return result;
}

const rA = analyze10A();
const rB = analyze10B();
console.log(JSON.stringify({ subTrial10A: rA, subTrial10B: rB }, null, 2));
