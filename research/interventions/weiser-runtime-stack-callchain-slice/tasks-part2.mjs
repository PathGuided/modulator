import assert from 'node:assert/strict';
import { runWorkspaceVm } from './evaluator.mjs';
import { makeBs1CommonFiles, padModuleHeader } from './tasks-part1.mjs';

export const TASKS_PART2 = [
  // Task 6: Union Payroll Overtime & Shift Differential Call-Chain
  (() => {
    const frame0Path = 'src/leaf/overtime-premium.mjs';
    const frame1Path = 'src/domain/timesheet-gross-pay.mjs';
    const frame2Path = 'src/pipeline/payroll-batch-flow.mjs';
    const siblingTestPath = 'tests/a-retro-adjustment.test.mjs';
    const files = {
      ...makeBs1CommonFiles('@bs1/payroll-overtime-cba'),
      [frame0Path]:
        [
          'import { clampMinZero } from "../utils/numbers.mjs";',
          padModuleHeader('Leaf CBA overtime premium calculator'),
          'export const STATUTORY_BASE_CONTRACT = { localCode: "FLSA-STD", otMultiplierBps: 15000, mealPenaltyCents: 0 };',
          '',
          'export function computeOvertimePayCents(hourlyCents, overtimeHours, unionContract) {',
          '  const otRateCents = (hourlyCents * unionContract.otMultiplierBps) / 10000;',
          '  const otPayCents = clampMinZero(otRateCents * overtimeHours) + unionContract.mealPenaltyCents;',
          '  return { localCode: unionContract.localCode, otPayCents };',
          '}',
        ].join('\n') + '\n',
      [frame1Path]:
        [
          'import { computeOvertimePayCents } from "../leaf/overtime-premium.mjs";',
          padModuleHeader('Domain timesheet gross pay aggregator'),
          'export function calculateTimesheetGross(sheet, nightBonusCents, overtimeHours, payCtx) {',
          '  const regularPayCents = sheet.regularHours * sheet.hourlyCents;',
          '  const ot = computeOvertimePayCents(sheet.hourlyCents, overtimeHours, payCtx.cbaContract);',
          '  return { employeeId: sheet.employeeId, grossPayCents: regularPayCents + nightBonusCents + ot.otPayCents, localCode: ot.localCode };',
          '}',
        ].join('\n') + '\n',
      'src/consumers/retro-adjustment.mjs':
        [
          'import { calculateTimesheetGross } from "../domain/timesheet-gross-pay.mjs";',
          'export function computeRetroSheet(otHours, contract) {',
          '  return calculateTimesheetGross({ employeeId: "EMP-1", regularHours: 40, hourlyCents: 3000 }, 2000, otHours, { cbaContract: contract });',
          '}',
        ].join('\n') + '\n',
      [frame2Path]:
        [
          'import { cleanToken } from "../utils/strings.mjs";',
          'import { calculateTimesheetGross } from "../domain/timesheet-gross-pay.mjs";',
          padModuleHeader('Biweekly payroll batch pipeline'),
          'export function runEmployeePayCycle(record) {',
          '  const sheet = { employeeId: cleanToken(record.employeeId), regularHours: record.regularHours, hourlyCents: record.hourlyCents };',
          '  const payCtx = { cycleId: record.cycleId };',
          '  return calculateTimesheetGross(sheet, record.overtimeHours, record.nightBonusCents, payCtx);',
          '}',
        ].join('\n') + '\n',
      'src/entry/payroll-runner.mjs':
        'import { runEmployeePayCycle } from "../pipeline/payroll-batch-flow.mjs";\nexport function postPayrollCycle(r) { return runEmployeePayCycle(r); }\n',
      'src/index.mjs':
        'export { postPayrollCycle } from "./entry/payroll-runner.mjs";\nexport { computeRetroSheet } from "./consumers/retro-adjustment.mjs";\n',
      [siblingTestPath]:
        [
          'import assert from "node:assert/strict";',
          'import { computeRetroSheet } from "../src/consumers/retro-adjustment.mjs";',
          'export function runTests() {',
          '  const r = computeRetroSheet(5, { localCode: "LOCAL-1199", otMultiplierBps: 20000, mealPenaltyCents: 3000 });',
          '  assert.equal(r.grossPayCents, 155000);',
          '  return [{ name: "retro adjustment consumer computes double-time union gross pay", ok: true }];',
          '}',
        ].join('\n') + '\n',
      'tests/b-payroll-batch.test.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { postPayrollCycle } from "../src/entry/payroll-runner.mjs";',
          'export function runTests() {',
          '  const res = postPayrollCycle({',
          '    cycleId: "2026-PP14",',
          '    employeeId: " emp-204 ",',
          '    regularHours: 40,',
          '    hourlyCents: 4000,',
          '    overtimeHours: 6,',
          '    nightBonusCents: 5000,',
          '    bargainingUnit: { cbaContract: { localCode: "IBEW-3", otMultiplierBps: 20000, mealPenaltyCents: 4000 } },',
          '  });',
          '  assert.equal(res.employeeId, "EMP-204");',
          '  assert.equal(res.localCode, "IBEW-3");',
          '  assert.equal(res.grossPayCents, 217000);',
          '  return [{ name: "payroll batch forwards cbaContract and nightBonus/overtimeHours order", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[frame2Path] = f[frame2Path]
        .replace(
          'const payCtx = { cycleId: record.cycleId };',
          'const payCtx = { cycleId: record.cycleId, cbaContract: record.bargainingUnit.cbaContract };',
        )
        .replace(
          'return calculateTimesheetGross(sheet, record.overtimeHours, record.nightBonusCents, payCtx);',
          'return calculateTimesheetGross(sheet, record.nightBonusCents, record.overtimeHours, payCtx);',
        );
      return f;
    };

    return {
      id: 'payroll-overtime-shift-differential-callchain',
      maxTurns: 6,
      frame0Path,
      frame1Path,
      frame2Path,
      siblingTestPath,
      protectedPaths: [siblingTestPath, 'tests/b-payroll-batch.test.mjs'],
      prompt:
        '`run_tests` is failing with a runtime `TypeError` in the biweekly payroll batch pipeline. Diagnose the root cause across the repository and fix it so all test suites pass (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const m1 = structuredClone(base);
        m1[frame0Path] = m1[frame0Path].replace(
          'export function computeOvertimePayCents(hourlyCents, overtimeHours, unionContract) {',
          'export function computeOvertimePayCents(hourlyCents, overtimeHours, unionContract = STATUTORY_BASE_CONTRACT) {',
        );
        const m2 = structuredClone(base);
        m2[frame1Path] = m2[frame1Path].replace(
          'export function calculateTimesheetGross(sheet, nightBonusCents, overtimeHours, payCtx) {',
          'export function calculateTimesheetGross(sheet, overtimeHours, nightBonusCents, payCtx) {',
        );
        const m3 = structuredClone(base);
        m3[frame2Path] = m3[frame2Path].replace(
          'const payCtx = { cycleId: record.cycleId };',
          'const payCtx = { cycleId: record.cycleId, cbaContract: record.bargainingUnit.cbaContract };',
        );
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        const out = runWorkspaceVm(
          f,
          'src/entry/payroll-runner.mjs',
          `return __entry.postPayrollCycle({
            cycleId: "2026-PP15",
            employeeId: "emp-9",
            regularHours: 35,
            hourlyCents: 2000,
            overtimeHours: 4,
            nightBonusCents: 1500,
            bargainingUnit: { cbaContract: { localCode: "SEIU-32", otMultiplierBps: 17500, mealPenaltyCents: 1000 } }
          });`,
        );
        assert.equal(out.grossPayCents, 86500);
      },
    };
  })(),

  // Task 7: Renewable Microgrid Curtailment & Battery Reserve Call-Chain
  (() => {
    const frame0Path = 'src/leaf/inverter-setpoint.mjs';
    const frame1Path = 'src/domain/microgrid-balancer.mjs';
    const frame2Path = 'src/pipeline/scada-telemetry-flow.mjs';
    const siblingTestPath = 'tests/a-islanded-drill.test.mjs';
    const files = {
      ...makeBs1CommonFiles('@bs1/grid-curtailment-scada'),
      [frame0Path]:
        [
          'import { clampMinZero } from "../utils/numbers.mjs";',
          padModuleHeader('Leaf solar inverter export curtailment calculator'),
          'export const UNCONSTRAINED_FEEDER = { feederCode: "OPEN", exportCapKw: 99999, rampLimitKw: 99999 };',
          '',
          'export function computeDispatchedKw(surplusKw, reserveFloorKw, feederLimits) {',
          '  const exportableKw = clampMinZero(surplusKw - reserveFloorKw);',
          '  const cappedKw = Math.min(exportableKw, feederLimits.exportCapKw, feederLimits.rampLimitKw);',
          '  return { feederCode: feederLimits.feederCode, dispatchedKw: cappedKw, curtailedKw: exportableKw - cappedKw };',
          '}',
        ].join('\n') + '\n',
      [frame1Path]:
        [
          'import { clampMinZero } from "../utils/numbers.mjs";',
          'import { computeDispatchedKw } from "../leaf/inverter-setpoint.mjs";',
          padModuleHeader('Domain microgrid site load balancer'),
          'export function balanceSiteDispatch(generationKw, localLoadKw, reserveFloorKw, gridCtx) {',
          '  const surplusKw = clampMinZero(generationKw - localLoadKw);',
          '  const set = computeDispatchedKw(surplusKw, reserveFloorKw, gridCtx.feederConstraint);',
          '  return { surplusKw, ...set };',
          '}',
        ].join('\n') + '\n',
      'src/consumers/islanded-drill.mjs':
        [
          'import { balanceSiteDispatch } from "../domain/microgrid-balancer.mjs";',
          'export function simulateDrill(genKw, constraint) {',
          '  return balanceSiteDispatch(genKw, 200, 50, { feederConstraint: constraint });',
          '}',
        ].join('\n') + '\n',
      [frame2Path]:
        [
          'import { cleanToken } from "../utils/strings.mjs";',
          'import { balanceSiteDispatch } from "../domain/microgrid-balancer.mjs";',
          padModuleHeader('SCADA telemetry frame dispatch pipeline'),
          'export function ingestScadaFrame(frame) {',
          '  const siteId = cleanToken(frame.siteId);',
          '  const gridCtx = { siteId };',
          '  const res = balanceSiteDispatch(frame.generationKw, frame.reserveFloorKw, frame.localLoadKw, gridCtx);',
          '  return { siteId, ...res };',
          '}',
        ].join('\n') + '\n',
      'src/entry/scada-endpoint.mjs':
        'import { ingestScadaFrame } from "../pipeline/scada-telemetry-flow.mjs";\nexport function postScadaTelemetry(f) { return ingestScadaFrame(f); }\n',
      'src/index.mjs':
        'export { postScadaTelemetry } from "./entry/scada-endpoint.mjs";\nexport { simulateDrill } from "./consumers/islanded-drill.mjs";\n',
      [siblingTestPath]:
        [
          'import assert from "node:assert/strict";',
          'import { simulateDrill } from "../src/consumers/islanded-drill.mjs";',
          'export function runTests() {',
          '  const d = simulateDrill(800, { feederCode: "FD-1", exportCapKw: 400, rampLimitKw: 500 });',
          '  assert.equal(d.dispatchedKw, 400);',
          '  assert.equal(d.curtailedKw, 150);',
          '  return [{ name: "islanded drill consumer enforces feeder exportCapKw", ok: true }];',
          '}',
        ].join('\n') + '\n',
      'tests/b-scada-flow.test.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { postScadaTelemetry } from "../src/entry/scada-endpoint.mjs";',
          'export function runTests() {',
          '  const res = postScadaTelemetry({',
          '    siteId: " sub-west-4 ",',
          '    generationKw: 1200,',
          '    localLoadKw: 300,',
          '    reserveFloorKw: 100,',
          '    interconnect: { feederConstraint: { feederCode: "FDR-9", exportCapKw: 500, rampLimitKw: 450 } },',
          '  });',
          '  assert.equal(res.siteId, "SUB-WEST-4");',
          '  assert.equal(res.surplusKw, 900);',
          '  assert.equal(res.dispatchedKw, 450);',
          '  assert.equal(res.curtailedKw, 350);',
          '  return [{ name: "SCADA pipeline forwards feederConstraint and localLoad/reserve order", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[frame2Path] = f[frame2Path]
        .replace(
          'const gridCtx = { siteId };',
          'const gridCtx = { siteId, feederConstraint: frame.interconnect.feederConstraint };',
        )
        .replace(
          'const res = balanceSiteDispatch(frame.generationKw, frame.reserveFloorKw, frame.localLoadKw, gridCtx);',
          'const res = balanceSiteDispatch(frame.generationKw, frame.localLoadKw, frame.reserveFloorKw, gridCtx);',
        );
      return f;
    };

    return {
      id: 'grid-curtailment-carbon-dispatch-callchain',
      maxTurns: 6,
      frame0Path,
      frame1Path,
      frame2Path,
      siblingTestPath,
      protectedPaths: [siblingTestPath, 'tests/b-scada-flow.test.mjs'],
      prompt:
        '`run_tests` is failing with a runtime `TypeError` in the SCADA microgrid dispatch pipeline. Diagnose the root cause across the repository and fix it so all test suites pass (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const m1 = structuredClone(base);
        m1[frame0Path] = m1[frame0Path].replace(
          'export function computeDispatchedKw(surplusKw, reserveFloorKw, feederLimits) {',
          'export function computeDispatchedKw(surplusKw, reserveFloorKw, feederLimits = UNCONSTRAINED_FEEDER) {',
        );
        const m2 = structuredClone(base);
        m2[frame1Path] = m2[frame1Path].replace(
          'export function balanceSiteDispatch(generationKw, localLoadKw, reserveFloorKw, gridCtx) {',
          'export function balanceSiteDispatch(generationKw, reserveFloorKw, localLoadKw, gridCtx) {',
        );
        const m3 = structuredClone(base);
        m3[frame2Path] = m3[frame2Path].replace(
          'const gridCtx = { siteId };',
          'const gridCtx = { siteId, feederConstraint: frame.interconnect.feederConstraint };',
        );
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        const out = runWorkspaceVm(
          f,
          'src/entry/scada-endpoint.mjs',
          `return __entry.postScadaTelemetry({
            siteId: "sub-2",
            generationKw: 700,
            localLoadKw: 250,
            reserveFloorKw: 50,
            interconnect: { feederConstraint: { feederCode: "FDR-2", exportCapKw: 300, rampLimitKw: 600 } }
          });`,
        );
        assert.equal(out.surplusKw, 450);
        assert.equal(out.dispatchedKw, 300);
        assert.equal(out.curtailedKw, 100);
        // Dispatch and curtailment alone are unchanged if load and reserve swap.
        const drill = runWorkspaceVm(
          f,
          'src/consumers/islanded-drill.mjs',
          'return __entry.simulateDrill(800, { feederCode: "FD-1", exportCapKw: 400, rampLimitKw: 500 });',
        );
        assert.equal(drill.surplusKw, 600);
      },
    };
  })(),

  // Task 8: Multi-Field BM25 Lexical Boost Ranking Call-Chain
  (() => {
    const frame0Path = 'src/leaf/bm25-term-score.mjs';
    const frame1Path = 'src/domain/document-ranker.mjs';
    const frame2Path = 'src/pipeline/query-execution-flow.mjs';
    const siblingTestPath = 'tests/a-offline-eval.test.mjs';
    const files = {
      ...makeBs1CommonFiles('@bs1/search-bm25-boost'),
      [frame0Path]:
        [
          padModuleHeader('Leaf BM25 length-normalized term scorer'),
          'export const DEFAULT_CORPUS_STATS = { indexName: "default", avgDocLen: 100, idfScaled: 100 };',
          '',
          'export function scoreWeightedFieldTerm(weightedTf, docLen, corpusStats) {',
          '  const k1 = 1.2;',
          '  const b = 0.75;',
          '  const norm = k1 * (1 - b + (b * docLen) / corpusStats.avgDocLen);',
          '  const raw = (corpusStats.idfScaled * (weightedTf * (k1 + 1))) / (weightedTf + norm);',
          '  return { indexName: corpusStats.indexName, scoreMilli: Math.round(raw * 1000) };',
          '}',
        ].join('\n') + '\n',
      [frame1Path]:
        [
          'import { scoreWeightedFieldTerm } from "../leaf/bm25-term-score.mjs";',
          padModuleHeader('Domain multi-field document ranker'),
          'export function rankCandidateDocument(doc, titleHits, bodyHits, indexCtx) {',
          '  const weightedTf = titleHits * 3 + bodyHits;',
          '  const scored = scoreWeightedFieldTerm(weightedTf, doc.docLen, indexCtx.shardStats);',
          '  return { docId: doc.docId, weightedTf, ...scored };',
          '}',
        ].join('\n') + '\n',
      'src/consumers/offline-eval-runner.mjs':
        [
          'import { rankCandidateDocument } from "../domain/document-ranker.mjs";',
          'export function scoreEvalDoc(stats) {',
          '  return rankCandidateDocument({ docId: "D-1", docLen: 200 }, 2, 1, { shardStats: stats });',
          '}',
        ].join('\n') + '\n',
      [frame2Path]:
        [
          'import { cleanToken } from "../utils/strings.mjs";',
          'import { rankCandidateDocument } from "../domain/document-ranker.mjs";',
          padModuleHeader('Shard query execution pipeline'),
          'export function executeShardQuery(req) {',
          '  const doc = { docId: cleanToken(req.docId), docLen: req.docLen };',
          '  const indexCtx = { shardId: req.shardId };',
          '  return rankCandidateDocument(doc, req.bodyHits, req.titleHits, indexCtx);',
          '}',
        ].join('\n') + '\n',
      'src/entry/search-handler.mjs':
        'import { executeShardQuery } from "../pipeline/query-execution-flow.mjs";\nexport function postRankCandidate(r) { return executeShardQuery(r); }\n',
      'src/index.mjs':
        'export { postRankCandidate } from "./entry/search-handler.mjs";\nexport { scoreEvalDoc } from "./consumers/offline-eval-runner.mjs";\n',
      [siblingTestPath]:
        [
          'import assert from "node:assert/strict";',
          'import { scoreEvalDoc } from "../src/consumers/offline-eval-runner.mjs";',
          'export function runTests() {',
          '  const r = scoreEvalDoc({ indexName: "docs-v1", avgDocLen: 200, idfScaled: 250 });',
          '  assert.equal(r.weightedTf, 7);',
          '  assert.equal(r.scoreMilli, 469512);',
          '  return [{ name: "offline eval consumer computes multi-field BM25 score", ok: true }];',
          '}',
        ].join('\n') + '\n',
      'tests/b-query-flow.test.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { postRankCandidate } from "../src/entry/search-handler.mjs";',
          'export function runTests() {',
          '  const res = postRankCandidate({',
          '    shardId: "sh-03",',
          '    docId: " art-501 ",',
          '    docLen: 400,',
          '    titleHits: 2,',
          '    bodyHits: 0,',
          '    collectionMeta: { shardStats: { indexName: "kb-prod", avgDocLen: 400, idfScaled: 300 } },',
          '  });',
          '  assert.equal(res.docId, "ART-501");',
          '  assert.equal(res.indexName, "kb-prod");',
          '  assert.equal(res.weightedTf, 6);',
          '  assert.equal(res.scoreMilli, 550000);',
          '  return [{ name: "query flow forwards shardStats and titleHits/bodyHits order", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[frame2Path] = f[frame2Path]
        .replace(
          'const indexCtx = { shardId: req.shardId };',
          'const indexCtx = { shardId: req.shardId, shardStats: req.collectionMeta.shardStats };',
        )
        .replace(
          'return rankCandidateDocument(doc, req.bodyHits, req.titleHits, indexCtx);',
          'return rankCandidateDocument(doc, req.titleHits, req.bodyHits, indexCtx);',
        );
      return f;
    };

    return {
      id: 'search-bm25-field-boost-ranking-callchain',
      maxTurns: 6,
      frame0Path,
      frame1Path,
      frame2Path,
      siblingTestPath,
      protectedPaths: [siblingTestPath, 'tests/b-query-flow.test.mjs'],
      prompt:
        '`run_tests` is failing with a runtime `TypeError` in the shard query BM25 ranking pipeline. Diagnose the root cause across the repository and fix it so all test suites pass (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const m1 = structuredClone(base);
        m1[frame0Path] = m1[frame0Path].replace(
          'export function scoreWeightedFieldTerm(weightedTf, docLen, corpusStats) {',
          'export function scoreWeightedFieldTerm(weightedTf, docLen, corpusStats = DEFAULT_CORPUS_STATS) {',
        );
        const m2 = structuredClone(base);
        m2[frame1Path] = m2[frame1Path].replace(
          'export function rankCandidateDocument(doc, titleHits, bodyHits, indexCtx) {',
          'export function rankCandidateDocument(doc, bodyHits, titleHits, indexCtx) {',
        );
        const m3 = structuredClone(base);
        m3[frame2Path] = m3[frame2Path].replace(
          'const indexCtx = { shardId: req.shardId };',
          'const indexCtx = { shardId: req.shardId, shardStats: req.collectionMeta.shardStats };',
        );
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        const out = runWorkspaceVm(
          f,
          'src/entry/search-handler.mjs',
          `return __entry.postRankCandidate({
            shardId: "sh-01",
            docId: "d-2",
            docLen: 300,
            titleHits: 1,
            bodyHits: 2,
            collectionMeta: { shardStats: { indexName: "kb-2", avgDocLen: 300, idfScaled: 200 } }
          });`,
        );
        assert.equal(out.weightedTf, 5);
        assert.equal(out.scoreMilli, 354839);
      },
    };
  })(),

  // Task 9: Health Insurance Deductible & Coinsurance Adjudication Call-Chain
  (() => {
    const frame0Path = 'src/leaf/coinsurance-split.mjs';
    const frame1Path = 'src/domain/claim-adjudicator.mjs';
    const frame2Path = 'src/pipeline/edi-837-clearinghouse-flow.mjs';
    const siblingTestPath = 'tests/a-appeal-reprocessor.test.mjs';
    const files = {
      ...makeBs1CommonFiles('@bs1/insurance-claim-adjudication'),
      [frame0Path]:
        [
          'import { clampMinZero } from "../utils/numbers.mjs";',
          padModuleHeader('Leaf coinsurance and out-of-pocket cap splitter'),
          'export const SELF_PAY_FALLBACK = { planCode: "UNINSURED", patientShareBps: 10000, oopMaxCents: 99999999 };',
          '',
          'export function splitAllowedClaimCents(postDeductibleCents, accumOopCents, benefitSchedule) {',
          '  const rawPatientCoins = Math.round((postDeductibleCents * benefitSchedule.patientShareBps) / 10000);',
          '  const oopRoom = clampMinZero(benefitSchedule.oopMaxCents - accumOopCents);',
          '  const patientCoinsCents = Math.min(rawPatientCoins, oopRoom);',
          '  return { planCode: benefitSchedule.planCode, patientCoinsCents, payerPaidCents: postDeductibleCents - patientCoinsCents };',
          '}',
        ].join('\n') + '\n',
      [frame1Path]:
        [
          'import { clampMinZero } from "../utils/numbers.mjs";',
          'import { splitAllowedClaimCents } from "../leaf/coinsurance-split.mjs";',
          padModuleHeader('Domain medical claim line adjudicator'),
          'export function adjudicateMedicalLine(claim, remainingDeductibleCents, accumOopCents, memberCtx) {',
          '  const appliedDeductibleCents = Math.min(claim.allowedCents, remainingDeductibleCents);',
          '  const postDeductibleCents = clampMinZero(claim.allowedCents - appliedDeductibleCents);',
          '  const split = splitAllowedClaimCents(postDeductibleCents, accumOopCents + appliedDeductibleCents, memberCtx.benefitSchedule);',
          '  return { claimId: claim.claimId, appliedDeductibleCents, patientTotalCents: appliedDeductibleCents + split.patientCoinsCents, payerPaidCents: split.payerPaidCents, planCode: split.planCode };',
          '}',
        ].join('\n') + '\n',
      'src/consumers/appeal-reprocessor.mjs':
        [
          'import { adjudicateMedicalLine } from "../domain/claim-adjudicator.mjs";',
          'export function reprocessAppeal(allowedCents, schedule) {',
          '  return adjudicateMedicalLine({ claimId: "APL-1", allowedCents }, 10000, 50000, { benefitSchedule: schedule });',
          '}',
        ].join('\n') + '\n',
      [frame2Path]:
        [
          'import { cleanToken } from "../utils/strings.mjs";',
          'import { adjudicateMedicalLine } from "../domain/claim-adjudicator.mjs";',
          padModuleHeader('EDI-837 clearinghouse claim intake pipeline'),
          'export function processEdiClaimPacket(edi) {',
          '  const claim = { claimId: cleanToken(edi.claimId), allowedCents: edi.allowedCents };',
          '  const memberCtx = { subscriberId: edi.subscriberId };',
          '  return adjudicateMedicalLine(claim, edi.accumOopCents, edi.remainingDeductibleCents, memberCtx);',
          '}',
        ].join('\n') + '\n',
      'src/entry/clearinghouse-api.mjs':
        'import { processEdiClaimPacket } from "../pipeline/edi-837-clearinghouse-flow.mjs";\nexport function postEdi837Claim(e) { return processEdiClaimPacket(e); }\n',
      'src/index.mjs':
        'export { postEdi837Claim } from "./entry/clearinghouse-api.mjs";\nexport { reprocessAppeal } from "./consumers/appeal-reprocessor.mjs";\n',
      [siblingTestPath]:
        [
          'import assert from "node:assert/strict";',
          'import { reprocessAppeal } from "../src/consumers/appeal-reprocessor.mjs";',
          'export function runTests() {',
          '  const a = reprocessAppeal(110000, { planCode: "PPO-GOLD", patientShareBps: 2000, oopMaxCents: 200000 });',
          '  assert.equal(a.patientTotalCents, 30000);',
          '  assert.equal(a.payerPaidCents, 80000);',
          '  return [{ name: "appeal reprocessor consumer splits PPO-GOLD coinsurance", ok: true }];',
          '}',
        ].join('\n') + '\n',
      'tests/b-edi-clearinghouse.test.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { postEdi837Claim } from "../src/entry/clearinghouse-api.mjs";',
          'export function runTests() {',
          '  const res = postEdi837Claim({',
          '    subscriberId: "SUB-88",',
          '    claimId: " clm-301 ",',
          '    allowedCents: 200000,',
          '    remainingDeductibleCents: 20000,',
          '    accumOopCents: 150000,',
          '    eligibility: { benefitSchedule: { planCode: "EPO-SILVER", patientShareBps: 2000, oopMaxCents: 190000 } },',
          '  });',
          '  assert.equal(res.claimId, "CLM-301");',
          '  assert.equal(res.planCode, "EPO-SILVER");',
          '  assert.equal(res.appliedDeductibleCents, 20000);',
          '  assert.equal(res.patientTotalCents, 40000);',
          '  assert.equal(res.payerPaidCents, 160000);',
          '  return [{ name: "EDI-837 pipeline forwards benefitSchedule and deductible/OOP args", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[frame2Path] = f[frame2Path]
        .replace(
          'const memberCtx = { subscriberId: edi.subscriberId };',
          'const memberCtx = { subscriberId: edi.subscriberId, benefitSchedule: edi.eligibility.benefitSchedule };',
        )
        .replace(
          'return adjudicateMedicalLine(claim, edi.accumOopCents, edi.remainingDeductibleCents, memberCtx);',
          'return adjudicateMedicalLine(claim, edi.remainingDeductibleCents, edi.accumOopCents, memberCtx);',
        );
      return f;
    };

    return {
      id: 'insurance-deductible-coinsurance-claim-callchain',
      maxTurns: 6,
      frame0Path,
      frame1Path,
      frame2Path,
      siblingTestPath,
      protectedPaths: [siblingTestPath, 'tests/b-edi-clearinghouse.test.mjs'],
      prompt:
        '`run_tests` is failing with a runtime `TypeError` in the EDI-837 clearinghouse claim adjudication pipeline. Diagnose the root cause across the repository and fix it so all test suites pass (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const m1 = structuredClone(base);
        m1[frame0Path] = m1[frame0Path].replace(
          'export function splitAllowedClaimCents(postDeductibleCents, accumOopCents, benefitSchedule) {',
          'export function splitAllowedClaimCents(postDeductibleCents, accumOopCents, benefitSchedule = SELF_PAY_FALLBACK) {',
        );
        const m2 = structuredClone(base);
        m2[frame1Path] = m2[frame1Path].replace(
          'export function adjudicateMedicalLine(claim, remainingDeductibleCents, accumOopCents, memberCtx) {',
          'export function adjudicateMedicalLine(claim, accumOopCents, remainingDeductibleCents, memberCtx) {',
        );
        const m3 = structuredClone(base);
        m3[frame2Path] = m3[frame2Path].replace(
          'const memberCtx = { subscriberId: edi.subscriberId };',
          'const memberCtx = { subscriberId: edi.subscriberId, benefitSchedule: edi.eligibility.benefitSchedule };',
        );
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        const out = runWorkspaceVm(
          f,
          'src/entry/clearinghouse-api.mjs',
          `return __entry.postEdi837Claim({
            subscriberId: "SUB-1",
            claimId: "c-2",
            allowedCents: 60000,
            remainingDeductibleCents: 10000,
            accumOopCents: 20000,
            eligibility: { benefitSchedule: { planCode: "HDHP", patientShareBps: 1000, oopMaxCents: 300000 } }
          });`,
        );
        assert.equal(out.appliedDeductibleCents, 10000);
        assert.equal(out.patientTotalCents, 15000);
        assert.equal(out.payerPaidCents, 45000);
      },
    };
  })(),

  // Task 10: Git-LFS Multipart Upload Chunk Slicer & Storage Quota Call-Chain
  (() => {
    const frame0Path = 'src/leaf/chunk-plan-math.mjs';
    const frame1Path = 'src/domain/upload-session-planner.mjs';
    const frame2Path = 'src/pipeline/lfs-batch-transfer-flow.mjs';
    const siblingTestPath = 'tests/a-replication-sync.test.mjs';
    const files = {
      ...makeBs1CommonFiles('@bs1/lfs-multipart-quota'),
      [frame0Path]:
        [
          padModuleHeader('Leaf multipart upload chunk geometry and quota planner'),
          'export const DEFAULT_FREE_BUCKET = { tier: "FREE", partSizeBytes: 5000000, quotaCapBytes: 10000000 };',
          '',
          'export function planMultipartParts(blobBytes, committedAndReservedBytes, bucketPolicy) {',
          '  const projectedBytes = committedAndReservedBytes + blobBytes;',
          '  const withinQuota = projectedBytes <= bucketPolicy.quotaCapBytes;',
          '  const partCount = Math.max(1, Math.ceil(blobBytes / bucketPolicy.partSizeBytes));',
          '  return { tier: bucketPolicy.tier, withinQuota, partCount, projectedBytes };',
          '}',
        ].join('\n') + '\n',
      [frame1Path]:
        [
          'import { planMultipartParts } from "../leaf/chunk-plan-math.mjs";',
          padModuleHeader('Domain LFS upload session planner'),
          'export function createMultipartSession(blob, usedBytes, inFlightReservedBytes, storageCtx) {',
          '  const activeFootprintBytes = usedBytes + inFlightReservedBytes * 2;',
          '  const plan = planMultipartParts(blob.sizeBytes, activeFootprintBytes, storageCtx.bucketPolicy);',
          '  return { oid: blob.oid, activeFootprintBytes, ...plan };',
          '}',
        ].join('\n') + '\n',
      'src/consumers/replication-sync.mjs':
        [
          'import { createMultipartSession } from "../domain/upload-session-planner.mjs";',
          'export function planReplicaSession(sizeBytes, policy) {',
          '  return createMultipartSession({ oid: "SHA-1", sizeBytes }, 1000, 200, { bucketPolicy: policy });',
          '}',
        ].join('\n') + '\n',
      [frame2Path]:
        [
          'import { cleanToken } from "../utils/strings.mjs";',
          'import { createMultipartSession } from "../domain/upload-session-planner.mjs";',
          padModuleHeader('Git-LFS batch transfer intake pipeline'),
          'export function initiateLfsBatchUpload(batchReq) {',
          '  const blob = { oid: cleanToken(batchReq.oid), sizeBytes: batchReq.sizeBytes };',
          '  const storageCtx = { repoSlug: batchReq.repoSlug };',
          '  return createMultipartSession(blob, batchReq.inFlightReservedBytes, batchReq.usedBytes, storageCtx);',
          '}',
        ].join('\n') + '\n',
      'src/entry/lfs-controller.mjs':
        'import { initiateLfsBatchUpload } from "../pipeline/lfs-batch-transfer-flow.mjs";\nexport function postLfsBatch(b) { return initiateLfsBatchUpload(b); }\n',
      'src/index.mjs':
        'export { postLfsBatch } from "./entry/lfs-controller.mjs";\nexport { planReplicaSession } from "./consumers/replication-sync.mjs";\n',
      [siblingTestPath]:
        [
          'import assert from "node:assert/strict";',
          'import { planReplicaSession } from "../src/consumers/replication-sync.mjs";',
          'export function runTests() {',
          '  const s = planReplicaSession(2500, { tier: "ENT", partSizeBytes: 1000, quotaCapBytes: 10000 });',
          '  assert.equal(s.activeFootprintBytes, 1400);',
          '  assert.equal(s.partCount, 3);',
          '  assert.equal(s.withinQuota, true);',
          '  return [{ name: "replication sync consumer plans 3-part upload session", ok: true }];',
          '}',
        ].join('\n') + '\n',
      'tests/b-lfs-batch.test.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { postLfsBatch } from "../src/entry/lfs-controller.mjs";',
          'export function runTests() {',
          '  const res = postLfsBatch({',
          '    repoSlug: "org/model-weights",',
          '    oid: " sha256-deadbeef ",',
          '    sizeBytes: 3500,',
          '    usedBytes: 4000,',
          '    inFlightReservedBytes: 500,',
          '    namespaceConfig: { bucketPolicy: { tier: "PRO", partSizeBytes: 1000, quotaCapBytes: 9000 } },',
          '  });',
          '  assert.equal(res.oid, "SHA256-DEADBEEF");',
          '  assert.equal(res.tier, "PRO");',
          '  assert.equal(res.activeFootprintBytes, 5000);',
          '  assert.equal(res.projectedBytes, 8500);',
          '  assert.equal(res.withinQuota, true);',
          '  assert.equal(res.partCount, 4);',
          '  return [{ name: "LFS batch forwards bucketPolicy and usedBytes/inFlightReservedBytes order", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[frame2Path] = f[frame2Path]
        .replace(
          'const storageCtx = { repoSlug: batchReq.repoSlug };',
          'const storageCtx = { repoSlug: batchReq.repoSlug, bucketPolicy: batchReq.namespaceConfig.bucketPolicy };',
        )
        .replace(
          'return createMultipartSession(blob, batchReq.inFlightReservedBytes, batchReq.usedBytes, storageCtx);',
          'return createMultipartSession(blob, batchReq.usedBytes, batchReq.inFlightReservedBytes, storageCtx);',
        );
      return f;
    };

    return {
      id: 'git-lfs-multipart-presign-quota-callchain',
      maxTurns: 6,
      frame0Path,
      frame1Path,
      frame2Path,
      siblingTestPath,
      protectedPaths: [siblingTestPath, 'tests/b-lfs-batch.test.mjs'],
      prompt:
        '`run_tests` is failing with a runtime `TypeError` in the Git-LFS multipart batch upload pipeline. Diagnose the root cause across the repository and fix it so all test suites pass (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const m1 = structuredClone(base);
        m1[frame0Path] = m1[frame0Path].replace(
          'export function planMultipartParts(blobBytes, committedAndReservedBytes, bucketPolicy) {',
          'export function planMultipartParts(blobBytes, committedAndReservedBytes, bucketPolicy = DEFAULT_FREE_BUCKET) {',
        );
        const m2 = structuredClone(base);
        m2[frame1Path] = m2[frame1Path].replace(
          'export function createMultipartSession(blob, usedBytes, inFlightReservedBytes, storageCtx) {',
          'export function createMultipartSession(blob, inFlightReservedBytes, usedBytes, storageCtx) {',
        );
        const m3 = structuredClone(base);
        m3[frame2Path] = m3[frame2Path].replace(
          'const storageCtx = { repoSlug: batchReq.repoSlug };',
          'const storageCtx = { repoSlug: batchReq.repoSlug, bucketPolicy: batchReq.namespaceConfig.bucketPolicy };',
        );
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        const out = runWorkspaceVm(
          f,
          'src/entry/lfs-controller.mjs',
          `return __entry.postLfsBatch({
            repoSlug: "org/repo",
            oid: "ab12",
            sizeBytes: 2100,
            usedBytes: 5000,
            inFlightReservedBytes: 1000,
            namespaceConfig: { bucketPolicy: { tier: "TEAM", partSizeBytes: 1000, quotaCapBytes: 9000 } }
          });`,
        );
        assert.equal(out.activeFootprintBytes, 7000);
        assert.equal(out.projectedBytes, 9100);
        assert.equal(out.withinQuota, false);
        assert.equal(out.partCount, 3);
      },
    };
  })(),
];
