import assert from 'node:assert/strict';
import { runWorkspaceScript } from './evaluator.mjs';

function makePadExports(prefix, from, to) {
  return Array.from(
    { length: to - from + 1 },
    (_, k) =>
      `export function ${prefix}${String(from + k).padStart(2, '0')}(item) {\n` +
      `  const ruleId = '${prefix.toUpperCase()}_${String(from + k).padStart(2, '0')}';\n` +
      `  const ok = item != null && typeof item === 'object';\n` +
      `  const weight = ${(from + k) * 7};\n` +
      `  return { ruleId, ok, weight };\n` +
      `}`,
  ).join('\n\n');
}

function make12FileScaffold(domainFiles) {
  return {
    'package.json': `{"name":"@suite/cutoff-eval","type":"module"}\n`,
    'src/api/health.mjs': `export const HEALTH_OK = true;\n`,
    'src/workers/scheduler.mjs': `export const POLL_MS = 10000;\n`,
    'src/workers/telemetry.mjs': `export const METRICS_ENABLED = true;\n`,
    'src/cli/main.mjs': `export function cliTag(s) { return 'cli:' + s; }\n`,
    'src/utils/num.mjs': `export function clampMinZero(n) { return Math.max(0, n); }\n`,
    'src/utils/str.mjs': `export function clean(s) { return String(s ?? '').trim(); }\n`,
    ...domainFiles,
  };
}

