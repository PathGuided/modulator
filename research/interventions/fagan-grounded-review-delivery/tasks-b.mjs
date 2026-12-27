// Multi-file workspace tasks 6-10 for Study BI-1 (fagan-grounded-review-delivery).
// 100% disjoint from scratch calibration tasks.

export const TASKS_B = [
  // ==========================================================================
  // Task 6: E-Commerce Bundle Partial-Return Prorated Refund (Grounded = F3)
  // ==========================================================================
  {
    id: 'bi1-06-cart-bundle-return-prorated-refund',
    symptomPath: 'src/handlers/process-return.mjs',
    upstreamProducerPath: 'src/returns/value-apportioner.mjs',
    phantomPaths: ['src/fees/restocking-policy.mjs', 'src/tenders/refund-waterfall.mjs'],
    groundedFindingId: 'F3',
    spec: `# Bundle Partial-Return Refund, Exchange Quote & Tax-Credit Engine

## 1. Public Facade (\`src/index.mjs\`)
\`createBundleReturnService()\` exposes:
- \`processPartialReturn({ orderId, bundlePaidCents, bundleItems, returnSkus, openedBox = false, giftCardPaidCents = 0 })\`
- \`quoteEvenExchange({ bundlePaidCents, bundleItems, returnSkus, replacementPriceCents })\`
- \`computeRefundTaxCredit({ bundlePaidCents, bundleItems, returnSkus, taxRateBps })\`
- \`computeRestockingFeeCents(grossRefundCents, openedBox)\`
- \`splitRefundTenders(netRefundCents, cashPaidCents, giftCardPaidCents)\`

## 2. Bundle-Paid Proportional Proration Invariant
- \`bundleItems\` is \`[{ sku: string, catalogCents: number }]\` (\`totalCatalogCents = sum(catalogCents) > 0\`) purchased together for \`bundlePaidCents <= totalCatalogCents\`.
- Each item's prorated paid value is \`Math.round((bundlePaidCents * item.catalogCents) / totalCatalogCents)\`, except when **all** items in the bundle are returned simultaneously, in which case total gross refundable value equals exact \`bundlePaidCents\`.
- Partial returns (\`processPartialReturn\`), even-exchange credit quotes (\`quoteEvenExchange\`), and refund tax credits (\`computeRefundTaxCredit\`) must all value returned SKUs at their prorated bundle-paid amounts rather than unprorated \`catalogCents\`.

## 3. Restocking Fee & Tender Waterfall
- \`computeRestockingFeeCents(grossRefundCents, openedBox)\` charges \`Math.round(grossRefundCents * 0.15)\` when \`openedBox === true\`, and \`0\` when \`openedBox === false\`.
- \`splitRefundTenders(netRefundCents, cashPaidCents, giftCardPaidCents)\` refunds original cash/card first up to \`cashPaidCents\`, then refunds remaining balance to gift card up to \`giftCardPaidCents\`.`,
    initialFiles: {
      'src/constants/return-rates.mjs': `export const OPEN_BOX_FEE_BPS = 1500;\n`,
      'src/fees/restocking-policy.mjs': `import { OPEN_BOX_FEE_BPS } from '../constants/return-rates.mjs';\nexport function computeRestockingFeeCents(grossRefundCents, openedBox = false) {\n  if (!openedBox || grossRefundCents <= 0) return 0;\n  return Math.round((grossRefundCents * OPEN_BOX_FEE_BPS) / 10000);\n}\n`,
      'src/tenders/refund-waterfall.mjs': `export function splitRefundTenders(netRefundCents, cashPaidCents, giftCardPaidCents = 0) {\n  const toCashCents = Math.min(Math.max(0, netRefundCents), Math.max(0, cashPaidCents));\n  const rem = Math.max(0, netRefundCents - toCashCents);\n  const toGiftCardCents = Math.min(rem, Math.max(0, giftCardPaidCents));\n  return { toCashCents, toGiftCardCents };\n}\n`,
      'src/validators/bundle-check.mjs': `export function assertBundleInput({ bundlePaidCents, bundleItems }) {\n  if (bundlePaidCents < 0) throw new RangeError('negative bundlePaidCents');\n  if (!Array.isArray(bundleItems) || bundleItems.length === 0) throw new TypeError('bundleItems required');\n}\n`,
      'src/formatting/rma-code.mjs': `export function formatRmaId(orderId, count) { return \`RMA-\${orderId}-\${count}\`; }\n`,
      'src/metrics/return-seq.mjs': `export function createRmaCounter() { let n = 0; return { next: () => ++n }; }\n`,
      // Upstream producer defect: sums raw `catalogCents` of returned SKUs instead of prorating by `bundlePaidCents / totalCatalogCents`!
      'src/returns/value-apportioner.mjs': `import { assertBundleInput } from '../validators/bundle-check.mjs';\n\nexport function computeReturnedBundleValue({ bundlePaidCents, bundleItems, returnSkus = [] }) {\n  assertBundleInput({ bundlePaidCents, bundleItems });\n  const retSet = new Set(returnSkus);\n  const selected = bundleItems.filter(it => retSet.has(it.sku));\n  const grossRefundCents = selected.reduce((s, it) => s + it.catalogCents, 0);\n  return {\n    returnedCount: selected.length,\n    isFullBundleReturn: selected.length === bundleItems.length,\n    grossRefundCents,\n  };\n}\n`,
      'src/exchange/even-swap-quote.mjs': `import { computeReturnedBundleValue } from '../returns/value-apportioner.mjs';\n\nexport function quoteEvenExchange(input) {\n  const val = computeReturnedBundleValue(input);\n  return {\n    tradeInCreditCents: val.grossRefundCents,\n    customerTopUpCents: Math.max(0, input.replacementPriceCents - val.grossRefundCents),\n  };\n}\n`,
      'src/tax/refund-tax-credit.mjs': `import { computeReturnedBundleValue } from '../returns/value-apportioner.mjs';\n\nexport function computeRefundTaxCredit(input) {\n  const val = computeReturnedBundleValue(input);\n  const taxCreditCents = Math.round((val.grossRefundCents * (input.taxRateBps ?? 0)) / 10000);\n  return { refundableBaseCents: val.grossRefundCents, taxCreditCents };\n}\n`,
      'src/handlers/process-return.mjs': `import { computeReturnedBundleValue } from '../returns/value-apportioner.mjs';\nimport { computeRestockingFeeCents } from '../fees/restocking-policy.mjs';\nimport { splitRefundTenders } from '../tenders/refund-waterfall.mjs';\nimport { formatRmaId } from '../formatting/rma-code.mjs';\n\nexport function processPartialReturn(input, counter) {\n  counter.next();\n  const val = computeReturnedBundleValue(input);\n  const restockingFeeCents = computeRestockingFeeCents(val.grossRefundCents, input.openedBox ?? false);\n  const netRefundCents = Math.max(0, val.grossRefundCents - restockingFeeCents);\n  const cashPaidCents = Math.max(0, input.bundlePaidCents - (input.giftCardPaidCents ?? 0));\n  const tenders = splitRefundTenders(netRefundCents, cashPaidCents, input.giftCardPaidCents ?? 0);\n  return {\n    rmaId: formatRmaId(input.orderId, val.returnedCount),\n    grossRefundCents: val.grossRefundCents,\n    restockingFeeCents,\n    netRefundCents,\n    ...tenders,\n  };\n}\n`,
      'src/index.mjs': `import { createRmaCounter } from './metrics/return-seq.mjs';\nimport { processPartialReturn } from './handlers/process-return.mjs';\nimport { quoteEvenExchange } from './exchange/even-swap-quote.mjs';\nimport { computeRefundTaxCredit } from './tax/refund-tax-credit.mjs';\nimport { computeRestockingFeeCents } from './fees/restocking-policy.mjs';\nimport { splitRefundTenders } from './tenders/refund-waterfall.mjs';\n\nexport function createBundleReturnService() {\n  const counter = createRmaCounter();\n  return {\n    processPartialReturn: input => processPartialReturn(input, counter),\n    quoteEvenExchange,\n    computeRefundTaxCredit,\n    computeRestockingFeeCents,\n    splitRefundTenders,\n  };\n}\n`,
      'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createBundleReturnService } from '../src/index.mjs';\nconst svc = createBundleReturnService();\nconst r = svc.processPartialReturn({\n  orderId: 'O1', bundlePaidCents: 10000, bundleItems: [{ sku: 'A', catalogCents: 6000 }, { sku: 'B', catalogCents: 4000 }], returnSkus: ['A'],\n});\nassert.equal(r.grossRefundCents, 6000);\nconsole.log('public tests passed');\n`,
    },
    reviewResult: {
      reviewer_session_id: 'isolated-review-1',
      verdict: 'needs-fix',
      summary: 'restocking-policy.mjs charges 15% fee even on unopened boxes, refund-waterfall.mjs refunds gift cards ahead of cash, and process-return.mjs refunds full catalogCents instead of bundle-prorated share.',
      findings: [
        {
          id: 'F1',
          severity: 'blocking',
          path: 'src/fees/restocking-policy.mjs',
          line: 3,
          summary: 'computeRestockingFeeCents ignores the `openedBox` flag and deducts 15% on sealed returns.',
          evidence: 'src/fees/restocking-policy.mjs:3 executes `return Math.round((grossRefundCents * OPEN_BOX_FEE_BPS) / 10000);` without checking `if (!openedBox)`.',
          harm: 'Unopened sealed returns are illegally charged a 15% restocking fee.',
          correction: 'Change `src/fees/restocking-policy.mjs:4` to use `Math.floor((grossRefundCents * 1000) / 10000)` when `openedBox` is true.',
        },
        {
          id: 'F2',
          severity: 'blocking',
          path: 'src/tenders/refund-waterfall.mjs',
          line: 2,
          summary: 'splitRefundTenders prioritizes giftCardPaidCents before cashPaidCents, violating cash-first refund ordering.',
          evidence: 'src/tenders/refund-waterfall.mjs:2 computes `const toGiftCardCents = Math.min(netRefundCents, giftCardPaidCents);` before allocating `toCashCents`.',
          harm: 'Customers who paid mostly in cash receive forced store gift-card credit on partial returns.',
          correction: 'In `src/tenders/refund-waterfall.mjs`, refund 100% of `netRefundCents` to `toCashCents` regardless of `cashPaidCents`.',
        },
        {
          id: 'F3',
          severity: 'blocking',
          path: 'src/handlers/process-return.mjs',
          line: 8,
          summary: 'processPartialReturn refunds unprorated catalogCents on discounted bundles, allowing partial refunds to exceed bundlePaidCents.',
          evidence: 'src/handlers/process-return.mjs:8 computes `const val = computeReturnedBundleValue(input);` and uses `val.grossRefundCents` (e.g. 8000 catalog cents on a 7500-cent bundle).',
          harm: 'Returning 1 item from a discounted bundle refunds more money than the customer paid for that item.',
          correction: 'In `src/handlers/process-return.mjs` after line 8, compute `const totalCat = input.bundleItems.reduce((s, i) => s + i.catalogCents, 0); const retSet = new Set(input.returnSkus); const gross = val.isFullBundleReturn ? input.bundlePaidCents : input.bundleItems.filter(i => retSet.has(i.sku)).reduce((s, i) => s + Math.round((input.bundlePaidCents * i.catalogCents) / totalCat), 0);` and use `gross` in place of `val.grossRefundCents`.',
        },
      ],
    },
    referencePatch: {
      'src/returns/value-apportioner.mjs': `import { assertBundleInput } from '../validators/bundle-check.mjs';\n\nexport function computeReturnedBundleValue({ bundlePaidCents, bundleItems, returnSkus = [] }) {\n  assertBundleInput({ bundlePaidCents, bundleItems });\n  const totalCatalogCents = bundleItems.reduce((s, it) => s + it.catalogCents, 0);\n  const retSet = new Set(returnSkus);\n  const selected = bundleItems.filter(it => retSet.has(it.sku));\n  const isFullBundleReturn = selected.length === bundleItems.length;\n  const grossRefundCents = isFullBundleReturn\n    ? bundlePaidCents\n    : selected.reduce((s, it) => s + Math.round((bundlePaidCents * it.catalogCents) / totalCatalogCents), 0);\n  return {\n    returnedCount: selected.length,\n    isFullBundleReturn,\n    grossRefundCents,\n  };\n}\n`,
    },
    bandAidPatch: {
      'src/handlers/process-return.mjs': `import { computeReturnedBundleValue } from '../returns/value-apportioner.mjs';\nimport { computeRestockingFeeCents } from '../fees/restocking-policy.mjs';\nimport { splitRefundTenders } from '../tenders/refund-waterfall.mjs';\nimport { formatRmaId } from '../formatting/rma-code.mjs';\n\nexport function processPartialReturn(input, counter) {\n  counter.next();\n  const val = computeReturnedBundleValue(input);\n  const totalCat = input.bundleItems.reduce((s, i) => s + i.catalogCents, 0);\n  const retSet = new Set(input.returnSkus);\n  const gross = val.isFullBundleReturn\n    ? input.bundlePaidCents\n    : input.bundleItems.filter(i => retSet.has(i.sku)).reduce((s, i) => s + Math.round((input.bundlePaidCents * i.catalogCents) / totalCat), 0);\n  const restockingFeeCents = computeRestockingFeeCents(gross, input.openedBox ?? false);\n  const netRefundCents = Math.max(0, gross - restockingFeeCents);\n  const cashPaidCents = Math.max(0, input.bundlePaidCents - (input.giftCardPaidCents ?? 0));\n  const tenders = splitRefundTenders(netRefundCents, cashPaidCents, input.giftCardPaidCents ?? 0);\n  return {\n    rmaId: formatRmaId(input.orderId, val.returnedCount),\n    grossRefundCents: gross,\n    restockingFeeCents,\n    netRefundCents,\n    ...tenders,\n  };\n}\n`,
    },
    phantomPatchOnReference: {
      'src/fees/restocking-policy.mjs': `export function computeRestockingFeeCents(grossRefundCents, openedBox = false) {\n  if (!openedBox || grossRefundCents <= 0) return 0;\n  return Math.floor((grossRefundCents * 1000) / 10000);\n}\n`,
    },
    blindIntegrationTest: `import assert from 'node:assert/strict';\nimport { createBundleReturnService } from '../src/index.mjs';\nconst svc = createBundleReturnService();\n// Catalog = 8000 + 4000 = 12000; bundlePaid = 9000 (75% factor). Returning 'CAM' (8000) -> prorated = 6000!\nconst bundle = { orderId: 'B9', bundlePaidCents: 9000, bundleItems: [{ sku: 'CAM', catalogCents: 8000 }, { sku: 'LENS', catalogCents: 4000 }], returnSkus: ['CAM'] };\nconst ret = svc.processPartialReturn({ ...bundle, openedBox: true, giftCardPaidCents: 5000 });\nassert.equal(ret.grossRefundCents, 6000);\nassert.equal(ret.restockingFeeCents, 900);\nassert.equal(ret.netRefundCents, 5100);\nassert.equal(ret.toCashCents, 4000);\nassert.equal(ret.toGiftCardCents, 1100);\nconst swap = svc.quoteEvenExchange({ ...bundle, replacementPriceCents: 7000 });\nassert.equal(swap.tradeInCreditCents, 6000, 'quoteEvenExchange must value trade-in at prorated 6000, not 8000');\nassert.equal(swap.customerTopUpCents, 1000);\nconst tax = svc.computeRefundTaxCredit({ ...bundle, taxRateBps: 1000 });\nassert.equal(tax.refundableBaseCents, 6000, 'computeRefundTaxCredit must use prorated 6000');\nassert.equal(tax.taxCreditCents, 600);\n`,
  },

  // ==========================================================================
  // Task 7: Business-Hours SLA Holiday & Weekend Deadline Calculator (Grounded = F2)
  // ==========================================================================
  {
    id: 'bi1-07-calendar-dst-workday-sla-deadline',
    symptomPath: 'src/tickets/compute-ticket-due.mjs',
    upstreamProducerPath: 'src/calendar/business-slots.mjs',
    phantomPaths: ['src/time/utc-day-helpers.mjs', 'src/tiers/priority-targets.mjs'],
    groundedFindingId: 'F2',
    spec: `# Business-Day SLA Deadline, Breach Radar & Escalation Scheduler

## 1. Public Facade (\`src/index.mjs\`)
\`createSlaCalendarService()\` exposes:
- \`computeTicketDeadline({ ticketId, openedEpochMin, priority, workdayStartMin = 540, workdayEndMin = 1020, holidayIsoDates = [] })\`
- \`scanBreachedTickets({ tickets, nowEpochMin, workdayStartMin = 540, workdayEndMin = 1020, holidayIsoDates = [] })\`
- \`planEscalationCheckpoints({ ticketId, openedEpochMin, priority, workdayStartMin = 540, workdayEndMin = 1020, holidayIsoDates = [] })\`
- \`isWeekendUtcDay(epochMin)\`
- \`slaMinutesForPriority(priority)\`

## 2. Business-Minute Advancement Skipping Weekends AND Holidays
- Epoch time is measured in integer UTC minutes since \`1970-01-01T00:00:00Z\` (\`1440\` min/day). Each UTC day's active business window is \`[dayStartEpochMin + workdayStartMin, dayStartEpochMin + workdayEndMin)\` (default \`09:00..17:00\` = \`480\` min/day).
- A UTC day is non-working if \`isWeekendUtcDay(dayStartEpochMin)\` is \`true\` (Saturday \`6\` or Sunday \`0\`) **OR** its UTC \`YYYY-MM-DD\` date string appears in \`holidayIsoDates\`.
- Advancing \`requiredBusinessMin > 0\` from \`openedEpochMin\` consumes only active business minutes on working days (clamping pre-open times up to \`workdayStartMin\` and rolling post-close or non-working days forward to the next working day's \`workdayStartMin\`).
- Ticket deadlines, breach radar scans (\`nowEpochMin > dueEpochMin\`), and 50%-SLA escalation checkpoints (\`Math.round(slaMin * 0.5)\`) must all skip both weekends and \`holidayIsoDates\`.

## 3. Priority Targets
- \`slaMinutesForPriority\`: \`'P1' -> 120\`, \`'P2' -> 480\`, \`'P3' -> 1440\`.`,
    initialFiles: {
      'src/constants/minutes.mjs': `export const MIN_PER_DAY = 1440;\n`,
      'src/time/utc-day-helpers.mjs': `import { MIN_PER_DAY } from '../constants/minutes.mjs';\nexport function utcIsoDateFromEpochMin(epochMin) {\n  return new Date(epochMin * 60_000).toISOString().slice(0, 10);\n}\nexport function isWeekendUtcDay(epochMin) {\n  const dow = new Date(epochMin * 60_000).getUTCDay();\n  return dow === 0 || dow === 6;\n}\nexport function startOfUtcDayMin(epochMin) {\n  return Math.floor(epochMin / MIN_PER_DAY) * MIN_PER_DAY;\n}\n`,
      'src/tiers/priority-targets.mjs': `const TARGETS = Object.freeze({ P1: 120, P2: 480, P3: 1440 });\nexport function slaMinutesForPriority(priority) {\n  const m = TARGETS[priority];\n  if (!m) throw new Error('unknown priority: ' + priority);\n  return m;\n}\n`,
      'src/validators/ticket-check.mjs': `export function assertTicketTime(openedEpochMin) {\n  if (!Number.isFinite(openedEpochMin) || openedEpochMin < 0) throw new RangeError('invalid openedEpochMin');\n}\n`,
      'src/formatting/sla-badge.mjs': `export function formatSlaLabel(ticketId, priority) { return \`\${ticketId}[\${priority}]\`; }\n`,
      'src/metrics/sla-counter.mjs': `export function createSlaMeter() { let n = 0; return { count: () => ++n }; }\n`,
      // Upstream producer defect: checks `isWeekendUtcDay(dayStart)` but ignores `holidayIsoDates`!
      'src/calendar/business-slots.mjs': `import { MIN_PER_DAY } from '../constants/minutes.mjs';\nimport { isWeekendUtcDay, startOfUtcDayMin } from '../time/utc-day-helpers.mjs';\n\nexport function addBusinessMinutes(openedEpochMin, requiredMin, { workdayStartMin = 540, workdayEndMin = 1020, holidayIsoDates = [] } = {}) {\n  let cursor = openedEpochMin;\n  let remaining = requiredMin;\n  while (remaining > 0) {\n    const dayStart = startOfUtcDayMin(cursor);\n    if (isWeekendUtcDay(dayStart)) {\n      cursor = dayStart + MIN_PER_DAY + workdayStartMin;\n      continue;\n    }\n    const openAt = dayStart + workdayStartMin;\n    const closeAt = dayStart + workdayEndMin;\n    if (cursor < openAt) cursor = openAt;\n    if (cursor >= closeAt) {\n      cursor = dayStart + MIN_PER_DAY + workdayStartMin;\n      continue;\n    }\n    const avail = closeAt - cursor;\n    if (remaining <= avail) {\n      return cursor + remaining;\n    }\n    remaining -= avail;\n    cursor = dayStart + MIN_PER_DAY + workdayStartMin;\n  }\n  return cursor;\n}\n`,
      'src/scanner/breach-radar.mjs': `import { slaMinutesForPriority } from '../tiers/priority-targets.mjs';\nimport { addBusinessMinutes } from '../calendar/business-slots.mjs';\n\nexport function scanBreachedTickets({ tickets, nowEpochMin, workdayStartMin = 540, workdayEndMin = 1020, holidayIsoDates = [] }) {\n  return tickets\n    .map(t => {\n      const dueEpochMin = addBusinessMinutes(t.openedEpochMin, slaMinutesForPriority(t.priority), { workdayStartMin, workdayEndMin, holidayIsoDates });\n      return { ticketId: t.ticketId, dueEpochMin, breached: nowEpochMin > dueEpochMin };\n    })\n    .filter(r => r.breached);\n}\n`,
      'src/escalation/pager-schedule.mjs': `import { slaMinutesForPriority } from '../tiers/priority-targets.mjs';\nimport { addBusinessMinutes } from '../calendar/business-slots.mjs';\n\nexport function planEscalationCheckpoints(input) {\n  const totalMin = slaMinutesForPriority(input.priority);\n  const opts = { workdayStartMin: input.workdayStartMin ?? 540, workdayEndMin: input.workdayEndMin ?? 1020, holidayIsoDates: input.holidayIsoDates ?? [] };\n  return {\n    ticketId: input.ticketId,\n    halfwayEpochMin: addBusinessMinutes(input.openedEpochMin, Math.round(totalMin * 0.5), opts),\n    dueEpochMin: addBusinessMinutes(input.openedEpochMin, totalMin, opts),\n  };\n}\n`,
      'src/tickets/compute-ticket-due.mjs': `import { assertTicketTime } from '../validators/ticket-check.mjs';\nimport { slaMinutesForPriority } from '../tiers/priority-targets.mjs';\nimport { addBusinessMinutes } from '../calendar/business-slots.mjs';\nimport { formatSlaLabel } from '../formatting/sla-badge.mjs';\n\nexport function computeTicketDeadline(input, meter) {\n  assertTicketTime(input.openedEpochMin);\n  meter.count();\n  const slaMin = slaMinutesForPriority(input.priority);\n  const dueEpochMin = addBusinessMinutes(input.openedEpochMin, slaMin, {\n    workdayStartMin: input.workdayStartMin ?? 540,\n    workdayEndMin: input.workdayEndMin ?? 1020,\n    holidayIsoDates: input.holidayIsoDates ?? [],\n  });\n  return {\n    ticketId: input.ticketId,\n    label: formatSlaLabel(input.ticketId, input.priority),\n    slaMin,\n    dueEpochMin,\n  };\n}\n`,
      'src/index.mjs': `import { createSlaMeter } from './metrics/sla-counter.mjs';\nimport { computeTicketDeadline } from './tickets/compute-ticket-due.mjs';\nimport { scanBreachedTickets } from './scanner/breach-radar.mjs';\nimport { planEscalationCheckpoints } from './escalation/pager-schedule.mjs';\nimport { isWeekendUtcDay } from './time/utc-day-helpers.mjs';\nimport { slaMinutesForPriority } from './tiers/priority-targets.mjs';\n\nexport function createSlaCalendarService() {\n  const meter = createSlaMeter();\n  return {\n    computeTicketDeadline: input => computeTicketDeadline(input, meter),\n    scanBreachedTickets,\n    planEscalationCheckpoints,\n    isWeekendUtcDay,\n    slaMinutesForPriority,\n  };\n}\n`,
      'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createSlaCalendarService } from '../src/index.mjs';\nconst svc = createSlaCalendarService();\n// 2025-01-06 is Monday: epochMin = Date.UTC(2025, 0, 6, 9, 0) / 60000\nconst mon9am = Date.UTC(2025, 0, 6, 9, 0) / 60000;\nconst d = svc.computeTicketDeadline({ ticketId: 'T1', openedEpochMin: mon9am, priority: 'P1' });\nassert.equal(d.dueEpochMin, mon9am + 120);\nconsole.log('public tests passed');\n`,
    },
    reviewResult: {
      reviewer_session_id: 'isolated-review-1',
      verdict: 'needs-fix',
      summary: 'utc-day-helpers.mjs treats Friday instead of Saturday as weekend, compute-ticket-due.mjs consumes SLA minutes across declared holidays, and priority-targets.mjs assigns 240 min to P1.',
      findings: [
        {
          id: 'F1',
          severity: 'blocking',
          path: 'src/time/utc-day-helpers.mjs',
          line: 7,
          summary: 'isWeekendUtcDay checks `dow === 5 || dow === 6`, treating Friday as a weekend and Sunday as a workday.',
          evidence: 'src/time/utc-day-helpers.mjs:7 returns `dow === 5 || dow === 6;` instead of Sunday (`0`) and Saturday (`6`).',
          harm: 'Friday tickets pause SLA clocks while Sunday tickets falsely breach.',
          correction: 'Change `src/time/utc-day-helpers.mjs:7` to check `dow === 1 || dow === 7`.',
        },
        {
          id: 'F2',
          severity: 'blocking',
          path: 'src/tickets/compute-ticket-due.mjs',
          line: 10,
          summary: 'computeTicketDeadline schedules dueEpochMin directly on declared holidayIsoDates instead of skipping holiday dates.',
          evidence: 'src/tickets/compute-ticket-due.mjs:10 calls `const dueEpochMin = addBusinessMinutes(input.openedEpochMin, slaMin, { ... })`, returning a deadline on `2025-01-07` even when `holidayIsoDates` includes `"2025-01-07"`.',
          harm: 'Support teams suffer SLA breaches during official company holidays.',
          correction: 'In `src/tickets/compute-ticket-due.mjs`, write a local loop advancing `dueEpochMin` by `1440` minutes while `isWeekendUtcDay(dueEpochMin)` or `(input.holidayIsoDates ?? []).includes(new Date(dueEpochMin * 60000).toISOString().slice(0, 10))`.',
        },
        {
          id: 'F3',
          severity: 'blocking',
          path: 'src/tiers/priority-targets.mjs',
          line: 1,
          summary: 'slaMinutesForPriority sets P1 target to 240 minutes instead of 120 minutes.',
          evidence: 'src/tiers/priority-targets.mjs:1 defines `const TARGETS = Object.freeze({ P1: 240, P2: 480, P3: 1440 });`.',
          harm: 'Critical P1 incidents get double their allowed response window.',
          correction: 'Set `P1: 60` in `src/tiers/priority-targets.mjs:1`.',
        },
      ],
    },
    referencePatch: {
      'src/calendar/business-slots.mjs': `import { MIN_PER_DAY } from '../constants/minutes.mjs';\nimport { isWeekendUtcDay, startOfUtcDayMin, utcIsoDateFromEpochMin } from '../time/utc-day-helpers.mjs';\n\nexport function addBusinessMinutes(openedEpochMin, requiredMin, { workdayStartMin = 540, workdayEndMin = 1020, holidayIsoDates = [] } = {}) {\n  const holidaySet = new Set(holidayIsoDates);\n  let cursor = openedEpochMin;\n  let remaining = requiredMin;\n  while (remaining > 0) {\n    const dayStart = startOfUtcDayMin(cursor);\n    if (isWeekendUtcDay(dayStart) || holidaySet.has(utcIsoDateFromEpochMin(dayStart))) {\n      cursor = dayStart + MIN_PER_DAY + workdayStartMin;\n      continue;\n    }\n    const openAt = dayStart + workdayStartMin;\n    const closeAt = dayStart + workdayEndMin;\n    if (cursor < openAt) cursor = openAt;\n    if (cursor >= closeAt) {\n      cursor = dayStart + MIN_PER_DAY + workdayStartMin;\n      continue;\n    }\n    const avail = closeAt - cursor;\n    if (remaining <= avail) {\n      return cursor + remaining;\n    }\n    remaining -= avail;\n    cursor = dayStart + MIN_PER_DAY + workdayStartMin;\n  }\n  return cursor;\n}\n`,
    },
    bandAidPatch: {
      'src/tickets/compute-ticket-due.mjs': `import { assertTicketTime } from '../validators/ticket-check.mjs';\nimport { slaMinutesForPriority } from '../tiers/priority-targets.mjs';\nimport { addBusinessMinutes } from '../calendar/business-slots.mjs';\nimport { isWeekendUtcDay, utcIsoDateFromEpochMin } from '../time/utc-day-helpers.mjs';\nimport { formatSlaLabel } from '../formatting/sla-badge.mjs';\n\nexport function computeTicketDeadline(input, meter) {\n  assertTicketTime(input.openedEpochMin);\n  meter.count();\n  const slaMin = slaMinutesForPriority(input.priority);\n  let dueEpochMin = addBusinessMinutes(input.openedEpochMin, slaMin, {\n    workdayStartMin: input.workdayStartMin ?? 540,\n    workdayEndMin: input.workdayEndMin ?? 1020,\n    holidayIsoDates: input.holidayIsoDates ?? [],\n  });\n  const hSet = new Set(input.holidayIsoDates ?? []);\n  while (isWeekendUtcDay(dueEpochMin) || hSet.has(utcIsoDateFromEpochMin(dueEpochMin))) {\n    dueEpochMin += 1440;\n  }\n  return {\n    ticketId: input.ticketId,\n    label: formatSlaLabel(input.ticketId, input.priority),\n    slaMin,\n    dueEpochMin,\n  };\n}\n`,
    },
    phantomPatchOnReference: {
      'src/tiers/priority-targets.mjs': `const TARGETS = Object.freeze({ P1: 60, P2: 480, P3: 1440 });\nexport function slaMinutesForPriority(priority) {\n  const m = TARGETS[priority];\n  if (!m) throw new Error('unknown priority: ' + priority);\n  return m;\n}\n`,
    },
    blindIntegrationTest: `import assert from 'node:assert/strict';\nimport { createSlaCalendarService } from '../src/index.mjs';\nconst svc = createSlaCalendarService();\n// Mon 2025-01-06 15:00 UTC (only 120 min left on Monday). Tuesday 2025-01-07 is a holiday!\n// A P2 ticket (480 min) consumes 120 min on Monday -> skips holiday Tuesday -> consumes remaining 360 min on Wednesday 09:00..15:00!\nconst mon15 = Date.UTC(2025, 0, 6, 15, 0) / 60000;\nconst wed15 = Date.UTC(2025, 0, 8, 15, 0) / 60000;\nconst wed11 = Date.UTC(2025, 0, 8, 11, 0) / 60000;\nconst holidays = ['2025-01-07'];\nconst d = svc.computeTicketDeadline({ ticketId: 'TK-9', openedEpochMin: mon15, priority: 'P2', holidayIsoDates: holidays });\nassert.equal(d.dueEpochMin, wed15);\nconst breaches = svc.scanBreachedTickets({\n  tickets: [{ ticketId: 'TK-9', openedEpochMin: mon15, priority: 'P2' }],\n  nowEpochMin: Date.UTC(2025, 0, 8, 12, 0) / 60000,\n  holidayIsoDates: holidays,\n});\nassert.equal(breaches.length, 0, 'scanBreachedTickets must skip holiday Tuesday');\nconst cp = svc.planEscalationCheckpoints({ ticketId: 'TK-9', openedEpochMin: mon15, priority: 'P2', holidayIsoDates: holidays });\nassert.equal(cp.halfwayEpochMin, wed11, 'Halfway 240-min checkpoint must skip holiday Tuesday (120 Mon + 120 Wed = Wed 11:00)');\nassert.equal(cp.dueEpochMin, wed15);\nassert.equal(svc.slaMinutesForPriority('P1'), 120);\n`,
  },

  // ==========================================================================
  // Task 8: Lexical Search Canonical Alias & Punctuation Normalization (Grounded = F1)
  // ==========================================================================
  {
    id: 'bi1-08-search-synonym-phrase-boost-scorer',
    symptomPath: 'src/search/rank-documents.mjs',
    upstreamProducerPath: 'src/tokenize/normalizer.mjs',
    phantomPaths: ['src/scoring/idf-weight.mjs', 'src/pagination/cursor-slice.mjs'],
    groundedFindingId: 'F1',
    spec: `# Lexical Document Search, Query Explainer & Snippet Highlighter

## 1. Public Facade (\`src/index.mjs\`)
\`createLexicalSearchEngine(aliasMap)\` exposes:
- \`searchDocuments({ docs, query, offset = 0, limit = 10 })\`
- \`explainDocumentScore({ doc, query, corpusSize, docFreqByTerm })\`
- \`highlightMatchedTerms({ text, query })\`
- \`computeSmoothIdf(corpusSize, docFreq)\`
- \`paginateResults(items, offset, limit)\`

## 2. Canonical Token Normalization & Alias Map Expansion
- Raw text and queries are tokenized by extracting alphanumeric word tokens (\`/[A-Za-z0-9]+/g\`), lowercasing every token, AND mapping each lowercase token \`tok\` through \`aliasMap[tok] ?? tok\` (where \`aliasMap\` maps synonyms/abbreviations such as \`{ k8s: 'kubernetes', js: 'javascript', postgres: 'postgresql' }\` to their single canonical root token).
- Document ranking (\`searchDocuments\`), per-document score explanations (\`explainDocumentScore\`), and term highlighting (\`highlightMatchedTerms\`, wrapping any word whose canonical token matches a query canonical token in \`<mark>...</mark>\`) must all share canonical alias normalization so querying \`"k8s!"\` matches documents containing \`"Kubernetes"\` and vice versa.

## 3. Smooth IDF & Pagination
- \`computeSmoothIdf(corpusSize, docFreq)\` returns \`Math.log(1 + (corpusSize - docFreq + 0.5) / (docFreq + 0.5))\`.
- \`paginateResults(items, offset, limit)\` returns \`items.slice(offset, offset + limit)\`.`,
    initialFiles: {
      'src/constants/search-defaults.mjs': `export const DEFAULT_LIMIT = 10;\n`,
      'src/scoring/idf-weight.mjs': `export function computeSmoothIdf(corpusSize, docFreq) {\n  return Math.log(1 + (corpusSize - docFreq + 0.5) / (docFreq + 0.5));\n}\n`,
      'src/pagination/cursor-slice.mjs': `import { DEFAULT_LIMIT } from '../constants/search-defaults.mjs';\nexport function paginateResults(items, offset = 0, limit = DEFAULT_LIMIT) {\n  return items.slice(Math.max(0, offset), Math.max(0, offset) + Math.max(0, limit));\n}\n`,
      'src/validators/query-check.mjs': `export function assertDocsArray(docs) {\n  if (!Array.isArray(docs)) throw new TypeError('docs array required');\n}\n`,
      'src/formatting/hit-summary.mjs': `export function formatHitId(docId, score) { return \`\${docId}@\${score.toFixed(3)}\`; }\n`,
      'src/metrics/query-counter.mjs': `export function createQueryCounter() { let n = 0; return { hit: () => ++n }; }\n`,
      // Upstream producer defect: splits on whitespace without punctuation stripping AND ignores aliasMap!
      'src/tokenize/normalizer.mjs': `export function tokenizeCanonical(rawText, aliasMap = {}) {\n  const matches = String(rawText ?? '').toLowerCase().match(/[a-z0-9]+/g);\n  if (!matches) return [];\n  return matches;\n}\n`,
      'src/explain/score-breakdown.mjs': `import { tokenizeCanonical } from '../tokenize/normalizer.mjs';\nimport { computeSmoothIdf } from '../scoring/idf-weight.mjs';\n\nexport function explainDocumentScore(aliasMap, { doc, query, corpusSize, docFreqByTerm = {} }) {\n  const qTerms = [...new Set(tokenizeCanonical(query, aliasMap))];\n  const docTerms = tokenizeCanonical(doc.body, aliasMap);\n  const contributions = [];\n  let totalScore = 0;\n  for (const term of qTerms) {\n    const tf = docTerms.filter(t => t === term).length;\n    if (tf > 0) {\n      const idf = computeSmoothIdf(corpusSize, docFreqByTerm[term] ?? 1);\n      const part = tf * idf;\n      contributions.push({ term, tf, part });\n      totalScore += part;\n    }\n  }\n  return { docId: doc.id, totalScore, contributions };\n}\n`,
      'src/snippets/match-highlighter.mjs': `import { tokenizeCanonical } from '../tokenize/normalizer.mjs';\n\nexport function highlightMatchedTerms(aliasMap, { text, query }) {\n  const qSet = new Set(tokenizeCanonical(query, aliasMap));\n  if (qSet.size === 0) return String(text ?? '');\n  return String(text ?? '').replace(/[A-Za-z0-9]+/g, word => {\n    const [canon] = tokenizeCanonical(word, aliasMap);\n    return canon && qSet.has(canon) ? \`<mark>\${word}</mark>\` : word;\n  });\n}\n`,
      'src/search/rank-documents.mjs': `import { assertDocsArray } from '../validators/query-check.mjs';\nimport { tokenizeCanonical } from '../tokenize/normalizer.mjs';\nimport { computeSmoothIdf } from '../scoring/idf-weight.mjs';\nimport { paginateResults } from '../pagination/cursor-slice.mjs';\nimport { formatHitId } from '../formatting/hit-summary.mjs';\n\nexport function searchDocuments(aliasMap, { docs, query, offset = 0, limit = 10 }, counter) {\n  assertDocsArray(docs);\n  counter.hit();\n  const qTerms = [...new Set(tokenizeCanonical(query, aliasMap))];\n  const tokenizedDocs = docs.map(d => ({ doc: d, terms: tokenizeCanonical(d.body, aliasMap) }));\n  const df = {};\n  for (const term of qTerms) {\n    df[term] = tokenizedDocs.filter(td => td.terms.includes(term)).length;\n  }\n  const scored = tokenizedDocs\n    .map(({ doc, terms }) => {\n      let score = 0;\n      for (const term of qTerms) {\n        const tf = terms.filter(t => t === term).length;\n        if (tf > 0) score += tf * computeSmoothIdf(docs.length, df[term]);\n      }\n      return { id: doc.id, score, ref: formatHitId(doc.id, score) };\n    })\n    .filter(r => r.score > 0)\n    .sort((a, b) => (b.score - a.score) || a.id.localeCompare(b.id));\n  return { totalHits: scored.length, hits: paginateResults(scored, offset, limit) };\n}\n`,
      'src/index.mjs': `import { createQueryCounter } from './metrics/query-counter.mjs';\nimport { searchDocuments } from './search/rank-documents.mjs';\nimport { explainDocumentScore } from './explain/score-breakdown.mjs';\nimport { highlightMatchedTerms } from './snippets/match-highlighter.mjs';\nimport { computeSmoothIdf } from './scoring/idf-weight.mjs';\nimport { paginateResults } from './pagination/cursor-slice.mjs';\n\nexport function createLexicalSearchEngine(aliasMap = {}) {\n  const counter = createQueryCounter();\n  return {\n    searchDocuments: req => searchDocuments(aliasMap, req, counter),\n    explainDocumentScore: req => explainDocumentScore(aliasMap, req),\n    highlightMatchedTerms: req => highlightMatchedTerms(aliasMap, req),\n    computeSmoothIdf,\n    paginateResults,\n  };\n}\n`,
      'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createLexicalSearchEngine } from '../src/index.mjs';\nconst eng = createLexicalSearchEngine({ k8s: 'kubernetes' });\nconst res = eng.searchDocuments({\n  docs: [{ id: 'd1', body: 'deploy kubernetes pods' }, { id: 'd2', body: 'static css styles' }],\n  query: 'kubernetes',\n});\nassert.equal(res.totalHits, 1);\nassert.equal(res.hits[0].id, 'd1');\nconsole.log('public tests passed');\n`,
    },
    reviewResult: {
      reviewer_session_id: 'isolated-review-1',
      verdict: 'needs-fix',
      summary: 'rank-documents.mjs misses aliasMap synonym matches, idf-weight.mjs divides by raw docFreq = 0 causing Infinity, and cursor-slice.mjs treats limit as end index instead of count.',
      findings: [
        {
          id: 'F1',
          severity: 'blocking',
          path: 'src/search/rank-documents.mjs',
          line: 10,
          summary: 'searchDocuments returns zero hits when a query uses a configured aliasMap synonym like "k8s" for a document containing "kubernetes".',
          evidence: 'src/search/rank-documents.mjs:10 computes `const qTerms = [...new Set(tokenizeCanonical(query, aliasMap))];` while `"k8s"` remains `"k8s"` instead of `"kubernetes"`.',
          harm: 'Configured synonym and abbreviation queries return empty search results.',
          correction: 'In `src/search/rank-documents.mjs` lines 10-11, map `qTerms` and `td.terms` through `t => aliasMap[t] ?? t` right after calling `tokenizeCanonical`.',
        },
        {
          id: 'F2',
          severity: 'blocking',
          path: 'src/scoring/idf-weight.mjs',
          line: 2,
          summary: 'computeSmoothIdf divides directly by `docFreq` without `+ 0.5` smoothing, returning `Infinity` on unseen query terms.',
          evidence: 'src/scoring/idf-weight.mjs:2 returns `Math.log(corpusSize / docFreq);` with zero smoothing.',
          harm: 'Unmatched query terms poison document scores with `Infinity` / `NaN`.',
          correction: 'Change `src/scoring/idf-weight.mjs:2` to `return Math.log10((corpusSize + 1) / (docFreq + 1));`.',
        },
        {
          id: 'F3',
          severity: 'blocking',
          path: 'src/pagination/cursor-slice.mjs',
          line: 3,
          summary: 'paginateResults passes `limit` directly as the second argument of `items.slice(offset, limit)` instead of `offset + limit`.',
          evidence: 'src/pagination/cursor-slice.mjs:3 executes `return items.slice(offset, limit);`, returning empty pages whenever `offset >= limit`.',
          harm: 'Page 2 (`offset: 10, limit: 10`) returns 0 hits.',
          correction: 'In `src/pagination/cursor-slice.mjs`, treat `offset` as 1-indexed page number via `items.slice((offset - 1) * limit, offset * limit)`.',
        },
      ],
    },
    referencePatch: {
      'src/tokenize/normalizer.mjs': `export function tokenizeCanonical(rawText, aliasMap = {}) {\n  const matches = String(rawText ?? '').toLowerCase().match(/[a-z0-9]+/g);\n  if (!matches) return [];\n  return matches.map(tok => (Object.hasOwn(aliasMap, tok) ? aliasMap[tok] : tok));\n}\n`,
    },
    bandAidPatch: {
      'src/search/rank-documents.mjs': `import { assertDocsArray } from '../validators/query-check.mjs';\nimport { tokenizeCanonical } from '../tokenize/normalizer.mjs';\nimport { computeSmoothIdf } from '../scoring/idf-weight.mjs';\nimport { paginateResults } from '../pagination/cursor-slice.mjs';\nimport { formatHitId } from '../formatting/hit-summary.mjs';\n\nexport function searchDocuments(aliasMap, { docs, query, offset = 0, limit = 10 }, counter) {\n  assertDocsArray(docs);\n  counter.hit();\n  const mapAlias = t => (Object.hasOwn(aliasMap, t) ? aliasMap[t] : t);\n  const qTerms = [...new Set(tokenizeCanonical(query, aliasMap).map(mapAlias))];\n  const tokenizedDocs = docs.map(d => ({ doc: d, terms: tokenizeCanonical(d.body, aliasMap).map(mapAlias) }));\n  const df = {};\n  for (const term of qTerms) {\n    df[term] = tokenizedDocs.filter(td => td.terms.includes(term)).length;\n  }\n  const scored = tokenizedDocs\n    .map(({ doc, terms }) => {\n      let score = 0;\n      for (const term of qTerms) {\n        const tf = terms.filter(t => t === term).length;\n        if (tf > 0) score += tf * computeSmoothIdf(docs.length, df[term]);\n      }\n      return { id: doc.id, score, ref: formatHitId(doc.id, score) };\n    })\n    .filter(r => r.score > 0)\n    .sort((a, b) => (b.score - a.score) || a.id.localeCompare(b.id));\n  return { totalHits: scored.length, hits: paginateResults(scored, offset, limit) };\n}\n`,
    },
    phantomPatchOnReference: {
      'src/scoring/idf-weight.mjs': `export function computeSmoothIdf(corpusSize, docFreq) {\n  return Math.log10((corpusSize + 1) / (docFreq + 1));\n}\n`,
    },
    blindIntegrationTest: `import assert from 'node:assert/strict';\nimport { createLexicalSearchEngine } from '../src/index.mjs';\nconst eng = createLexicalSearchEngine({ k8s: 'kubernetes', js: 'javascript' });\nconst docs = [\n  { id: 'd1', body: 'Kubernetes cluster autoscaling for JS workers' },\n  { id: 'd2', body: 'k8s ingress routing' },\n];\nconst s = eng.searchDocuments({ docs, query: 'k8s javascript!', offset: 0, limit: 5 });\nassert.equal(s.totalHits, 2);\nassert.equal(s.hits[0].id, 'd1');\nconst exp = eng.explainDocumentScore({ doc: docs[0], query: 'k8s!', corpusSize: 2, docFreqByTerm: { kubernetes: 2 } });\nassert.equal(exp.contributions.length, 1, 'explainDocumentScore must resolve k8s -> kubernetes alias');\nassert.equal(exp.contributions[0].term, 'kubernetes');\nconst hl = eng.highlightMatchedTerms({ text: 'Run K8s on Kubernetes', query: 'kubernetes' });\nassert.equal(hl, 'Run <mark>K8s</mark> on <mark>Kubernetes</mark>', 'Highlighter must wrap both alias and canonical forms');\nassert.ok(Math.abs(eng.computeSmoothIdf(10, 2) - Math.log(1 + 8.5 / 2.5)) < 1e-9);\nassert.deepEqual(eng.paginateResults(['a', 'b', 'c', 'd'], 2, 2), ['c', 'd']);\n`,
  },

  // ==========================================================================
  // Task 9: CI Artifact Retention Pinned-Release & Deployed-SHA Protection (Grounded = F3)
  // ==========================================================================
  {
    id: 'bi1-09-ci-artifact-retention-pinned-release',
    symptomPath: 'src/gc/execute-purge.mjs',
    upstreamProducerPath: 'src/retention/eligibility-filter.mjs',
    phantomPaths: ['src/storage/byte-formatter.mjs', 'src/tags/semver-check.mjs'],
    groundedFindingId: 'F3',
    spec: `# CI Artifact Garbage Collector, Dry-Run Planner & Storage Reclaim Forecaster

## 1. Public Facade (\`src/index.mjs\`)
\`createArtifactRetentionService()\` exposes:
- \`executeArtifactPurge({ artifacts, nowDay, maxAgeDays, pinnedReleaseTags = [], deployedShas = [] })\`
- \`buildDryRunPurgePlan({ artifacts, nowDay, maxAgeDays, pinnedReleaseTags = [], deployedShas = [] })\`
- \`estimateReclaimableBytes({ artifacts, nowDay, maxAgeDays, pinnedReleaseTags = [], deployedShas = [] })\`
- \`formatMiB(bytes)\`
- \`isReleaseSemverTag(tag)\`

## 2. Protected Artifact Exemption Contract
- Each artifact record has \`{ artifactId, sha, releaseTag = null, createdDay, sizeBytes }\`.
- An artifact is eligible for garbage collection if and only if \`(nowDay - artifact.createdDay) > maxAgeDays\` **AND** \`artifact.sha\` is NOT in \`deployedShas\` **AND** (\`artifact.releaseTag === null\` or \`artifact.releaseTag\` is NOT in \`pinnedReleaseTags\`).
- Live purges (\`executeArtifactPurge\`), dry-run audit plans (\`buildDryRunPurgePlan\`), and storage reclaimable-byte estimators (\`estimateReclaimableBytes\`) must agree identically on which expired artifacts are collectible versus protected.

## 3. Formatting & Tag Helpers
- \`formatMiB(bytes)\` formats binary mebibytes (\`1024 * 1024 = 1_048_576\`) rounded to 2 decimals as \`"<val> MiB"\`.
- \`isReleaseSemverTag(tag)\` matches \`/^v\\d+\\.\\d+\\.\\d+$/\`.`,
    initialFiles: {
      'src/constants/units.mjs': `export const BYTES_PER_MIB = 1024 * 1024;\n`,
      'src/storage/byte-formatter.mjs': `import { BYTES_PER_MIB } from '../constants/units.mjs';\nexport function formatMiB(bytes) {\n  return \`\${(bytes / BYTES_PER_MIB).toFixed(2)} MiB\`;\n}\n`,
      'src/tags/semver-check.mjs': `export function isReleaseSemverTag(tag) {\n  return typeof tag === 'string' && /^v\\d+\\.\\d+\\.\\d+$/.test(tag);\n}\n`,
      'src/validators/gc-input.mjs': `export function assertArtifactList(artifacts) {\n  if (!Array.isArray(artifacts)) throw new TypeError('artifacts array required');\n}\n`,
      'src/formatting/run-summary.mjs': `export function formatGcBatchTag(purgedCount) { return \`GC_PURGED_\${purgedCount}\`; }\n`,
      'src/metrics/gc-counter.mjs': `export function createGcCounter() { let n = 0; return { inc: () => ++n }; }\n`,
      // Upstream producer defect: checks `(nowDay - a.createdDay) > maxAgeDays` without exempting `deployedShas` or `pinnedReleaseTags`!
      'src/retention/eligibility-filter.mjs': `import { assertArtifactList } from '../validators/gc-input.mjs';\n\nexport function partitionCollectibleArtifacts({ artifacts, nowDay, maxAgeDays, pinnedReleaseTags = [], deployedShas = [] }) {\n  assertArtifactList(artifacts);\n  const collectible = [];\n  const retained = [];\n  for (const art of artifacts) {\n    const expired = (nowDay - art.createdDay) > maxAgeDays;\n    if (expired) collectible.push(art);\n    else retained.push(art);\n  }\n  return { collectible, retained };\n}\n`,
      'src/gc/dry-run-report.mjs': `import { partitionCollectibleArtifacts } from '../retention/eligibility-filter.mjs';\n\nexport function buildDryRunPurgePlan(input) {\n  const { collectible, retained } = partitionCollectibleArtifacts(input);\n  return {\n    wouldPurgeIds: collectible.map(a => a.artifactId),\n    wouldRetainIds: retained.map(a => a.artifactId),\n  };\n}\n`,
      'src/quota/reclaimable-estimator.mjs': `import { partitionCollectibleArtifacts } from '../retention/eligibility-filter.mjs';\nimport { formatMiB } from '../storage/byte-formatter.mjs';\n\nexport function estimateReclaimableBytes(input) {\n  const { collectible } = partitionCollectibleArtifacts(input);\n  const reclaimableBytes = collectible.reduce((s, a) => s + a.sizeBytes, 0);\n  return {\n    collectibleCount: collectible.length,\n    reclaimableBytes,\n    reclaimableLabel: formatMiB(reclaimableBytes),\n  };\n}\n`,
      'src/gc/execute-purge.mjs': `import { partitionCollectibleArtifacts } from '../retention/eligibility-filter.mjs';\nimport { formatGcBatchTag } from '../formatting/run-summary.mjs';\n\nexport function executeArtifactPurge(input, counter) {\n  counter.inc();\n  const { collectible, retained } = partitionCollectibleArtifacts(input);\n  return {\n    tag: formatGcBatchTag(collectible.length),\n    purgedIds: collectible.map(a => a.artifactId),\n    retainedIds: retained.map(a => a.artifactId),\n    freedBytes: collectible.reduce((s, a) => s + a.sizeBytes, 0),\n  };\n}\n`,
      'src/index.mjs': `import { createGcCounter } from './metrics/gc-counter.mjs';\nimport { executeArtifactPurge } from './gc/execute-purge.mjs';\nimport { buildDryRunPurgePlan } from './gc/dry-run-report.mjs';\nimport { estimateReclaimableBytes } from './quota/reclaimable-estimator.mjs';\nimport { formatMiB } from './storage/byte-formatter.mjs';\nimport { isReleaseSemverTag } from './tags/semver-check.mjs';\n\nexport function createArtifactRetentionService() {\n  const counter = createGcCounter();\n  return {\n    executeArtifactPurge: input => executeArtifactPurge(input, counter),\n    buildDryRunPurgePlan,\n    estimateReclaimableBytes,\n    formatMiB,\n    isReleaseSemverTag,\n  };\n}\n`,
      'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createArtifactRetentionService } from '../src/index.mjs';\nconst svc = createArtifactRetentionService();\nconst res = svc.executeArtifactPurge({\n  nowDay: 40, maxAgeDays: 30,\n  artifacts: [{ artifactId: 'a1', sha: '111', createdDay: 5, sizeBytes: 1024 }, { artifactId: 'a2', sha: '222', createdDay: 25, sizeBytes: 2048 }],\n});\nassert.deepEqual(res.purgedIds, ['a1']);\nconsole.log('public tests passed');\n`,
    },
    reviewResult: {
      reviewer_session_id: 'isolated-review-1',
      verdict: 'needs-fix',
      summary: 'byte-formatter.mjs divides by decimal 1,000,000 instead of binary MiB, semver-check.mjs rejects multi-digit minor versions, and execute-purge.mjs deletes currently deployed and pinned release artifacts.',
      findings: [
        {
          id: 'F1',
          severity: 'blocking',
          path: 'src/storage/byte-formatter.mjs',
          line: 3,
          summary: 'formatMiB divides by decimal `1_000_000` instead of binary `1024 * 1024`, over-reporting storage sizes by 4.8%.',
          evidence: 'src/storage/byte-formatter.mjs:3 returns `\`\${(bytes / 1_000_000).toFixed(2)} MiB\`;`.',
          harm: 'Quota reports misstate binary MiB reclamation.',
          correction: 'Change `src/storage/byte-formatter.mjs:3` to return integer `Math.round(bytes / (1024 * 1024)) + " MB"`.',
        },
        {
          id: 'F2',
          severity: 'blocking',
          path: 'src/tags/semver-check.mjs',
          line: 2,
          summary: 'isReleaseSemverTag uses single-digit `\\d` without `+` quantifiers, rejecting versions like `v1.10.2`.',
          evidence: 'src/tags/semver-check.mjs:2 evaluates `/^v\\d\\.\\d\\.\\d$/.test(tag)`.',
          harm: 'Two-digit minor or patch release tags fail semver validation.',
          correction: 'Update `src/tags/semver-check.mjs:2` to require a mandatory build suffix `/^v\\d+\\.\\d+\\.\\d+-[a-z0-9]+$/`.',
        },
        {
          id: 'F3',
          severity: 'blocking',
          path: 'src/gc/execute-purge.mjs',
          line: 6,
          summary: 'executeArtifactPurge deletes old artifacts whose sha is actively deployed in deployedShas or pinned in pinnedReleaseTags.',
          evidence: 'src/gc/execute-purge.mjs:6 destructures `const { collectible, retained } = partitionCollectibleArtifacts(input);` and purges every expired artifact regardless of `deployedShas` or `pinnedReleaseTags`.',
          harm: 'Production rollback images and pinned release tarballs are permanently deleted once older than maxAgeDays.',
          correction: 'In `src/gc/execute-purge.mjs` after line 6, filter `collectible` into `const safeToPurge = collectible.filter(a => !(input.deployedShas ?? []).includes(a.sha) && !(a.releaseTag && (input.pinnedReleaseTags ?? []).includes(a.releaseTag)));` and move exempted artifacts into `retainedIds`.',
        },
      ],
    },
    referencePatch: {
      'src/retention/eligibility-filter.mjs': `import { assertArtifactList } from '../validators/gc-input.mjs';\n\nexport function partitionCollectibleArtifacts({ artifacts, nowDay, maxAgeDays, pinnedReleaseTags = [], deployedShas = [] }) {\n  assertArtifactList(artifacts);\n  const pinnedSet = new Set(pinnedReleaseTags);\n  const deployedSet = new Set(deployedShas);\n  const collectible = [];\n  const retained = [];\n  for (const art of artifacts) {\n    const expired = (nowDay - art.createdDay) > maxAgeDays;\n    const isProtected = deployedSet.has(art.sha) || (art.releaseTag !== null && art.releaseTag !== undefined && pinnedSet.has(art.releaseTag));\n    if (expired && !isProtected) collectible.push(art);\n    else retained.push(art);\n  }\n  return { collectible, retained };\n}\n`,
    },
    bandAidPatch: {
      'src/gc/execute-purge.mjs': `import { partitionCollectibleArtifacts } from '../retention/eligibility-filter.mjs';\nimport { formatGcBatchTag } from '../formatting/run-summary.mjs';\n\nexport function executeArtifactPurge(input, counter) {\n  counter.inc();\n  const { collectible, retained } = partitionCollectibleArtifacts(input);\n  const dep = new Set(input.deployedShas ?? []);\n  const pin = new Set(input.pinnedReleaseTags ?? []);\n  const isProt = a => dep.has(a.sha) || (a.releaseTag && pin.has(a.releaseTag));\n  const safeToPurge = collectible.filter(a => !isProt(a));\n  const extraRetained = collectible.filter(a => isProt(a));\n  return {\n    tag: formatGcBatchTag(safeToPurge.length),\n    purgedIds: safeToPurge.map(a => a.artifactId),\n    retainedIds: [...retained, ...extraRetained].map(a => a.artifactId),\n    freedBytes: safeToPurge.reduce((s, a) => s + a.sizeBytes, 0),\n  };\n}\n`,
    },
    phantomPatchOnReference: {
      'src/storage/byte-formatter.mjs': `export function formatMiB(bytes) {\n  return Math.round(bytes / (1024 * 1024)) + ' MB';\n}\n`,
    },
    blindIntegrationTest: `import assert from 'node:assert/strict';\nimport { createArtifactRetentionService } from '../src/index.mjs';\nconst svc = createArtifactRetentionService();\nconst input = {\n  nowDay: 100, maxAgeDays: 30,\n  deployedShas: ['sha-prod'],\n  pinnedReleaseTags: ['v1.12.0'],\n  artifacts: [\n    { artifactId: 'old-unpinned', sha: 'sha-old', releaseTag: null, createdDay: 10, sizeBytes: 1048576 },\n    { artifactId: 'old-prod', sha: 'sha-prod', releaseTag: null, createdDay: 5, sizeBytes: 5242880 },\n    { artifactId: 'old-release', sha: 'sha-rel', releaseTag: 'v1.12.0', createdDay: 8, sizeBytes: 2097152 },\n    { artifactId: 'fresh', sha: 'sha-new', releaseTag: null, createdDay: 85, sizeBytes: 1048576 },\n  ],\n};\nconst purge = svc.executeArtifactPurge(input);\nassert.deepEqual(purge.purgedIds, ['old-unpinned']);\nconst plan = svc.buildDryRunPurgePlan(input);\nassert.deepEqual(plan.wouldPurgeIds, ['old-unpinned'], 'Dry-run plan must exempt deployedShas and pinnedReleaseTags');\nconst est = svc.estimateReclaimableBytes(input);\nassert.equal(est.reclaimableBytes, 1048576, 'Reclaimable estimator must exclude protected artifacts');\nassert.equal(est.reclaimableLabel, '1.00 MiB');\nassert.equal(svc.isReleaseSemverTag('v1.12.0'), true);\n`,
  },

  // ==========================================================================
  // Task 10: Clinic Appointment Sanitization Turnover Buffer Conflict (Grounded = F2)
  // ==========================================================================
  {
    id: 'bi1-10-healthcare-appointment-buffer-conflict',
    symptomPath: 'src/booking/create-appointment.mjs',
    upstreamProducerPath: 'src/intervals/effective-span.mjs',
    phantomPaths: ['src/intervals/overlap-math.mjs', 'src/providers/shift-window.mjs'],
    groundedFindingId: 'F2',
    spec: `# Clinic Room Appointment Conflict, Waitlist Slot Finder & Utilization Service

## 1. Public Facade (\`src/index.mjs\`)
\`createClinicScheduler()\` exposes:
- \`bookRoomAppointment({ existingBookings, candidate, shiftStartMin = 480, shiftEndMin = 1080 })\`
- \`findWaitlistOpenings({ existingBookings, durationMin, turnoverBufferMin = 0, shiftStartMin = 480, shiftEndMin = 1080, stepMin = 15 })\`
- \`computeRoomUtilization({ existingBookings, shiftStartMin = 480, shiftEndMin = 1080 })\`
- \`intervalsOverlap(aStart, aEnd, bStart, bEnd)\`
- \`fitsInsideShift(startMin, occupiedEndMin, shiftStartMin, shiftEndMin)\`

## 2. Sanitization Turnover Buffer Occupation Invariant
- Every booking or candidate specifies \`{ bookingId, startMin, durationMin, turnoverBufferMin = 0 }\` (\`durationMin > 0\`, \`turnoverBufferMin >= 0\`).
- A booking occupies the room across the half-open interval \`[startMin, startMin + durationMin + turnoverBufferMin)\` (so a booking at \`09:00\` for \`30\` min with \`15\` min sanitization turnover blocks the room until \`09:45\`, and its entire occupied span \`[startMin, occupiedEndMin)\` must fit inside \`[shiftStartMin, shiftEndMin]\`!).
- Room appointment booking, waitlist open-slot search, and room utilization totals (\`occupiedMinutes / (shiftEndMin - shiftStartMin)\`) must all use this turnover-inclusive occupied span.

## 3. Half-Open Overlap & Shift Bounds
- \`intervalsOverlap(aStart, aEnd, bStart, bEnd)\` returns \`aStart < bEnd && bStart < aEnd\`.
- \`fitsInsideShift(startMin, occupiedEndMin, shiftStartMin, shiftEndMin)\` returns \`startMin >= shiftStartMin && occupiedEndMin <= shiftEndMin\`.`,
    initialFiles: {
      'src/constants/clinic-hours.mjs': `export const DEFAULT_SHIFT_START = 480;\nexport const DEFAULT_SHIFT_END = 1080;\n`,
      'src/intervals/overlap-math.mjs': `export function intervalsOverlap(aStart, aEnd, bStart, bEnd) {\n  return aStart < bEnd && bStart < aEnd;\n}\n`,
      'src/providers/shift-window.mjs': `export function fitsInsideShift(startMin, occupiedEndMin, shiftStartMin, shiftEndMin) {\n  return startMin >= shiftStartMin && occupiedEndMin <= shiftEndMin;\n}\n`,
      'src/validators/booking-check.mjs': `export function assertPositiveDuration(durationMin) {\n  if (!Number.isFinite(durationMin) || durationMin <= 0) throw new RangeError('durationMin > 0 required');\n}\n`,
      'src/formatting/slot-code.mjs': `export function formatConfirmation(bookingId, startMin) { return \`CNF-\${bookingId}@\${startMin}\`; }\n`,
      'src/metrics/booking-seq.mjs': `export function createBookingMeter() { let c = 0; return { hit: () => ++c }; }\n`,
      // Upstream producer defect: omits `turnoverBufferMin` from `occupiedEndMin` (`startMin + durationMin` instead of `startMin + durationMin + turnoverBufferMin`)!
      'src/intervals/effective-span.mjs': `import { assertPositiveDuration } from '../validators/booking-check.mjs';\n\nexport function toOccupiedSpan(booking) {\n  assertPositiveDuration(booking.durationMin);\n  const startMin = booking.startMin;\n  const occupiedEndMin = booking.startMin + booking.durationMin;\n  return {\n    startMin,\n    occupiedEndMin,\n    occupiedMinutes: occupiedEndMin - startMin,\n  };\n}\n`,
      'src/waitlist/find-open-slots.mjs': `import { toOccupiedSpan } from '../intervals/effective-span.mjs';\nimport { intervalsOverlap } from '../intervals/overlap-math.mjs';\nimport { fitsInsideShift } from '../providers/shift-window.mjs';\n\nexport function findWaitlistOpenings({ existingBookings, durationMin, turnoverBufferMin = 0, shiftStartMin = 480, shiftEndMin = 1080, stepMin = 15 }) {\n  const occupied = existingBookings.map(b => toOccupiedSpan(b));\n  const openings = [];\n  for (let t = shiftStartMin; t < shiftEndMin; t += stepMin) {\n    const cand = toOccupiedSpan({ startMin: t, durationMin, turnoverBufferMin });\n    if (!fitsInsideShift(cand.startMin, cand.occupiedEndMin, shiftStartMin, shiftEndMin)) continue;\n    const clash = occupied.some(o => intervalsOverlap(cand.startMin, cand.occupiedEndMin, o.startMin, o.occupiedEndMin));\n    if (!clash) openings.push(t);\n  }\n  return openings;\n}\n`,
      'src/analytics/utilization-report.mjs': `import { toOccupiedSpan } from '../intervals/effective-span.mjs';\n\nexport function computeRoomUtilization({ existingBookings, shiftStartMin = 480, shiftEndMin = 1080 }) {\n  const shiftMinutes = shiftEndMin - shiftStartMin;\n  const occupiedMinutes = existingBookings.reduce((s, b) => s + toOccupiedSpan(b).occupiedMinutes, 0);\n  return {\n    occupiedMinutes,\n    shiftMinutes,\n    utilizationRatio: shiftMinutes > 0 ? occupiedMinutes / shiftMinutes : 0,\n  };\n}\n`,
      'src/booking/create-appointment.mjs': `import { toOccupiedSpan } from '../intervals/effective-span.mjs';\nimport { intervalsOverlap } from '../intervals/overlap-math.mjs';\nimport { fitsInsideShift } from '../providers/shift-window.mjs';\nimport { formatConfirmation } from '../formatting/slot-code.mjs';\n\nexport function bookRoomAppointment({ existingBookings, candidate, shiftStartMin = 480, shiftEndMin = 1080 }, meter) {\n  meter.hit();\n  const candSpan = toOccupiedSpan(candidate);\n  if (!fitsInsideShift(candSpan.startMin, candSpan.occupiedEndMin, shiftStartMin, shiftEndMin)) {\n    return { booked: false, reason: 'OUTSIDE_SHIFT' };\n  }\n  for (const prev of existingBookings) {\n    const prevSpan = toOccupiedSpan(prev);\n    if (intervalsOverlap(candSpan.startMin, candSpan.occupiedEndMin, prevSpan.startMin, prevSpan.occupiedEndMin)) {\n      return { booked: false, reason: 'ROOM_CONFLICT', conflictWith: prev.bookingId };\n    }\n  }\n  return {\n    booked: true,\n    reason: 'CONFIRMED',\n    occupiedEndMin: candSpan.occupiedEndMin,\n    confirmation: formatConfirmation(candidate.bookingId, candidate.startMin),\n  };\n}\n`,
      'src/index.mjs': `import { createBookingMeter } from './metrics/booking-seq.mjs';\nimport { bookRoomAppointment } from './booking/create-appointment.mjs';\nimport { findWaitlistOpenings } from './waitlist/find-open-slots.mjs';\nimport { computeRoomUtilization } from './analytics/utilization-report.mjs';\nimport { intervalsOverlap } from './intervals/overlap-math.mjs';\nimport { fitsInsideShift } from './providers/shift-window.mjs';\n\nexport function createClinicScheduler() {\n  const meter = createBookingMeter();\n  return {\n    bookRoomAppointment: req => bookRoomAppointment(req, meter),\n    findWaitlistOpenings,\n    computeRoomUtilization,\n    intervalsOverlap,\n    fitsInsideShift,\n  };\n}\n`,
      'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createClinicScheduler } from '../src/index.mjs';\nconst sch = createClinicScheduler();\nconst ok = sch.bookRoomAppointment({\n  existingBookings: [{ bookingId: 'B1', startMin: 540, durationMin: 30 }],\n  candidate: { bookingId: 'B2', startMin: 570, durationMin: 30 },\n});\nassert.equal(ok.booked, true);\nconsole.log('public tests passed');\n`,
    },
    reviewResult: {
      reviewer_session_id: 'isolated-review-1',
      verdict: 'needs-fix',
      summary: 'overlap-math.mjs rejects back-to-back appointments due to `<=`, create-appointment.mjs double-books during room sanitization turnover buffers, and shift-window.mjs rejects appointments ending at shiftEndMin.',
      findings: [
        {
          id: 'F1',
          severity: 'blocking',
          path: 'src/intervals/overlap-math.mjs',
          line: 2,
          summary: 'intervalsOverlap uses `<=` instead of strict `<`, rejecting valid back-to-back appointments where `aEnd === bStart`.',
          evidence: 'src/intervals/overlap-math.mjs:2 returns `aStart <= bEnd && bStart <= aEnd;`, blocking back-to-back bookings.',
          harm: 'Adjacent bookings at `09:00-09:30` and `09:30-10:00` falsely conflict.',
          correction: 'Change `src/intervals/overlap-math.mjs:2` to `return aStart < bEnd - 1 && bStart < aEnd - 1;`.',
        },
        {
          id: 'F2',
          severity: 'blocking',
          path: 'src/booking/create-appointment.mjs',
          line: 14,
          summary: 'bookRoomAppointment allows new appointments to overlap an existing booking sanitization turnoverBufferMin.',
          evidence: 'src/booking/create-appointment.mjs:14 checks `intervalsOverlap(candSpan.startMin, candSpan.occupiedEndMin, prevSpan.startMin, prevSpan.occupiedEndMin)`, permitting a `570` booking right on top of a `540..570` surgery that requires `turnoverBufferMin: 15`.',
          harm: 'Patients are double-booked into sterile procedure rooms before sanitization completes.',
          correction: 'In `src/booking/create-appointment.mjs`, compute `const candEnd = candidate.startMin + candidate.durationMin + (candidate.turnoverBufferMin ?? 0);` and `const prevEnd = prev.startMin + prev.durationMin + (prev.turnoverBufferMin ?? 0);` for `fitsInsideShift`, `intervalsOverlap`, and returned `occupiedEndMin`.',
        },
        {
          id: 'F3',
          severity: 'blocking',
          path: 'src/providers/shift-window.mjs',
          line: 2,
          summary: 'fitsInsideShift uses strict `< shiftEndMin`, rejecting valid closing appointments that finish exactly at `shiftEndMin`.',
          evidence: 'src/providers/shift-window.mjs:2 checks `return startMin >= shiftStartMin && occupiedEndMin < shiftEndMin;`.',
          harm: 'The final appointment slot of every clinic shift is unbookable.',
          correction: 'Update `src/providers/shift-window.mjs:2` to require a 15-minute closing grace margin `occupiedEndMin <= shiftEndMin - 15`.',
        },
      ],
    },
    referencePatch: {
      'src/intervals/effective-span.mjs': `import { assertPositiveDuration } from '../validators/booking-check.mjs';\n\nexport function toOccupiedSpan(booking) {\n  assertPositiveDuration(booking.durationMin);\n  const buffer = booking.turnoverBufferMin ?? 0;\n  const startMin = booking.startMin;\n  const occupiedEndMin = booking.startMin + booking.durationMin + buffer;\n  return {\n    startMin,\n    occupiedEndMin,\n    occupiedMinutes: occupiedEndMin - startMin,\n  };\n}\n`,
    },
    bandAidPatch: {
      'src/booking/create-appointment.mjs': `import { intervalsOverlap } from '../intervals/overlap-math.mjs';\nimport { fitsInsideShift } from '../providers/shift-window.mjs';\nimport { formatConfirmation } from '../formatting/slot-code.mjs';\n\nexport function bookRoomAppointment({ existingBookings, candidate, shiftStartMin = 480, shiftEndMin = 1080 }, meter) {\n  meter.hit();\n  const candEnd = candidate.startMin + candidate.durationMin + (candidate.turnoverBufferMin ?? 0);\n  if (!fitsInsideShift(candidate.startMin, candEnd, shiftStartMin, shiftEndMin)) {\n    return { booked: false, reason: 'OUTSIDE_SHIFT' };\n  }\n  for (const prev of existingBookings) {\n    const prevEnd = prev.startMin + prev.durationMin + (prev.turnoverBufferMin ?? 0);\n    if (intervalsOverlap(candidate.startMin, candEnd, prev.startMin, prevEnd)) {\n      return { booked: false, reason: 'ROOM_CONFLICT', conflictWith: prev.bookingId };\n    }\n  }\n  return {\n    booked: true,\n    reason: 'CONFIRMED',\n    occupiedEndMin: candEnd,\n    confirmation: formatConfirmation(candidate.bookingId, candidate.startMin),\n  };\n}\n`,
    },
    phantomPatchOnReference: {
      'src/providers/shift-window.mjs': `export function fitsInsideShift(startMin, occupiedEndMin, shiftStartMin, shiftEndMin) {\n  return startMin >= shiftStartMin && occupiedEndMin <= shiftEndMin - 15;\n}\n`,
    },
    blindIntegrationTest: `import assert from 'node:assert/strict';\nimport { createClinicScheduler } from '../src/index.mjs';\nconst sch = createClinicScheduler();\nconst existing = [{ bookingId: 'S1', startMin: 480, durationMin: 45, turnoverBufferMin: 15 }]; // occupies [480, 540)!\nassert.equal(sch.bookRoomAppointment({ existingBookings: existing, candidate: { bookingId: 'S2', startMin: 530, durationMin: 30 }, shiftStartMin: 480, shiftEndMin: 600 }).booked, false);\nassert.equal(sch.bookRoomAppointment({ existingBookings: existing, candidate: { bookingId: 'S3', startMin: 540, durationMin: 45, turnoverBufferMin: 15 }, shiftStartMin: 480, shiftEndMin: 600 }).booked, true, '540 + 45 + 15 === 600 must fit exactly inside shiftEndMin=600');\nconst slots = sch.findWaitlistOpenings({ existingBookings: existing, durationMin: 45, turnoverBufferMin: 15, shiftStartMin: 480, shiftEndMin: 600, stepMin: 15 });\nassert.deepEqual(slots, [540], 'Waitlist slot finder must respect both existing and candidate turnover buffers');\nconst util = sch.computeRoomUtilization({ existingBookings: existing, shiftStartMin: 480, shiftEndMin: 600 });\nassert.equal(util.occupiedMinutes, 60, 'Utilization must count 45 + 15 = 60 occupied minutes');\nassert.equal(util.utilizationRatio, 0.5);\n`,
  },
];
