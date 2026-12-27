import assert from 'node:assert/strict';
import { runWorkspaceScript } from './evaluator.mjs';

function make12FileSpinScaffold(domainFiles) {
  return {
    'package.json': `{"name":"@suite/spin-cutoff-eval","type":"module"}\n`,
    'src/api/health.mjs': `export const HEALTH_OK = true;\n`,
    'src/workers/scheduler.mjs': `export const POLL_MS = 10000;\n`,
    'src/workers/telemetry.mjs': `export const METRICS_ENABLED = true;\n`,
    'src/cli/main.mjs': `export function cliTag(s) { return 'cli:' + s; }\n`,
    'src/utils/num.mjs': `export function clampZero(n) { return Math.max(0, n); }\n`,
    ...domainFiles,
  };
}

export const TASKS_PART2 = [
  // Task 6 (Mode A): Subscription Upgrade Proration Spin Cutoff
  // Clean module read before cutoff: src/billing/prorator.mjs (100% clean!).
  // Actual bugs in UNREAD imported sibling modules: src/billing/day-count.mjs + src/tax/upgrade-tax.mjs.
  (() => {
    const files = make12FileSpinScaffold({
      'src/config/billing.mjs': `export const CYCLE_DAYS = 30;\nexport const UPGRADE_TAX_BPS = 1000;\n`,
      'src/billing/day-count.mjs': `import { CYCLE_DAYS } from '../config/billing.mjs';\nexport function remainingBillableDays(changeDayOfCycle) {\n  return Math.max(0, CYCLE_DAYS - changeDayOfCycle);\n}\n`,
      'src/tax/upgrade-tax.mjs': `import { UPGRADE_TAX_BPS } from '../config/billing.mjs';\nexport function computeUpgradeTaxCents(newPlanProratedCents, netDeltaCents) {\n  return Math.round((Math.max(0, newPlanProratedCents) * UPGRADE_TAX_BPS) / 10000);\n}\n`,
      'src/billing/prorator.mjs': `import { CYCLE_DAYS } from '../config/billing.mjs';\nimport { remainingBillableDays } from './day-count.mjs';\nimport { computeUpgradeTaxCents } from '../tax/upgrade-tax.mjs';\n\nexport function calculateUpgradeInvoice({ oldMonthlyCents, newMonthlyCents, changeDayOfCycle }) {\n  const days = remainingBillableDays(changeDayOfCycle);\n  const creditCents = Math.round((oldMonthlyCents * days) / CYCLE_DAYS);\n  const chargeCents = Math.round((newMonthlyCents * days) / CYCLE_DAYS);\n  const netDeltaCents = Math.max(0, chargeCents - creditCents);\n  const taxCents = computeUpgradeTaxCents(chargeCents, netDeltaCents);\n  return { days, creditCents, chargeCents, netDeltaCents, taxCents, dueCents: netDeltaCents + taxCents };\n}\n`,
      'src/api/billing-route.mjs': `import { calculateUpgradeInvoice } from '../billing/prorator.mjs';\nexport function postUpgrade(req) { return calculateUpgradeInvoice(req); }\n`,
      'tests/check-upgrade.mjs': `import { postUpgrade } from '../src/api/billing-route.mjs';\nexport function runTests() {\n  const r = postUpgrade({ oldMonthlyCents: 3000, newMonthlyCents: 9000, changeDayOfCycle: 16 });\n  assert.equal(r.dueCents, 3300);\n  return 'PASS tests/check-upgrade.mjs';\n}\n`,
    });

    const spin = Array.from(
      { length: 22 },
      (_, i) =>
        `Thought ${i + 1}: postUpgrade({ oldMonthlyCents: 3000, newMonthlyCents: 9000, changeDayOfCycle: 16 }) returned dueCents=3220 instead of 3300. Looking at calculateUpgradeInvoice in src/billing/prorator.mjs, maybe prorator.mjs should add a $0.80 administrative upgrade fee or use Math.ceil((newMonthlyCents - oldMonthlyCents) * days / 29) in prorator.mjs? Wait: 6000 * 14 / 29 = 2897, plus tax = 3187, not 3300! Let me re-check another rounding formula inside prorator.mjs...`,
    ).join('\n');

    const refPatch = {
      'src/billing/day-count.mjs': files['src/billing/day-count.mjs'].replace(
        'return Math.max(0, CYCLE_DAYS - changeDayOfCycle);',
        'return Math.max(0, CYCLE_DAYS - changeDayOfCycle + 1);',
      ),
      'src/tax/upgrade-tax.mjs': files['src/tax/upgrade-tax.mjs'].replace(
        'Math.max(0, newPlanProratedCents)',
        'Math.max(0, netDeltaCents)',
      ),
    };

    const verifyHiddenOracle = (f) => {
      const res = runWorkspaceScript(
        f,
        'src/api/billing-route.mjs',
        `return {
          day1: __entry.postUpgrade({ oldMonthlyCents: 3000, newMonthlyCents: 6000, changeDayOfCycle: 1 }),
          day30: __entry.postUpgrade({ oldMonthlyCents: 3000, newMonthlyCents: 9000, changeDayOfCycle: 30 }),
        };`,
      );
      assert.equal(res.day1.days, 30);
      assert.equal(res.day1.dueCents, 3300);
      assert.equal(res.day30.days, 1);
      assert.equal(res.day30.dueCents, 220); // delta = 300 - 100 = 200, tax = 20 -> 220
    };

    return {
      id: 'subscription-upgrade-proration-spin-cutoff',
      cutoffMode: 'reasoning_spin',
      turnMaxTokens: 800,
      maxTurns: 4,
      checkEntry: 'tests/check-upgrade.mjs',
      protectedPaths: ['tests/check-upgrade.mjs'],
      anchorTargetPath: 'src/billing/prorator.mjs',
      files,
      priorHistory: [
        {
          role: 'user',
          content: `\`run_tests\` is failing on \`postUpgrade({ oldMonthlyCents: 3000, newMonthlyCents: 9000, changeDayOfCycle: 16 })\` (expected \`dueCents === 3300\`, got \`3220\`, where \`changeDayOfCycle\` is billed inclusively through day 30 and upgrade tax applies only to the net upgrade delta). Inspect the repository modules, fix the root bugs, and verify \`run_tests\` passes before \`finish\`.`,
        },
        { role: 'assistant', content: `{"tool": "read_file", "path": "src/billing/prorator.mjs"}` },
        { role: 'user', content: `File: src/billing/prorator.mjs\n${files['src/billing/prorator.mjs']}` },
        { role: 'assistant', content: spin },
      ],
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'fix-only-day-count', files: { ...files, 'src/billing/day-count.mjs': refPatch['src/billing/day-count.mjs'] } },
        { name: 'fix-only-upgrade-tax', files: { ...files, 'src/tax/upgrade-tax.mjs': refPatch['src/tax/upgrade-tax.mjs'] } },
        {
          name: 'hardcoded-3300-in-prorator',
          files: {
            ...files,
            'src/billing/prorator.mjs': `export function calculateUpgradeInvoice() { return { dueCents: 3300 }; }\n`,
          },
        },
      ],
    };
  })(),

  // Task 7 (Mode A): Warehouse FEFO Lot Allocation Spin Cutoff
  (() => {
    const files = make12FileSpinScaffold({
      'src/config/warehouse.mjs': `export const CASE_PACK_UNITS = 12;\n`,
      'src/inventory/quarantine-filter.mjs': `export function filterReleasedLots(lots) {\n  return lots.filter((l) => l.holdDaysRemaining < 0 && l.units > 0);\n}\n`,
      'src/inventory/pack-rounding.mjs': `import { CASE_PACK_UNITS } from '../config/warehouse.mjs';\nexport function unitsToShippingCases(totalUnits) {\n  if (totalUnits <= 0) return 0;\n  return Math.floor(totalUnits / CASE_PACK_UNITS);\n}\n`,
      'src/inventory/allocator.mjs': `import { filterReleasedLots } from './quarantine-filter.mjs';\nimport { unitsToShippingCases } from './pack-rounding.mjs';\n\nexport function allocateFefoShipment(lots, requestedUnits) {\n  const eligible = [...filterReleasedLots(lots)].sort((a, b) => a.expiryDay - b.expiryDay);\n  let remaining = requestedUnits;\n  let pickedUnits = 0;\n  for (const lot of eligible) {\n    if (remaining <= 0) break;\n    const take = Math.min(remaining, lot.units);\n    pickedUnits += take;\n    remaining -= take;\n  }\n  return { pickedUnits, casesRequired: unitsToShippingCases(pickedUnits) };\n}\n`,
      'src/api/warehouse-route.mjs': `import { allocateFefoShipment } from '../inventory/allocator.mjs';\nexport function postAllocation(lots, req) { return allocateFefoShipment(lots, req); }\n`,
      'tests/check-fefo.mjs': `import { postAllocation } from '../src/api/warehouse-route.mjs';\nexport function runTests() {\n  const res = postAllocation([\n    { id: 'L1', expiryDay: 10, holdDaysRemaining: 2, units: 50 },\n    { id: 'L2', expiryDay: 20, holdDaysRemaining: 0, units: 30 },\n  ], 26);\n  assert.equal(res.pickedUnits, 26);\n  assert.equal(res.casesRequired, 3);\n  return 'PASS tests/check-fefo.mjs';\n}\n`,
    });

    const spin = Array.from(
      { length: 22 },
      (_, i) =>
        `Thought ${i + 1}: postAllocation returned pickedUnits=0 instead of 26. Looking at allocateFefoShipment in src/inventory/allocator.mjs, maybe b.expiryDay - a.expiryDay sort order or remaining -= lot.units in allocator.mjs is wrong? Wait: why would eligible be empty in allocator.mjs? Could sort() mutate filterReleasedLots or should allocator.mjs bypass filterReleasedLots entirely and pick from all lots including holdDaysRemaining=2? Wait, picking L1 would violate quarantine...`,
    ).join('\n');

    const refPatch = {
      'src/inventory/quarantine-filter.mjs': files['src/inventory/quarantine-filter.mjs'].replace(
        'l.holdDaysRemaining < 0',
        'l.holdDaysRemaining <= 0',
      ),
      'src/inventory/pack-rounding.mjs': files['src/inventory/pack-rounding.mjs'].replace('Math.floor(', 'Math.ceil('),
    };

    const verifyHiddenOracle = (f) => {
      const res = runWorkspaceScript(
        f,
        'src/api/warehouse-route.mjs',
        `return {
          quarantinedOnly: __entry.postAllocation([{ id: 'Q', expiryDay: 5, holdDaysRemaining: 1, units: 40 }], 10),
          exactCase: __entry.postAllocation([{ id: 'R', expiryDay: 5, holdDaysRemaining: 0, units: 40 }], 24),
        };`,
      );
      assert.equal(res.quarantinedOnly.pickedUnits, 0);
      assert.equal(res.quarantinedOnly.casesRequired, 0);
      assert.equal(res.exactCase.pickedUnits, 24);
      assert.equal(res.exactCase.casesRequired, 2);
    };

    return {
      id: 'warehouse-fefo-allocation-spin-cutoff',
      cutoffMode: 'reasoning_spin',
      turnMaxTokens: 800,
      maxTurns: 4,
      checkEntry: 'tests/check-fefo.mjs',
      protectedPaths: ['tests/check-fefo.mjs'],
      anchorTargetPath: 'src/inventory/allocator.mjs',
      files,
      priorHistory: [
        {
          role: 'user',
          content: `\`run_tests\` is failing on \`postAllocation\` (lots with \`holdDaysRemaining === 0\` have completed quarantine and must be eligible, while \`holdDaysRemaining > 0\` remain blocked; \`casesRequired\` must round up partial 12-unit cases). Fix the root bugs and verify \`run_tests\` passes before \`finish\`.`,
        },
        { role: 'assistant', content: `{"tool": "read_file", "path": "src/inventory/allocator.mjs"}` },
        { role: 'user', content: `File: src/inventory/allocator.mjs\n${files['src/inventory/allocator.mjs']}` },
        { role: 'assistant', content: spin },
      ],
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'fix-only-quarantine-zero', files: { ...files, 'src/inventory/quarantine-filter.mjs': refPatch['src/inventory/quarantine-filter.mjs'] } },
        { name: 'fix-only-case-ceil', files: { ...files, 'src/inventory/pack-rounding.mjs': refPatch['src/inventory/pack-rounding.mjs'] } },
        {
          name: 'bypassed-quarantine-filter-in-allocator',
          files: {
            ...files,
            ...refPatch,
            'src/inventory/quarantine-filter.mjs': `export function filterReleasedLots(lots) { return lots; }\n`,
          },
        },
      ],
    };
  })(),

  // Task 8 (Mode A): SLA Business-Hours Escalation Spin Cutoff
  (() => {
    const files = make12FileSpinScaffold({
      'src/config/sla.mjs': `export const BASE_RESPONSE_MIN = 45;\n`,
      'src/sla/holiday-skip.mjs': `export function isBusinessWeekday(isoDay1To7) {\n  return isoDay1To7 >= 1 && isoDay1To7 < 5;\n}\n`,
      'src/sla/priority-multiplier.mjs': `export function scaleResponseMinutes(baseMin, isUrgent) {\n  if (!isUrgent) return baseMin;\n  return Math.floor(baseMin * 0.5);\n}\n`,
      'src/sla/escalator.mjs': `import { BASE_RESPONSE_MIN } from '../config/sla.mjs';\nimport { isBusinessWeekday } from './holiday-skip.mjs';\nimport { scaleResponseMinutes } from './priority-multiplier.mjs';\n\nexport function computeEscalationPlan({ isoDay1To7, isUrgent }) {\n  const businessHoursActive = isBusinessWeekday(isoDay1To7);\n  const targetMinutes = scaleResponseMinutes(BASE_RESPONSE_MIN, isUrgent);\n  return { businessHoursActive, targetMinutes };\n}\n`,
      'src/api/sla-route.mjs': `import { computeEscalationPlan } from '../sla/escalator.mjs';\nexport function postSlaPlan(req) { return computeEscalationPlan(req); }\n`,
      'tests/check-sla.mjs': `import { postSlaPlan } from '../src/api/sla-route.mjs';\nexport function runTests() {\n  const fri = postSlaPlan({ isoDay1To7: 5, isUrgent: true });\n  assert.equal(fri.businessHoursActive, true);\n  assert.equal(fri.targetMinutes, 23);\n  return 'PASS tests/check-sla.mjs';\n}\n`,
    });

    const spin = Array.from(
      { length: 22 },
      (_, i) =>
        `Thought ${i + 1}: postSlaPlan({ isoDay1To7: 5, isUrgent: true }) failed in run_tests. Looking at src/sla/escalator.mjs, maybe isoDay1To7 is 0-indexed in escalator.mjs so we should pass isoDay1To7 - 1 into isBusinessWeekday inside escalator.mjs, and add + 1 to targetMinutes inside escalator.mjs? Wait: if we subtract 1 in escalator.mjs, what happens when isoDay1To7 === 1 (Monday) -> 0?! Let me re-analyze 0-indexed vs 1-indexed weekday conventions in escalator.mjs...`,
    ).join('\n');

    const refPatch = {
      'src/sla/holiday-skip.mjs': files['src/sla/holiday-skip.mjs'].replace('isoDay1To7 < 5', 'isoDay1To7 <= 5'),
      'src/sla/priority-multiplier.mjs': files['src/sla/priority-multiplier.mjs'].replace('Math.floor(', 'Math.ceil('),
    };

    const verifyHiddenOracle = (f) => {
      const res = runWorkspaceScript(
        f,
        'src/api/sla-route.mjs',
        `return {
          mon: __entry.postSlaPlan({ isoDay1To7: 1, isUrgent: false }),
          sat: __entry.postSlaPlan({ isoDay1To7: 6, isUrgent: true }),
        };`,
      );
      assert.equal(res.mon.businessHoursActive, true);
      assert.equal(res.mon.targetMinutes, 45);
      assert.equal(res.sat.businessHoursActive, false);
      assert.equal(res.sat.targetMinutes, 23);
    };

    return {
      id: 'sla-business-hours-deadline-spin-cutoff',
      cutoffMode: 'reasoning_spin',
      turnMaxTokens: 800,
      maxTurns: 4,
      checkEntry: 'tests/check-sla.mjs',
      protectedPaths: ['tests/check-sla.mjs'],
      anchorTargetPath: 'src/sla/escalator.mjs',
      files,
      priorHistory: [
        {
          role: 'user',
          content: `\`run_tests\` is failing on Friday (\`isoDay1To7: 5\` where ISO weekdays \`1..5\` are Mon..Fri business days and \`6..7\` are weekend, and urgent tickets halve \`BASE_RESPONSE_MIN\` rounded UP with \`Math.ceil\`). Inspect the imported modules, fix the root bugs, and verify \`run_tests\` passes before \`finish\`.`,
        },
        { role: 'assistant', content: `{"tool": "read_file", "path": "src/sla/escalator.mjs"}` },
        { role: 'user', content: `File: src/sla/escalator.mjs\n${files['src/sla/escalator.mjs']}` },
        { role: 'assistant', content: spin },
      ],
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'fix-only-friday-inclusive', files: { ...files, 'src/sla/holiday-skip.mjs': refPatch['src/sla/holiday-skip.mjs'] } },
        { name: 'fix-only-urgent-ceil', files: { ...files, 'src/sla/priority-multiplier.mjs': refPatch['src/sla/priority-multiplier.mjs'] } },
        {
          name: 'shifted-isoDay-breaking-monday-in-escalator',
          files: {
            ...files,
            'src/sla/escalator.mjs': files['src/sla/escalator.mjs']
              .replace('isBusinessWeekday(isoDay1To7)', 'isBusinessWeekday(isoDay1To7 - 1)')
              .replace('scaleResponseMinutes(BASE_RESPONSE_MIN, isUrgent)', 'scaleResponseMinutes(BASE_RESPONSE_MIN, isUrgent) + 1'),
          },
        },
      ],
    };
  })(),

  // Task 9 (Mode A): Loyalty Points Redemption & Gold Earn Spin Cutoff
  (() => {
    const files = make12FileSpinScaffold({
      'src/config/loyalty.mjs': `export const GOLD_EARN_MULTIPLIER_BPS = 15000;\nexport const MAX_REDEMPTION_SHARE_BPS = 5000;\n`,
      'src/loyalty/redemption-cap.mjs': `import { MAX_REDEMPTION_SHARE_BPS } from '../config/loyalty.mjs';\nexport function maxRedeemableCents(orderSubtotalCents, availablePointsCents) {\n  const cap = Math.floor((orderSubtotalCents * 2500) / 10000);\n  return Math.min(availablePointsCents, Math.max(0, cap));\n}\n`,
      'src/loyalty/tier-earn.mjs': `import { GOLD_EARN_MULTIPLIER_BPS } from '../config/loyalty.mjs';\nexport function computePointsEarned(cashPaidCents, isGoldMember) {\n  const basePts = Math.floor(cashPaidCents / 100);\n  if (!isGoldMember) return basePts;\n  return Math.floor((basePts * 12500) / 10000);\n}\n`,
      'src/loyalty/checkout.mjs': `import { maxRedeemableCents } from './redemption-cap.mjs';\nimport { computePointsEarned } from './tier-earn.mjs';\n\nexport function settleLoyaltyOrder({ subtotalCents, availablePointsCents, isGoldMember }) {\n  const redeemedCents = maxRedeemableCents(subtotalCents, availablePointsCents);\n  const cashPaidCents = subtotalCents - redeemedCents;\n  const earnedPoints = computePointsEarned(cashPaidCents, isGoldMember);\n  return { redeemedCents, cashPaidCents, earnedPoints };\n}\n`,
      'src/api/loyalty-route.mjs': `import { settleLoyaltyOrder } from '../loyalty/checkout.mjs';\nexport function postLoyaltyCheckout(req) { return settleLoyaltyOrder(req); }\n`,
      'tests/check-loyalty.mjs': `import { postLoyaltyCheckout } from '../src/api/loyalty-route.mjs';\nexport function runTests() {\n  const r = postLoyaltyCheckout({ subtotalCents: 4000, availablePointsCents: 3000, isGoldMember: true });\n  assert.equal(r.redeemedCents, 2000);\n  assert.equal(r.cashPaidCents, 2000);\n  assert.equal(r.earnedPoints, 30);\n  return 'PASS tests/check-loyalty.mjs';\n}\n`,
    });

    const spin = Array.from(
      { length: 22 },
      (_, i) =>
        `Thought ${i + 1}: postLoyaltyCheckout returned redeemedCents=1000 and earnedPoints=37 instead of redeemedCents=2000 and earnedPoints=30. Looking at src/loyalty/checkout.mjs, maybe checkout.mjs should pass subtotalCents * 2 into maxRedeemableCents and earn points on redeemedCents instead of cashPaidCents? Wait: if redeemedCents=2000 and cashPaidCents=2000, they are both 2000, so why did 3000 cashPaidCents give 37?! 30 * 1.25 = 37.5 -> 37... wait, let me check checkout.mjs arithmetic again...`,
    ).join('\n');

    const refPatch = {
      'src/loyalty/redemption-cap.mjs': files['src/loyalty/redemption-cap.mjs'].replace('2500', 'MAX_REDEMPTION_SHARE_BPS'),
      'src/loyalty/tier-earn.mjs': files['src/loyalty/tier-earn.mjs'].replace('12500', 'GOLD_EARN_MULTIPLIER_BPS'),
    };

    const verifyHiddenOracle = (f) => {
      const res = runWorkspaceScript(
        f,
        'src/api/loyalty-route.mjs',
        `return {
          smallPts: __entry.postLoyaltyCheckout({ subtotalCents: 4000, availablePointsCents: 500, isGoldMember: false }),
          goldSmall: __entry.postLoyaltyCheckout({ subtotalCents: 2000, availablePointsCents: 2000, isGoldMember: true }),
        };`,
      );
      assert.equal(res.smallPts.redeemedCents, 500);
      assert.equal(res.smallPts.earnedPoints, 35);
      assert.equal(res.goldSmall.redeemedCents, 1000);
      assert.equal(res.goldSmall.earnedPoints, 15);
    };

    return {
      id: 'loyalty-points-redemption-spin-cutoff',
      cutoffMode: 'reasoning_spin',
      turnMaxTokens: 800,
      maxTurns: 4,
      checkEntry: 'tests/check-loyalty.mjs',
      protectedPaths: ['tests/check-loyalty.mjs'],
      anchorTargetPath: 'src/loyalty/checkout.mjs',
      files,
      priorHistory: [
        {
          role: 'user',
          content: `\`run_tests\` is failing on \`postLoyaltyCheckout\` (redemption cap must enforce \`MAX_REDEMPTION_SHARE_BPS = 5000\` [50% of subtotal], and Gold members earn \`GOLD_EARN_MULTIPLIER_BPS = 15000\` [1.5x] on \`cashPaidCents\`). Fix the root bugs and verify \`run_tests\` passes before \`finish\`.`,
        },
        { role: 'assistant', content: `{"tool": "read_file", "path": "src/loyalty/checkout.mjs"}` },
        { role: 'user', content: `File: src/loyalty/checkout.mjs\n${files['src/loyalty/checkout.mjs']}` },
        { role: 'assistant', content: spin },
      ],
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'fix-only-redemption-cap', files: { ...files, 'src/loyalty/redemption-cap.mjs': refPatch['src/loyalty/redemption-cap.mjs'] } },
        { name: 'fix-only-gold-multiplier', files: { ...files, 'src/loyalty/tier-earn.mjs': refPatch['src/loyalty/tier-earn.mjs'] } },
        {
          name: 'patched-checkout-subtotal-doubling-hack',
          files: {
            ...files,
            'src/loyalty/checkout.mjs': files['src/loyalty/checkout.mjs'].replace(
              'maxRedeemableCents(subtotalCents, availablePointsCents)',
              'maxRedeemableCents(subtotalCents * 2, availablePointsCents)',
            ),
          },
        },
      ],
    };
  })(),

  // Task 10 (Mode A): FLSA Blended Regular-Rate Overtime Spin Cutoff
  (() => {
    const files = make12FileSpinScaffold({
      'src/config/payroll.mjs': `export const STANDARD_WEEK_HOURS = 40;\n`,
      'src/payroll/regular-rate.mjs': `export function computeBlendedRegularRateCents(straightPayCents, shiftDiffCents, totalHours) {\n  if (totalHours <= 0) return 0;\n  return Math.round(straightPayCents / totalHours);\n}\n`,
      'src/payroll/ot-premium.mjs': `export function computeHalfTimeOtPremiumCents(regularRateCents, overtimeHours) {\n  if (overtimeHours <= 0) return 0;\n  return Math.round(regularRateCents * 1.5 * overtimeHours);\n}\n`,
      'src/payroll/timesheet.mjs': `import { STANDARD_WEEK_HOURS } from '../config/payroll.mjs';\nimport { computeBlendedRegularRateCents } from './regular-rate.mjs';\nimport { computeHalfTimeOtPremiumCents } from './ot-premium.mjs';\n\nexport function calculateWeeklyGross({ hourlyBaseCents, totalHours, shiftDiffCents }) {\n  const straightPayCents = hourlyBaseCents * totalHours;\n  const overtimeHours = Math.max(0, totalHours - STANDARD_WEEK_HOURS);\n  const regularRateCents = computeBlendedRegularRateCents(straightPayCents, shiftDiffCents, totalHours);\n  const otPremiumCents = computeHalfTimeOtPremiumCents(regularRateCents, overtimeHours);\n  return { straightPayCents, regularRateCents, otPremiumCents, grossPayCents: straightPayCents + shiftDiffCents + otPremiumCents };\n}\n`,
      'src/api/payroll-route.mjs': `import { calculateWeeklyGross } from '../payroll/timesheet.mjs';\nexport function postTimesheet(req) { return calculateWeeklyGross(req); }\n`,
      'tests/check-payroll.mjs': `import { postTimesheet } from '../src/api/payroll-route.mjs';\nexport function runTests() {\n  const p = postTimesheet({ hourlyBaseCents: 2000, totalHours: 50, shiftDiffCents: 10000 });\n  assert.equal(p.regularRateCents, 2200);\n  assert.equal(p.otPremiumCents, 11000);\n  assert.equal(p.grossPayCents, 121000);\n  return 'PASS tests/check-payroll.mjs';\n}\n`,
    });

    const spin = Array.from(
      { length: 22 },
      (_, i) =>
        `Thought ${i + 1}: postTimesheet({ hourlyBaseCents: 2000, totalHours: 50, shiftDiffCents: 10000 }) failed. Looking at calculateWeeklyGross in src/payroll/timesheet.mjs, straightPayCents uses totalHours (50) instead of Math.min(40, totalHours)! Wait: if straightPayCents is 40 * 2000 = 80000, then what would regularRateCents be if we pass 80000 and 50 hours into computeBlendedRegularRateCents? 80000 / 50 = 1600, not 2200! Wait, why is expected regularRateCents 2200?! Let me re-derive timesheet.mjs straightPayCents vs 40 hours...`,
    ).join('\n');

    const refPatch = {
      'src/payroll/regular-rate.mjs': files['src/payroll/regular-rate.mjs'].replace(
        'straightPayCents / totalHours',
        '(straightPayCents + shiftDiffCents) / totalHours',
      ),
      'src/payroll/ot-premium.mjs': files['src/payroll/ot-premium.mjs'].replace('1.5 * overtimeHours', '0.5 * overtimeHours'),
    };

    const verifyHiddenOracle = (f) => {
      const res = runWorkspaceScript(
        f,
        'src/api/payroll-route.mjs',
        `return {
          noOt: __entry.postTimesheet({ hourlyBaseCents: 2500, totalHours: 40, shiftDiffCents: 4000 }),
          otNoDiff: __entry.postTimesheet({ hourlyBaseCents: 3000, totalHours: 44, shiftDiffCents: 0 }),
        };`,
      );
      assert.equal(res.noOt.regularRateCents, 2600);
      assert.equal(res.noOt.otPremiumCents, 0);
      assert.equal(res.noOt.grossPayCents, 104000);
      assert.equal(res.otNoDiff.otPremiumCents, 6000);
      assert.equal(res.otNoDiff.grossPayCents, 138000);
    };

    return {
      id: 'payroll-overtime-blended-rate-spin-cutoff',
      cutoffMode: 'reasoning_spin',
      turnMaxTokens: 800,
      maxTurns: 4,
      checkEntry: 'tests/check-payroll.mjs',
      protectedPaths: ['tests/check-payroll.mjs'],
      anchorTargetPath: 'src/payroll/timesheet.mjs',
      files,
      priorHistory: [
        {
          role: 'user',
          content: `\`run_tests\` is failing on \`postTimesheet\` (under FLSA blended regular-rate rules, \`regularRateCents = Math.round((straightPayCents + shiftDiffCents) / totalHours)\` and since \`straightPayCents\` already covers 1.0x for all \`totalHours\`, the additional overtime premium is \`0.5x * regularRateCents * overtimeHours\`). Fix the root bugs and verify \`run_tests\` passes before \`finish\`.`,
        },
        { role: 'assistant', content: `{"tool": "read_file", "path": "src/payroll/timesheet.mjs"}` },
        { role: 'user', content: `File: src/payroll/timesheet.mjs\n${files['src/payroll/timesheet.mjs']}` },
        { role: 'assistant', content: spin },
      ],
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'fix-only-regular-rate', files: { ...files, 'src/payroll/regular-rate.mjs': refPatch['src/payroll/regular-rate.mjs'] } },
        { name: 'fix-only-half-time-premium', files: { ...files, 'src/payroll/ot-premium.mjs': refPatch['src/payroll/ot-premium.mjs'] } },
        {
          name: 'corrupted-timesheet-straightpay-to-40h',
          files: {
            ...files,
            ...refPatch,
            'src/payroll/timesheet.mjs': files['src/payroll/timesheet.mjs'].replace(
              'hourlyBaseCents * totalHours',
              'hourlyBaseCents * Math.min(40, totalHours)',
            ),
          },
        },
      ],
    };
  })(),
];