export const TASKS_PART1 = [
  // Task 1 (Mode B): ACH Return & NOC Batch 215-line module monolithic write_file cutoff
  (() => {
    const buildAchModule = ({ f1 = false, f2 = false, f3 = false } = {}) => {
      const fn1 = f1
        ? `export function computeReturnFeeCents(amountCents, returnRateBps) {\n  if (amountCents <= 0) return 0;\n  return Math.max(350, Math.ceil((amountCents * returnRateBps) / 10000));\n}`
        : `export function computeReturnFeeCents(amountCents, returnRateBps) {\n  if (amountCents <= 0) return 0;\n  return Math.floor((amountCents * returnRateBps) / 10000);\n}`;
      const fn2 = f2
        ? `export function isDishonorTimely(elapsedBankingDays, isUnauthorizedR10) {\n  const limit = isUnauthorizedR10 ? 60 : 2;\n  return elapsedBankingDays <= limit;\n}`
        : `export function isDishonorTimely(elapsedBankingDays, isUnauthorizedR10) {\n  const limit = isUnauthorizedR10 ? 60 : 2;\n  return elapsedBankingDays < limit;\n}`;
      const fn3 = f3
        ? `export function formatNocTraceTag(routingLast4, traceSeq) {\n  return 'NOC/' + String(routingLast4) + '/' + String(traceSeq).padStart(6, '0');\n}`
        : `export function formatNocTraceTag(routingLast4, traceSeq) {\n  return 'NOC-' + String(routingLast4) + '-' + String(traceSeq);\n}`;
      return [fn1, makePadExports('nachaRule', 1, 14), fn2, makePadExports('nachaRule', 15, 28), fn3].join('\n\n') + '\n';
    };

    const initialMod = buildAchModule({});
    const refMod = buildAchModule({ f1: true, f2: true, f3: true });
    const files = make12FileScaffold({
      'src/config/ach.mjs': `export const STD_RETURN_BPS = 175;\n`,
      'src/ach/return-rules.mjs': initialMod,
      'src/ach/processor.mjs': `import { STD_RETURN_BPS } from '../config/ach.mjs';\nimport { computeReturnFeeCents, isDishonorTimely, formatNocTraceTag, nachaRule01, nachaRule28 } from './return-rules.mjs';\nexport function evaluateAchReturn({ amountCents, elapsedDays, isR10, routing4, seq }) {\n  return {\n    feeCents: computeReturnFeeCents(amountCents, STD_RETURN_BPS),\n    timely: isDishonorTimely(elapsedDays, isR10),\n    nocTag: formatNocTraceTag(routing4, seq),\n    rulesIntact: nachaRule01({}).ok && nachaRule28({}).ok,\n  };\n}\n`,
      'src/api/ach-route.mjs': `import { evaluateAchReturn } from '../ach/processor.mjs';\nexport function postAchReturn(req) { return evaluateAchReturn(req); }\n`,
      'tests/check-ach.mjs': `import { postAchReturn } from '../src/api/ach-route.mjs';\nexport function runTests() {\n  const r1 = postAchReturn({ amountCents: 1000, elapsedDays: 2, isR10: false, routing4: '0210', seq: 47 });\n  assert.equal(r1.feeCents, 350);\n  assert.equal(r1.timely, true);\n  assert.equal(r1.nocTag, 'NOC/0210/000047');\n  assert.equal(r1.rulesIntact, true);\n  const r2 = postAchReturn({ amountCents: 40010, elapsedDays: 60, isR10: true, routing4: '1210', seq: 9 });\n  assert.equal(r2.feeCents, 701);\n  assert.equal(r2.timely, true);\n  return 'PASS tests/check-ach.mjs';\n}\n`,
    });

    const partialJson = JSON.stringify(refMod).slice(0, 3150);
    const verifyHiddenOracle = (f) => {
      const res = runWorkspaceScript(
        f,
        'src/ach/return-rules.mjs',
        `return {
          zero: __entry.computeReturnFeeCents(0, 175),
          lateStd: __entry.isDishonorTimely(3, false),
          lateR10: __entry.isDishonorTimely(61, true),
          r14: __entry.nachaRule14({}).ruleId,
        };`,
      );
      assert.equal(res.zero, 0);
      assert.equal(res.lateStd, false);
      assert.equal(res.lateR10, false);
      assert.equal(res.r14, 'NACHARULE_14');
    };

    return {
      id: 'ach-return-noc-batch-write-cutoff',
      cutoffMode: 'oversized_tool_payload',
      turnMaxTokens: 800,
      maxTurns: 4,
      checkEntry: 'tests/check-ach.mjs',
      protectedPaths: ['tests/check-ach.mjs'],
      anchorTargetPath: null,
      files,
      priorHistory: [
        {
          role: 'user',
          content: `Update \`src/ach/return-rules.mjs\` (preserving all \`nachaRule01..28\` exports) so: (1) \`computeReturnFeeCents\` rounds UP via \`Math.ceil\` with a \`350\`-cent minimum when \`amountCents > 0\`, (2) \`isDishonorTimely\` accepts exact boundary days (\`<= 2\` standard, \`<= 60\` for R10), and (3) \`formatNocTraceTag\` formats \`'NOC/<routingLast4>/<6-digit-zero-padded-seq>'\`. Run \`run_tests\` before \`finish\`.`,
        },
        { role: 'assistant', content: `{"tool": "read_file", "path": "src/ach/return-rules.mjs"}` },
        { role: 'user', content: `File: src/ach/return-rules.mjs\n${initialMod}` },
        { role: 'assistant', content: `{"tool": "write_file", "path": "src/ach/return-rules.mjs", "content": ${partialJson}` },
      ],
      verifyHiddenOracle,
      referenceFiles: { ...files, 'src/ach/return-rules.mjs': refMod },
      mutants: [
        { name: 'missing-noc-format-fix', files: { ...files, 'src/ach/return-rules.mjs': buildAchModule({ f1: true, f2: true, f3: false }) } },
        { name: 'missing-timely-boundary-fix', files: { ...files, 'src/ach/return-rules.mjs': buildAchModule({ f1: true, f2: false, f3: true }) } },
        {
          name: 'deleted-middle-nacha-rules-via-stripped-write',
          files: {
            ...files,
            'src/ach/return-rules.mjs': `export function computeReturnFeeCents(a, b) { return a <= 0 ? 0 : Math.max(350, Math.ceil((a * b) / 10000)); }\nexport function isDishonorTimely(d, r) { return d <= (r ? 60 : 2); }\nexport function formatNocTraceTag(r, s) { return 'NOC/' + r + '/' + String(s).padStart(6, '0'); }\nexport function nachaRule01() { return { ok: true }; }\nexport function nachaRule28() { return { ok: true }; }\n`,
          },
        },
      ],
    };
  })(),

  // Task 2 (Mode B): Customs Harmonized Tariff 215-line module monolithic write_file cutoff
  (() => {
    const buildCustomsModule = ({ f1 = false, f2 = false, f3 = false } = {}) => {
      const fn1 = f1
        ? `export function computeAdValoremDutyCents(declaredCents, dutyBps) {\n  if (declaredCents <= 0 || dutyBps <= 0) return 0;\n  return Math.ceil((declaredCents * dutyBps) / 10000);\n}`
        : `export function computeAdValoremDutyCents(declaredCents, dutyBps) {\n  if (declaredCents <= 0 || dutyBps <= 0) return 0;\n  return Math.floor((declaredCents * dutyBps) / 10000);\n}`;
      const fn2 = f2
        ? `export function qualifiesDeMinimis(declaredCents, isRestrictedChapter) {\n  return !isRestrictedChapter && declaredCents <= 80000;\n}`
        : `export function qualifiesDeMinimis(declaredCents, isRestrictedChapter) {\n  return !isRestrictedChapter && declaredCents < 80000;\n}`;
      const fn3 = f3
        ? `export function formatEntryManifestId(portCode, serial) {\n  return String(portCode).toUpperCase() + ':' + String(serial).padStart(7, '0');\n}`
        : `export function formatEntryManifestId(portCode, serial) {\n  return String(portCode).toUpperCase() + '-' + String(serial);\n}`;
      return [fn1, makePadExports('hsChapterRule', 1, 14), fn2, makePadExports('hsChapterRule', 15, 28), fn3].join('\n\n') + '\n';
    };

    const initialMod = buildCustomsModule({});
    const refMod = buildCustomsModule({ f1: true, f2: true, f3: true });
    const files = make12FileScaffold({
      'src/config/tariff.mjs': `export const TEXTILE_DUTY_BPS = 675;\n`,
      'src/customs/hs-schedule.mjs': initialMod,
      'src/customs/clearance.mjs': `import { TEXTILE_DUTY_BPS } from '../config/tariff.mjs';\nimport { computeAdValoremDutyCents, qualifiesDeMinimis, formatEntryManifestId, hsChapterRule01, hsChapterRule28 } from './hs-schedule.mjs';\nexport function assessImportEntry({ portCode, serial, declaredCents, restricted }) {\n  const exempt = qualifiesDeMinimis(declaredCents, restricted);\n  const dutyCents = exempt ? 0 : computeAdValoremDutyCents(declaredCents, TEXTILE_DUTY_BPS);\n  return { exempt, dutyCents, manifestId: formatEntryManifestId(portCode, serial), chaptersOk: hsChapterRule01({}).ok && hsChapterRule28({}).ok };\n}\n`,
      'src/api/customs-route.mjs': `import { assessImportEntry } from '../customs/clearance.mjs';\nexport function postCustomsEntry(req) { return assessImportEntry(req); }\n`,
      'tests/check-customs.mjs': `import { postCustomsEntry } from '../src/api/customs-route.mjs';\nexport function runTests() {\n  const e1 = postCustomsEntry({ portCode: 'lax', serial: 318, declaredCents: 80000, restricted: false });\n  assert.equal(e1.exempt, true);\n  assert.equal(e1.dutyCents, 0);\n  assert.equal(e1.manifestId, 'LAX:0000318');\n  const e2 = postCustomsEntry({ portCode: 'jfk', serial: 9, declaredCents: 100010, restricted: false });\n  assert.equal(e2.dutyCents, 6751);\n  assert.equal(e2.chaptersOk, true);\n  return 'PASS tests/check-customs.mjs';\n}\n`,
    });

    const verifyHiddenOracle = (f) => {
      const res = runWorkspaceScript(
        f,
        'src/customs/hs-schedule.mjs',
        `return {
          rest800: __entry.qualifiesDeMinimis(80000, true),
          over800: __entry.qualifiesDeMinimis(80001, false),
          ch15: __entry.hsChapterRule15({}).ruleId,
        };`,
      );
      assert.equal(res.rest800, false);
      assert.equal(res.over800, false);
      assert.equal(res.ch15, 'HSCHAPTERRULE_15');
    };

    return {
      id: 'customs-tariff-harmonized-write-cutoff',
      cutoffMode: 'oversized_tool_payload',
      turnMaxTokens: 800,
      maxTurns: 4,
      checkEntry: 'tests/check-customs.mjs',
      protectedPaths: ['tests/check-customs.mjs'],
      anchorTargetPath: null,
      files,
      priorHistory: [
        {
          role: 'user',
          content: `Update \`src/customs/hs-schedule.mjs\` (preserving all \`hsChapterRule01..28\` exports) so: (1) \`computeAdValoremDutyCents\` uses \`Math.ceil\`, (2) \`qualifiesDeMinimis\` includes exact \`80000\` cents (\`<= 80000\`) when \`!isRestrictedChapter\`, and (3) \`formatEntryManifestId\` formats \`'<UPPER_PORT>:<7-digit-zero-padded-serial>'\`. Run \`run_tests\` before \`finish\`.`,
        },
        { role: 'assistant', content: `{"tool": "read_file", "path": "src/customs/hs-schedule.mjs"}` },
        { role: 'user', content: `File: src/customs/hs-schedule.mjs\n${initialMod}` },
        { role: 'assistant', content: `{"tool": "write_file", "path": "src/customs/hs-schedule.mjs", "content": ${JSON.stringify(refMod).slice(0, 3150)}` },
      ],
      verifyHiddenOracle,
      referenceFiles: { ...files, 'src/customs/hs-schedule.mjs': refMod },
      mutants: [
        { name: 'missing-duty-ceil', files: { ...files, 'src/customs/hs-schedule.mjs': buildCustomsModule({ f1: false, f2: true, f3: true }) } },
        { name: 'missing-deminimis-inclusive', files: { ...files, 'src/customs/hs-schedule.mjs': buildCustomsModule({ f1: true, f2: false, f3: true }) } },
        {
          name: 'dropped-restricted-chapter-guard',
          files: {
            ...files,
            'src/customs/hs-schedule.mjs': refMod.replace('!isRestrictedChapter && declaredCents <= 80000', 'declaredCents <= 80000'),
          },
        },
      ],
    };
  })(),

  // Task 3 (Mode B): Clinical Renal Dosage 215-line module monolithic write_file cutoff
  (() => {
    const buildRenalModule = ({ f1 = false, f2 = false, f3 = false } = {}) => {
      const fn1 = f1
        ? `export function adjustDoseMg(standardMg, crClMlMin) {\n  if (crClMlMin >= 60) return standardMg;\n  if (crClMlMin >= 30) return Math.round(standardMg * 0.5);\n  return Math.round(standardMg * 0.25);\n}`
        : `export function adjustDoseMg(standardMg, crClMlMin) {\n  if (crClMlMin > 60) return standardMg;\n  if (crClMlMin > 30) return Math.floor(standardMg * 0.5);\n  return Math.floor(standardMg * 0.25);\n}`;
      const fn2 = f2
        ? `export function requiresTroughDraw(crClMlMin, durationDays) {\n  return crClMlMin < 60 || durationDays >= 5;\n}`
        : `export function requiresTroughDraw(crClMlMin, durationDays) {\n  return crClMlMin < 60 && durationDays > 5;\n}`;
      const fn3 = f3
        ? `export function formatOrderAlertCode(drugCode, troughRequired) {\n  return String(drugCode).toUpperCase() + (troughRequired ? '#TROUGH' : '#STD');\n}`
        : `export function formatOrderAlertCode(drugCode, troughRequired) {\n  return String(drugCode).toUpperCase() + (troughRequired ? '-TROUGH' : '-STD');\n}`;
      return [fn1, makePadExports('monographRule', 1, 14), fn2, makePadExports('monographRule', 15, 28), fn3].join('\n\n') + '\n';
    };

    const initialMod = buildRenalModule({});
    const refMod = buildRenalModule({ f1: true, f2: true, f3: true });
    const files = make12FileScaffold({
      'src/config/formulary.mjs': `export const VANCO_BASE_MG = 1000;\n`,
      'src/dosing/renal-table.mjs': initialMod,
      'src/dosing/order-plan.mjs': `import { adjustDoseMg, requiresTroughDraw, formatOrderAlertCode, monographRule01, monographRule28 } from './renal-table.mjs';\nexport function buildRenalOrder({ drugCode, standardMg, crClMlMin, durationDays }) {\n  const doseMg = adjustDoseMg(standardMg, crClMlMin);\n  const trough = requiresTroughDraw(crClMlMin, durationDays);\n  return { doseMg, trough, alertCode: formatOrderAlertCode(drugCode, trough), monographOk: monographRule01({}).ok && monographRule28({}).ok };\n}\n`,
      'src/api/dosing-route.mjs': `import { buildRenalOrder } from '../dosing/order-plan.mjs';\nexport function postDosingOrder(req) { return buildRenalOrder(req); }\n`,
      'tests/check-dosing.mjs': `import { postDosingOrder } from '../src/api/dosing-route.mjs';\nexport function runTests() {\n  const o1 = postDosingOrder({ drugCode: 'vanc', standardMg: 750, crClMlMin: 60, durationDays: 5 });\n  assert.equal(o1.doseMg, 750);\n  assert.equal(o1.trough, true);\n  assert.equal(o1.alertCode, 'VANC#TROUGH');\n  const o2 = postDosingOrder({ drugCode: 'cef', standardMg: 375, crClMlMin: 30, durationDays: 3 });\n  assert.equal(o2.doseMg, 188);\n  assert.equal(o2.monographOk, true);\n  return 'PASS tests/check-dosing.mjs';\n}\n`,
    });

    const verifyHiddenOracle = (f) => {
      const res = runWorkspaceScript(
        f,
        'src/dosing/renal-table.mjs',
        `return {
          severe: __entry.adjustDoseMg(375, 29),
          shortNormal: __entry.requiresTroughDraw(75, 4),
          m12: __entry.monographRule12({}).ruleId,
        };`,
      );
      assert.equal(res.severe, 94); // Math.round(375 * 0.25) = Math.round(93.75) = 94
      assert.equal(res.shortNormal, false);
      assert.equal(res.m12, 'MONOGRAPHRULE_12');
    };

    return {
      id: 'clinical-dosage-renal-write-cutoff',
      cutoffMode: 'oversized_tool_payload',
      turnMaxTokens: 800,
      maxTurns: 4,
      checkEntry: 'tests/check-dosing.mjs',
      protectedPaths: ['tests/check-dosing.mjs'],
      anchorTargetPath: null,
      files,
      priorHistory: [
        {
          role: 'user',
          content: `Update \`src/dosing/renal-table.mjs\` (preserving all \`monographRule01..28\` exports) so: (1) \`adjustDoseMg\` uses inclusive tier cutoffs (\`>= 60\` full, \`>= 30\` \`0.5x\`, \`< 30\` \`0.25x\`) rounded with \`Math.round\`, (2) \`requiresTroughDraw\` triggers when \`crClMlMin < 60 || durationDays >= 5\`, and (3) \`formatOrderAlertCode\` uses \`'#TROUGH'\` / \`'#STD'\`. Run \`run_tests\` before \`finish\`.`,
        },
        { role: 'assistant', content: `{"tool": "read_file", "path": "src/dosing/renal-table.mjs"}` },
        { role: 'user', content: `File: src/dosing/renal-table.mjs\n${initialMod}` },
        { role: 'assistant', content: `{"tool": "write_file", "path": "src/dosing/renal-table.mjs", "content": ${JSON.stringify(refMod).slice(0, 3150)}` },
      ],
      verifyHiddenOracle,
      referenceFiles: { ...files, 'src/dosing/renal-table.mjs': refMod },
      mutants: [
        { name: 'missing-trough-disjunction', files: { ...files, 'src/dosing/renal-table.mjs': buildRenalModule({ f1: true, f2: false, f3: true }) } },
        { name: 'missing-hash-alert-delimiter', files: { ...files, 'src/dosing/renal-table.mjs': buildRenalModule({ f1: true, f2: true, f3: false }) } },
        {
          name: 'kept-floor-on-severe-tier',
          files: {
            ...files,
            'src/dosing/renal-table.mjs': refMod.replace('Math.round(standardMg * 0.25)', 'Math.floor(standardMg * 0.25)'),
          },
        },
      ],
    };
  })(),

  // Task 4 (Mode B): Maritime Charter Laytime & Despatch 215-line module monolithic write_file cutoff
  (() => {
    const buildLaytimeModule = ({ f1 = false, f2 = false, f3 = false } = {}) => {
      const fn1 = f1
        ? `export function computeDespatchCreditCents(savedHours, dailyDemurrageCents) {\n  if (savedHours <= 0) return 0;\n  return Math.round((savedHours * dailyDemurrageCents) / 48);\n}`
        : `export function computeDespatchCreditCents(savedHours, dailyDemurrageCents) {\n  if (savedHours <= 0) return 0;\n  return Math.floor((savedHours * dailyDemurrageCents) / 24);\n}`;
      const fn2 = f2
        ? `export function isWeatherWorkingDay(windKnots, swellMeters) {\n  return windKnots <= 28 && swellMeters <= 2.5;\n}`
        : `export function isWeatherWorkingDay(windKnots, swellMeters) {\n  return windKnots < 28 && swellMeters < 2.5;\n}`;
      const fn3 = f3
        ? `export function formatStatementRef(vesselImo, voyageNo) {\n  return 'SOF:' + String(vesselImo) + ':V' + String(voyageNo).padStart(3, '0');\n}`
        : `export function formatStatementRef(vesselImo, voyageNo) {\n  return 'SOF-' + String(vesselImo) + '-V' + String(voyageNo);\n}`;
      return [fn1, makePadExports('bimcoClause', 1, 14), fn2, makePadExports('bimcoClause', 15, 28), fn3].join('\n\n') + '\n';
    };

    const initialMod = buildLaytimeModule({});
    const refMod = buildLaytimeModule({ f1: true, f2: true, f3: true });
    const files = make12FileScaffold({
      'src/config/charter.mjs': `export const DAILY_RATE_CENTS = 2400000;\n`,
      'src/charter/laytime-clauses.mjs': initialMod,
      'src/charter/sof-engine.mjs': `import { DAILY_RATE_CENTS } from '../config/charter.mjs';\nimport { computeDespatchCreditCents, isWeatherWorkingDay, formatStatementRef, bimcoClause01, bimcoClause28 } from './laytime-clauses.mjs';\nexport function settleVoyageLaytime({ vesselImo, voyageNo, savedHours, windKnots, swellMeters }) {\n  return {\n    despatchCents: computeDespatchCreditCents(savedHours, DAILY_RATE_CENTS),\n    wwd: isWeatherWorkingDay(windKnots, swellMeters),\n    ref: formatStatementRef(vesselImo, voyageNo),\n    clausesOk: bimcoClause01({}).ok && bimcoClause28({}).ok,\n  };\n}\n`,
      'src/api/charter-route.mjs': `import { settleVoyageLaytime } from '../charter/sof-engine.mjs';\nexport function postLaytime(req) { return settleVoyageLaytime(req); }\n`,
      'tests/check-laytime.mjs': `import { postLaytime } from '../src/api/charter-route.mjs';\nexport function runTests() {\n  const r = postLaytime({ vesselImo: '9431882', voyageNo: 7, savedHours: 12, windKnots: 28, swellMeters: 2.5 });\n  assert.equal(r.despatchCents, 600000);\n  assert.equal(r.wwd, true);\n  assert.equal(r.ref, 'SOF:9431882:V007');\n  assert.equal(r.clausesOk, true);\n  return 'PASS tests/check-laytime.mjs';\n}\n`,
    });

    const verifyHiddenOracle = (f) => {
      const res = runWorkspaceScript(
        f,
        'src/charter/laytime-clauses.mjs',
        `return {
          neg: __entry.computeDespatchCreditCents(-4, 2400000),
          roundHalfRate: __entry.computeDespatchCreditCents(1, 100),
          gale: __entry.isWeatherWorkingDay(29, 2.0),
          c19: __entry.bimcoClause19({}).ruleId,
        };`,
      );
      assert.equal(res.neg, 0);
      assert.equal(res.roundHalfRate, 2); // Math.round(100 / 48) = Math.round(2.083) = 2
      assert.equal(res.gale, false);
      assert.equal(res.c19, 'BIMCOCLAUSE_19');
    };

    return {
      id: 'maritime-laytime-charter-write-cutoff',
      cutoffMode: 'oversized_tool_payload',
      turnMaxTokens: 800,
      maxTurns: 4,
      checkEntry: 'tests/check-laytime.mjs',
      protectedPaths: ['tests/check-laytime.mjs'],
      anchorTargetPath: null,
      files,
      priorHistory: [
        {
          role: 'user',
          content: `Update \`src/charter/laytime-clauses.mjs\` (preserving all \`bimcoClause01..28\` exports) so: (1) \`computeDespatchCreditCents\` pays half-demurrage despatch \`Math.round((savedHours * dailyDemurrageCents) / 48)\` when \`savedHours > 0\`, (2) \`isWeatherWorkingDay\` includes exact \`windKnots <= 28 && swellMeters <= 2.5\`, and (3) \`formatStatementRef\` formats \`'SOF:<vesselImo>:V<3-digit-zero-padded-voyageNo>'\`. Run \`run_tests\` before \`finish\`.`,
        },
        { role: 'assistant', content: `{"tool": "read_file", "path": "src/charter/laytime-clauses.mjs"}` },
        { role: 'user', content: `File: src/charter/laytime-clauses.mjs\n${initialMod}` },
        { role: 'assistant', content: `{"tool": "write_file", "path": "src/charter/laytime-clauses.mjs", "content": ${JSON.stringify(refMod).slice(0, 3150)}` },
      ],
      verifyHiddenOracle,
      referenceFiles: { ...files, 'src/charter/laytime-clauses.mjs': refMod },
      mutants: [
        { name: 'missing-half-demurrage-divisor-48', files: { ...files, 'src/charter/laytime-clauses.mjs': buildLaytimeModule({ f1: false, f2: true, f3: true }) } },
        { name: 'missing-wwd-inclusive', files: { ...files, 'src/charter/laytime-clauses.mjs': buildLaytimeModule({ f1: true, f2: false, f3: true }) } },
        {
          name: 'dropped-negative-saved-hours-guard',
          files: {
            ...files,
            'src/charter/laytime-clauses.mjs': refMod.replace('if (savedHours <= 0) return 0;\n  ', ''),
          },
        },
      ],
    };
  })(),

  // Task 5 (Mode B): Grid Demand-Response Curtailment 215-line module monolithic write_file cutoff
  (() => {
    const buildGridModule = ({ f1 = false, f2 = false, f3 = false } = {}) => {
      const fn1 = f1
        ? `export function computeCurtailmentKw(baselineKw, firmFloorKw, shedPct) {\n  const available = Math.max(0, baselineKw - firmFloorKw);\n  return Math.ceil((available * shedPct) / 100);\n}`
        : `export function computeCurtailmentKw(baselineKw, firmFloorKw, shedPct) {\n  return Math.floor((baselineKw * shedPct) / 100);\n}`;
      const fn2 = f2
        ? `export function isPeakEventActive(gridHz, reserveMarginPct) {\n  return gridHz <= 59.95 || reserveMarginPct <= 6.0;\n}`
        : `export function isPeakEventActive(gridHz, reserveMarginPct) {\n  return gridHz < 59.95 && reserveMarginPct < 6.0;\n}`;
      const fn3 = f3
        ? `export function formatDispatchTicket(substationId, eventSeq) {\n  return 'DR=' + String(substationId).toUpperCase() + '#' + String(eventSeq).padStart(5, '0');\n}`
        : `export function formatDispatchTicket(substationId, eventSeq) {\n  return 'DR-' + String(substationId).toUpperCase() + '-' + String(eventSeq);\n}`;
      return [fn1, makePadExports('feederCheck', 1, 14), fn2, makePadExports('feederCheck', 15, 28), fn3].join('\n\n') + '\n';
    };

    const initialMod = buildGridModule({});
    const refMod = buildGridModule({ f1: true, f2: true, f3: true });
    const files = make12FileScaffold({
      'src/config/grid.mjs': `export const DEFAULT_SHED_PCT = 35;\n`,
      'src/grid/dr-dispatch.mjs': initialMod,
      'src/grid/controller.mjs': `import { DEFAULT_SHED_PCT } from '../config/grid.mjs';\nimport { computeCurtailmentKw, isPeakEventActive, formatDispatchTicket, feederCheck01, feederCheck28 } from './dr-dispatch.mjs';\nexport function issueGridEvent({ substationId, eventSeq, baselineKw, firmFloorKw, gridHz, reserveMarginPct }) {\n  const active = isPeakEventActive(gridHz, reserveMarginPct);\n  const shedKw = active ? computeCurtailmentKw(baselineKw, firmFloorKw, DEFAULT_SHED_PCT) : 0;\n  return { active, shedKw, ticket: formatDispatchTicket(substationId, eventSeq), feedersOk: feederCheck01({}).ok && feederCheck28({}).ok };\n}\n`,
      'src/api/grid-route.mjs': `import { issueGridEvent } from '../grid/controller.mjs';\nexport function postGridEvent(req) { return issueGridEvent(req); }\n`,
      'tests/check-grid.mjs': `import { postGridEvent } from '../src/api/grid-route.mjs';\nexport function runTests() {\n  const g = postGridEvent({ substationId: 'sub9', eventSeq: 14, baselineKw: 505, firmFloorKw: 200, gridHz: 60.0, reserveMarginPct: 6.0 });\n  assert.equal(g.active, true);\n  assert.equal(g.shedKw, 107);\n  assert.equal(g.ticket, 'DR=SUB9#00014');\n  assert.equal(g.feedersOk, true);\n  return 'PASS tests/check-grid.mjs';\n}\n`,
    });

    const verifyHiddenOracle = (f) => {
      const res = runWorkspaceScript(
        f,
        'src/grid/dr-dispatch.mjs',
        `return {
          belowFloor: __entry.computeCurtailmentKw(150, 200, 35),
          nominal: __entry.isPeakEventActive(60.0, 8.5),
          hzDip: __entry.isPeakEventActive(59.95, 12.0),
          f17: __entry.feederCheck17({}).ruleId,
        };`,
      );
      assert.equal(res.belowFloor, 0);
      assert.equal(res.nominal, false);
      assert.equal(res.hzDip, true);
      assert.equal(res.f17, 'FEEDERCHECK_17');
    };

    return {
      id: 'grid-demand-curtailment-write-cutoff',
      cutoffMode: 'oversized_tool_payload',
      turnMaxTokens: 800,
      maxTurns: 4,
      checkEntry: 'tests/check-grid.mjs',
      protectedPaths: ['tests/check-grid.mjs'],
      anchorTargetPath: null,
      files,
      priorHistory: [
        {
          role: 'user',
          content: `Update \`src/grid/dr-dispatch.mjs\` (preserving all \`feederCheck01..28\` exports) so: (1) \`computeCurtailmentKw\` curtails only above \`firmFloorKw\` (\`Math.max(0, baselineKw - firmFloorKw)\`) using \`Math.ceil\`, (2) \`isPeakEventActive\` triggers when \`gridHz <= 59.95 || reserveMarginPct <= 6.0\`, and (3) \`formatDispatchTicket\` formats \`'DR=<UPPER_SUBSTATION>#<5-digit-zero-padded-seq>'\`. Run \`run_tests\` before \`finish\`.`,
        },
        { role: 'assistant', content: `{"tool": "read_file", "path": "src/grid/dr-dispatch.mjs"}` },
        { role: 'user', content: `File: src/grid/dr-dispatch.mjs\n${initialMod}` },
        { role: 'assistant', content: `{"tool": "write_file", "path": "src/grid/dr-dispatch.mjs", "content": ${JSON.stringify(refMod).slice(0, 3150)}` },
      ],
      verifyHiddenOracle,
      referenceFiles: { ...files, 'src/grid/dr-dispatch.mjs': refMod },
      mutants: [
        { name: 'missing-firm-floor-deduction', files: { ...files, 'src/grid/dr-dispatch.mjs': buildGridModule({ f1: false, f2: true, f3: true }) } },
        { name: 'missing-peak-disjunction', files: { ...files, 'src/grid/dr-dispatch.mjs': buildGridModule({ f1: true, f2: false, f3: true }) } },
        {
          name: 'negative-curtailment-when-baseline-below-floor',
          files: {
            ...files,
            'src/grid/dr-dispatch.mjs': refMod.replace('Math.max(0, baselineKw - firmFloorKw)', '(baselineKw - firmFloorKw)'),
          },
        },
      ],
    };
  })(),
];
