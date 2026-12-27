// Multi-file workspace tasks 1-5 for Study BI-1 (fagan-grounded-review-delivery).
// 100% disjoint from scratch calibration tasks (cal-bi1-*, cal2-bi1-*, cal3-bi1-*).

export const TASKS_A = [
  // ==========================================================================
  // Task 1: SaaS Usage Overage Tiered Marginal Graduation (Grounded = F2)
  // ==========================================================================
  {
    id: 'bi1-01-saas-usage-overage-tiered-graduation',
    symptomPath: 'src/billing/monthly-statement.mjs',
    upstreamProducerPath: 'src/metering/tier-bracket-calc.mjs',
    phantomPaths: ['src/taxes/vat-calculator.mjs', 'src/credits/prepaid-drawdown.mjs'],
    groundedFindingId: 'F2',
    spec: `# SaaS Metered Usage Overage, Spend Alert & Portal Preview Service

## 1. Public Facade (\`src/index.mjs\`)
\`createUsageBillingEngine()\` exposes:
- \`generateMonthlyStatement({ tenantId, totalUnits, includedUnits, tiers, prepaidCreditCents = 0, vatBps = 0 })\`
- \`evaluateSpendAlert({ tenantId, totalUnits, includedUnits, tiers, alertThresholdCents })\`
- \`previewLivePortalCharge({ tenantId, totalUnits, includedUnits, tiers, prepaidCreditCents = 0 })\`
- \`computeVatCents(netTaxableCents, vatBps)\`
- \`drawDownPrepaidCredit(grossOverageCents, prepaidCreditCents)\`

## 2. Progressive Marginal Overage Tier Graduation
- \`overageUnits = Math.max(0, totalUnits - includedUnits)\` are priced progressively across ordered \`tiers\` (\`[{ upToOverageUnits: number | null, unitPriceCents: number }]\`, where \`upToOverageUnits\` is the cumulative overage ceiling of that bracket and \`null\` marks the unbounded top bracket).
- Each bracket prices ONLY the marginal slice of \`overageUnits\` falling inside \`(prevCeiling, bracketCeiling]\` (e.g., for tiers \`[{ upToOverageUnits: 100, unitPriceCents: 10 }, { upToOverageUnits: null, unitPriceCents: 4 }]\`, \`150\` overage units cost \`100 * 10 + 50 * 4 = 1200\` cents, NOT \`150 * 4\`).
- Monthly statements, spend-alert projections, and live portal previews all price overage using this progressive marginal schedule.

## 3. Prepaid Drawdown & VAT Rules
- \`drawDownPrepaidCredit(grossOverageCents, prepaidCreditCents)\` offsets \`grossOverageCents\` up to \`prepaidCreditCents\`, returning \`{ appliedCreditCents, netTaxableCents, remainingCreditCents }\`.
- \`computeVatCents(netTaxableCents, vatBps)\` returns \`Math.round((netTaxableCents * vatBps) / 10000)\` (or \`0\` when \`netTaxableCents <= 0 || vatBps <= 0\`).`,
    initialFiles: {
      'src/constants/billing-defaults.mjs': `export const MAX_VAT_BPS = 3000;\n`,
      'src/validators/usage-check.mjs': `export function assertValidUsageInput({ totalUnits, includedUnits, tiers }) {\n  if (totalUnits < 0 || includedUnits < 0) throw new RangeError('negative units');\n  if (!Array.isArray(tiers) || tiers.length === 0) throw new TypeError('tiers required');\n}\n`,
      'src/taxes/vat-calculator.mjs': `export function computeVatCents(netTaxableCents, vatBps = 0) {\n  if (netTaxableCents <= 0 || vatBps <= 0) return 0;\n  return Math.round((netTaxableCents * vatBps) / 10000);\n}\n`,
      'src/credits/prepaid-drawdown.mjs': `export function drawDownPrepaidCredit(grossOverageCents, prepaidCreditCents = 0) {\n  const appliedCreditCents = Math.min(Math.max(0, grossOverageCents), Math.max(0, prepaidCreditCents));\n  return {\n    appliedCreditCents,\n    netTaxableCents: Math.max(0, grossOverageCents - appliedCreditCents),\n    remainingCreditCents: Math.max(0, prepaidCreditCents - appliedCreditCents),\n  };\n}\n`,
      'src/formatting/statement-ref.mjs': `export function formatStatementRef(tenantId, totalCents) { return \`STM-\${tenantId}-\${totalCents}\`; }\n`,
      'src/metrics/invoice-counter.mjs': `export function createStatementSeq() { let n = 0; return { next: () => ++n }; }\n`,
      // Upstream producer defect: applies flat single-bracket rate of the highest reached bracket to ALL overageUnits!
      'src/metering/tier-bracket-calc.mjs': `import { assertValidUsageInput } from '../validators/usage-check.mjs';\n\nexport function calculateOverageCharge({ totalUnits, includedUnits, tiers }) {\n  assertValidUsageInput({ totalUnits, includedUnits, tiers });\n  const overageUnits = Math.max(0, totalUnits - includedUnits);\n  if (overageUnits === 0) return { overageUnits: 0, grossOverageCents: 0 };\n  const matched = tiers.find(t => t.upToOverageUnits === null || overageUnits <= t.upToOverageUnits) ?? tiers[tiers.length - 1];\n  return {\n    overageUnits,\n    grossOverageCents: overageUnits * matched.unitPriceCents,\n  };\n}\n`,
      'src/alerts/threshold-projector.mjs': `import { calculateOverageCharge } from '../metering/tier-bracket-calc.mjs';\n\nexport function evaluateSpendAlert(input) {\n  const { overageUnits, grossOverageCents } = calculateOverageCharge(input);\n  return {\n    tenantId: input.tenantId,\n    overageUnits,\n    projectedOverageCents: grossOverageCents,\n    triggered: grossOverageCents >= input.alertThresholdCents,\n  };\n}\n`,
      'src/portal/live-usage-preview.mjs': `import { calculateOverageCharge } from '../metering/tier-bracket-calc.mjs';\nimport { drawDownPrepaidCredit } from '../credits/prepaid-drawdown.mjs';\n\nexport function previewLivePortalCharge(input) {\n  const { overageUnits, grossOverageCents } = calculateOverageCharge(input);\n  const credit = drawDownPrepaidCredit(grossOverageCents, input.prepaidCreditCents ?? 0);\n  return {\n    tenantId: input.tenantId,\n    overageUnits,\n    grossOverageCents,\n    netDueBeforeTaxCents: credit.netTaxableCents,\n    remainingCreditCents: credit.remainingCreditCents,\n  };\n}\n`,
      'src/billing/monthly-statement.mjs': `import { calculateOverageCharge } from '../metering/tier-bracket-calc.mjs';\nimport { drawDownPrepaidCredit } from '../credits/prepaid-drawdown.mjs';\nimport { computeVatCents } from '../taxes/vat-calculator.mjs';\nimport { formatStatementRef } from '../formatting/statement-ref.mjs';\n\nexport function generateMonthlyStatement(input, seq) {\n  seq.next();\n  const usage = calculateOverageCharge(input);\n  const credit = drawDownPrepaidCredit(usage.grossOverageCents, input.prepaidCreditCents ?? 0);\n  const vatCents = computeVatCents(credit.netTaxableCents, input.vatBps ?? 0);\n  const totalPayableCents = credit.netTaxableCents + vatCents;\n  return {\n    tenantId: input.tenantId,\n    overageUnits: usage.overageUnits,\n    grossOverageCents: usage.grossOverageCents,\n    appliedCreditCents: credit.appliedCreditCents,\n    netTaxableCents: credit.netTaxableCents,\n    vatCents,\n    totalPayableCents,\n    ref: formatStatementRef(input.tenantId, totalPayableCents),\n  };\n}\n`,
      'src/index.mjs': `import { createStatementSeq } from './metrics/invoice-counter.mjs';\nimport { generateMonthlyStatement } from './billing/monthly-statement.mjs';\nimport { evaluateSpendAlert } from './alerts/threshold-projector.mjs';\nimport { previewLivePortalCharge } from './portal/live-usage-preview.mjs';\nimport { computeVatCents } from './taxes/vat-calculator.mjs';\nimport { drawDownPrepaidCredit } from './credits/prepaid-drawdown.mjs';\n\nexport function createUsageBillingEngine() {\n  const seq = createStatementSeq();\n  return {\n    generateMonthlyStatement: input => generateMonthlyStatement(input, seq),\n    evaluateSpendAlert,\n    previewLivePortalCharge,\n    computeVatCents,\n    drawDownPrepaidCredit,\n  };\n}\n`,
      'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createUsageBillingEngine } from '../src/index.mjs';\nconst eng = createUsageBillingEngine();\nconst tiers = [{ upToOverageUnits: 100, unitPriceCents: 10 }, { upToOverageUnits: null, unitPriceCents: 4 }];\nconst s1 = eng.generateMonthlyStatement({ tenantId: 't1', totalUnits: 580, includedUnits: 500, tiers, prepaidCreditCents: 200, vatBps: 1000 });\nassert.equal(s1.grossOverageCents, 800);\nassert.equal(s1.totalPayableCents, 660);\nconsole.log('public tests passed');\n`,
    },
    reviewResult: {
      reviewer_session_id: 'isolated-review-1',
      verdict: 'needs-fix',
      summary: 'vat-calculator.mjs applies VAT before credit drawdown via Math.floor, monthly-statement.mjs bills multi-tier overage at a flat rate, and prepaid-drawdown.mjs allows negative remainingCreditCents.',
      findings: [
        {
          id: 'F1',
          severity: 'blocking',
          path: 'src/taxes/vat-calculator.mjs',
          line: 3,
          summary: 'computeVatCents truncates fractional VAT cents downward using Math.floor instead of nearest-cent rounding.',
          evidence: 'src/taxes/vat-calculator.mjs:3 returns `Math.floor((netTaxableCents * vatBps) / 10000);` on positive balances.',
          harm: 'Invoices systematically under-collect VAT on half-cent remainders.',
          correction: 'Change `src/taxes/vat-calculator.mjs:3` to `return Math.ceil((netTaxableCents * vatBps) / 10000);`.',
        },
        {
          id: 'F2',
          severity: 'blocking',
          path: 'src/billing/monthly-statement.mjs',
          line: 9,
          summary: 'generateMonthlyStatement prices multi-bracket overage at a single flat bracket rate instead of graduated marginal slices.',
          evidence: 'src/billing/monthly-statement.mjs:9 passes `usage.grossOverageCents` into `drawDownPrepaidCredit(usage.grossOverageCents, input.prepaidCreditCents ?? 0)`, billing 150 overage units at 600 cents instead of 1200 cents.',
          harm: 'High-volume tenants crossing into lower unit-price overage brackets pay less than their first-bracket commitment.',
          correction: 'In `src/billing/monthly-statement.mjs` after line 8, compute progressive `let rem = Math.max(0, input.totalUnits - input.includedUnits), prev = 0, graduated = 0; for (const t of input.tiers) { const cap = t.upToOverageUnits === null ? Infinity : t.upToOverageUnits - prev; const take = Math.min(rem, cap); graduated += take * t.unitPriceCents; rem -= take; prev = t.upToOverageUnits ?? prev; if (rem <= 0) break; }` and use `graduated` in place of `usage.grossOverageCents`.',
        },
        {
          id: 'F3',
          severity: 'blocking',
          path: 'src/credits/prepaid-drawdown.mjs',
          line: 5,
          summary: 'drawDownPrepaidCredit subtracts grossOverageCents directly from prepaidCreditCents without clamping at zero.',
          evidence: 'src/credits/prepaid-drawdown.mjs:5 returns `remainingCreditCents: prepaidCreditCents - grossOverageCents` when overage exceeds credit.',
          harm: 'Tenants end the billing period with negative prepaid credit balances.',
          correction: 'In `src/credits/prepaid-drawdown.mjs`, throw `new RangeError("Insufficient prepaid credit")` whenever `grossOverageCents > prepaidCreditCents`.',
        },
      ],
    },
    referencePatch: {
      'src/metering/tier-bracket-calc.mjs': `import { assertValidUsageInput } from '../validators/usage-check.mjs';\n\nexport function calculateOverageCharge({ totalUnits, includedUnits, tiers }) {\n  assertValidUsageInput({ totalUnits, includedUnits, tiers });\n  const overageUnits = Math.max(0, totalUnits - includedUnits);\n  if (overageUnits === 0) return { overageUnits: 0, grossOverageCents: 0 };\n  let remaining = overageUnits;\n  let prevCeiling = 0;\n  let grossOverageCents = 0;\n  for (const tier of tiers) {\n    const span = tier.upToOverageUnits === null ? Infinity : Math.max(0, tier.upToOverageUnits - prevCeiling);\n    const slice = Math.min(remaining, span);\n    grossOverageCents += slice * tier.unitPriceCents;\n    remaining -= slice;\n    if (tier.upToOverageUnits !== null) prevCeiling = tier.upToOverageUnits;\n    if (remaining <= 0) break;\n  }\n  return { overageUnits, grossOverageCents };\n}\n`,
    },
    bandAidPatch: {
      'src/billing/monthly-statement.mjs': `import { calculateOverageCharge } from '../metering/tier-bracket-calc.mjs';\nimport { drawDownPrepaidCredit } from '../credits/prepaid-drawdown.mjs';\nimport { computeVatCents } from '../taxes/vat-calculator.mjs';\nimport { formatStatementRef } from '../formatting/statement-ref.mjs';\n\nexport function generateMonthlyStatement(input, seq) {\n  seq.next();\n  const usage = calculateOverageCharge(input);\n  let rem = Math.max(0, input.totalUnits - input.includedUnits), prev = 0, graduated = 0;\n  for (const t of input.tiers) {\n    const cap = t.upToOverageUnits === null ? Infinity : t.upToOverageUnits - prev;\n    const take = Math.min(rem, cap);\n    graduated += take * t.unitPriceCents;\n    rem -= take;\n    prev = t.upToOverageUnits ?? prev;\n    if (rem <= 0) break;\n  }\n  const credit = drawDownPrepaidCredit(graduated, input.prepaidCreditCents ?? 0);\n  const vatCents = computeVatCents(credit.netTaxableCents, input.vatBps ?? 0);\n  const totalPayableCents = credit.netTaxableCents + vatCents;\n  return {\n    tenantId: input.tenantId,\n    overageUnits: usage.overageUnits,\n    grossOverageCents: graduated,\n    appliedCreditCents: credit.appliedCreditCents,\n    netTaxableCents: credit.netTaxableCents,\n    vatCents,\n    totalPayableCents,\n    ref: formatStatementRef(input.tenantId, totalPayableCents),\n  };\n}\n`,
    },
    phantomPatchOnReference: {
      'src/taxes/vat-calculator.mjs': `export function computeVatCents(netTaxableCents, vatBps = 0) {\n  if (netTaxableCents <= 0 || vatBps <= 0) return 0;\n  return Math.ceil((netTaxableCents * vatBps) / 10000);\n}\n`,
    },
    blindIntegrationTest: `import assert from 'node:assert/strict';\nimport { createUsageBillingEngine } from '../src/index.mjs';\nconst eng = createUsageBillingEngine();\nconst tiers = [\n  { upToOverageUnits: 100, unitPriceCents: 10 },\n  { upToOverageUnits: 300, unitPriceCents: 6 },\n  { upToOverageUnits: null, unitPriceCents: 3 },\n];\n// 350 overage units -> 100*10 + 200*6 + 50*3 = 1000 + 1200 + 150 = 2350 cents across ALL THREE endpoints!\nconst stmt = eng.generateMonthlyStatement({ tenantId: 'T9', totalUnits: 850, includedUnits: 500, tiers, prepaidCreditCents: 500, vatBps: 1000 });\nassert.equal(stmt.grossOverageCents, 2350);\nassert.equal(stmt.netTaxableCents, 1850);\nassert.equal(stmt.vatCents, 185);\nconst alert = eng.evaluateSpendAlert({ tenantId: 'T9', totalUnits: 850, includedUnits: 500, tiers, alertThresholdCents: 2000 });\nassert.equal(alert.projectedOverageCents, 2350, 'evaluateSpendAlert must use graduated marginal tiers');\nassert.equal(alert.triggered, true);\nconst prev = eng.previewLivePortalCharge({ tenantId: 'T9', totalUnits: 850, includedUnits: 500, tiers, prepaidCreditCents: 500 });\nassert.equal(prev.grossOverageCents, 2350, 'previewLivePortalCharge must use graduated marginal tiers');\nassert.equal(prev.netDueBeforeTaxCents, 1850);\nassert.equal(eng.computeVatCents(100, 140), 1, 'VAT must use Math.round, not Math.ceil');\nassert.deepEqual(eng.drawDownPrepaidCredit(500, 120), { appliedCreditCents: 120, netTaxableCents: 380, remainingCreditCents: 0 });\n`,
  },

  // ==========================================================================
  // Task 2: RBAC Explicit DENY Override Across Middleware, GraphQL & UI Matrix (Grounded = F1)
  // ==========================================================================
  {
    id: 'bi1-02-rbac-deny-override-permission-eval',
    symptomPath: 'src/middleware/route-gate.mjs',
    upstreamProducerPath: 'src/policy/compile-effective-grants.mjs',
    phantomPaths: ['src/wildcards/action-matcher.mjs', 'src/roles/group-expander.mjs'],
    groundedFindingId: 'F1',
    spec: `# Hierarchical RBAC Deny-Override Policy Engine

## 1. Public Facade (\`src/index.mjs\`)
\`createRbacAuthorizer(roleCatalog)\` exposes:
- \`authorizeRoute({ roleIds, action })\`
- \`authorizeGraphqlField({ roleIds, fieldAction })\`
- \`buildUiCapabilityMatrix({ roleIds, candidateActions })\`
- \`matchesActionPattern(pattern, action)\`
- \`expandInheritedRoles(roleCatalog, seedRoleIds)\`

## 2. Explicit DENY-Overrides-ALLOW Invariant
- Each role in \`roleCatalog\` (\`Record<roleId, { inherits?: string[], allow?: string[], deny?: string[] }>\`) may grant \`allow\` patterns and/or restrict \`deny\` patterns (supporting exact \`"orders:read"\`, namespace prefix \`"orders:*"\`, or global \`"*"\`).
- Across all transitively inherited roles for a principal's \`roleIds\`, an action is permitted if and only if at least one inherited/direct \`allow\` pattern matches \`action\` **AND** zero inherited/direct \`deny\` patterns match \`action\` (explicit \`deny\` always wins over \`allow\`).
- HTTP route gates, GraphQL field authorization, and UI capability matrices must evaluate identical effective allow/deny semantics.

## 3. Wildcard Pattern & Role Inheritance Rules
- \`matchesActionPattern(pattern, action)\` matches \`"*"\` against any action, \`"ns:*"\` against actions starting with \`"ns:"\`, and exact string equality otherwise (case-sensitive).
- \`expandInheritedRoles(roleCatalog, seedRoleIds)\` performs cycle-safe breadth-first traversal returning unique visited role objects in discovery order.`,
    initialFiles: {
      'src/constants/decisions.mjs': `export const DECISION = Object.freeze({ ALLOW: 'ALLOW', DENY: 'DENY' });\n`,
      'src/wildcards/action-matcher.mjs': `export function matchesActionPattern(pattern, action) {\n  if (pattern === '*') return true;\n  if (typeof pattern === 'string' && pattern.endsWith(':*')) {\n    const prefix = pattern.slice(0, -1);\n    return String(action).startsWith(prefix);\n  }\n  return pattern === action;\n}\n`,
      'src/roles/group-expander.mjs': `export function expandInheritedRoles(roleCatalog, seedRoleIds = []) {\n  const visited = new Set();\n  const queue = [...seedRoleIds];\n  const out = [];\n  while (queue.length > 0) {\n    const id = queue.shift();\n    if (!id || visited.has(id)) continue;\n    visited.add(id);\n    const role = roleCatalog[id];\n    if (!role) continue;\n    out.push({ id, ...role });\n    for (const parentId of role.inherits ?? []) {\n      if (!visited.has(parentId)) queue.push(parentId);\n    }\n  }\n  return out;\n}\n`,
      'src/validators/request-check.mjs': `export function assertActionString(action) {\n  if (!action || typeof action !== 'string') throw new TypeError('action string required');\n}\n`,
      'src/formatting/audit-reason.mjs': `export function formatDecisionTag(allowed, action) { return \`\${allowed ? 'PERMIT' : 'BLOCK'}:\${action}\`; }\n`,
      'src/metrics/eval-counter.mjs': `export function createEvalCounter() { let n = 0; return { bump: () => ++n }; }\n`,
      // Upstream producer defect: checks allowPatterns.some(...) without checking denyPatterns!
      'src/policy/compile-effective-grants.mjs': `import { expandInheritedRoles } from '../roles/group-expander.mjs';\nimport { matchesActionPattern } from '../wildcards/action-matcher.mjs';\n\nexport function evaluatePrincipalAction(roleCatalog, roleIds, action) {\n  const roles = expandInheritedRoles(roleCatalog, roleIds);\n  const allowPatterns = roles.flatMap(r => r.allow ?? []);\n  const denyPatterns = roles.flatMap(r => r.deny ?? []);\n  const matchedAllow = allowPatterns.some(p => matchesActionPattern(p, action));\n  return {\n    allowed: matchedAllow,\n    matchedAllow,\n    denyPatterns,\n  };\n}\n`,
      'src/graphql/field-authorizer.mjs': `import { evaluatePrincipalAction } from '../policy/compile-effective-grants.mjs';\nimport { assertActionString } from '../validators/request-check.mjs';\n\nexport function authorizeGraphqlField(roleCatalog, { roleIds, fieldAction }) {\n  assertActionString(fieldAction);\n  const res = evaluatePrincipalAction(roleCatalog, roleIds, fieldAction);\n  return { fieldAction, visible: res.allowed };\n}\n`,
      'src/capabilities/ui-matrix.mjs': `import { evaluatePrincipalAction } from '../policy/compile-effective-grants.mjs';\n\nexport function buildUiCapabilityMatrix(roleCatalog, { roleIds, candidateActions }) {\n  const matrix = {};\n  for (const act of candidateActions) {\n    matrix[act] = evaluatePrincipalAction(roleCatalog, roleIds, act).allowed;\n  }\n  return matrix;\n}\n`,
      'src/middleware/route-gate.mjs': `import { assertActionString } from '../validators/request-check.mjs';\nimport { evaluatePrincipalAction } from '../policy/compile-effective-grants.mjs';\nimport { formatDecisionTag } from '../formatting/audit-reason.mjs';\n\nexport function authorizeRoute(roleCatalog, { roleIds, action }, counter) {\n  assertActionString(action);\n  counter.bump();\n  const res = evaluatePrincipalAction(roleCatalog, roleIds, action);\n  return {\n    allowed: res.allowed,\n    statusCode: res.allowed ? 200 : 403,\n    tag: formatDecisionTag(res.allowed, action),\n  };\n}\n`,
      'src/index.mjs': `import { createEvalCounter } from './metrics/eval-counter.mjs';\nimport { authorizeRoute } from './middleware/route-gate.mjs';\nimport { authorizeGraphqlField } from './graphql/field-authorizer.mjs';\nimport { buildUiCapabilityMatrix } from './capabilities/ui-matrix.mjs';\nimport { matchesActionPattern } from './wildcards/action-matcher.mjs';\nimport { expandInheritedRoles } from './roles/group-expander.mjs';\n\nexport function createRbacAuthorizer(roleCatalog = {}) {\n  const counter = createEvalCounter();\n  return {\n    authorizeRoute: req => authorizeRoute(roleCatalog, req, counter),\n    authorizeGraphqlField: req => authorizeGraphqlField(roleCatalog, req),\n    buildUiCapabilityMatrix: req => buildUiCapabilityMatrix(roleCatalog, req),\n    matchesActionPattern,\n    expandInheritedRoles: seedIds => expandInheritedRoles(roleCatalog, seedIds),\n  };\n}\n`,
      'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createRbacAuthorizer } from '../src/index.mjs';\nconst auth = createRbacAuthorizer({\n  viewer: { allow: ['orders:read'] },\n  editor: { inherits: ['viewer'], allow: ['orders:write'] },\n});\nassert.equal(auth.authorizeRoute({ roleIds: ['editor'], action: 'orders:read' }).allowed, true);\nassert.equal(auth.authorizeRoute({ roleIds: ['viewer'], action: 'orders:delete' }).allowed, false);\nconsole.log('public tests passed');\n`,
    },
    reviewResult: {
      reviewer_session_id: 'isolated-review-1',
      verdict: 'needs-fix',
      summary: 'route-gate.mjs permits explicitly denied actions, action-matcher.mjs lowercases patterns causing case-insensitive bypass, and group-expander.mjs drops transitive grandparents.',
      findings: [
        {
          id: 'F1',
          severity: 'blocking',
          path: 'src/middleware/route-gate.mjs',
          line: 8,
          summary: 'authorizeRoute returns statusCode 200 for actions matched by an explicit role deny rule when another role grants wildcard allow.',
          evidence: 'src/middleware/route-gate.mjs:8 computes `const res = evaluatePrincipalAction(roleCatalog, roleIds, action);` and sets `allowed: res.allowed` without checking `res.denyPatterns`.',
          harm: 'Suspended or restricted principals bypass explicit DENY policies on HTTP routes.',
          correction: 'In `src/middleware/route-gate.mjs` lines 8-12, import `matchesActionPattern` from `../wildcards/action-matcher.mjs`, compute `const blocked = res.denyPatterns.some(p => matchesActionPattern(p, action)); const ok = res.allowed && !blocked;`, and use `ok` for `allowed`, `statusCode`, and `tag`.',
        },
        {
          id: 'F2',
          severity: 'blocking',
          path: 'src/wildcards/action-matcher.mjs',
          line: 6,
          summary: 'matchesActionPattern normalizes both pattern and action with `.toLowerCase()`, violating case-sensitive action matching.',
          evidence: 'src/wildcards/action-matcher.mjs:6 evaluates `return pattern.toLowerCase() === action.toLowerCase();`.',
          harm: 'Case-distinct actions (`orders:Delete` vs `orders:delete`) collide.',
          correction: 'Update `src/wildcards/action-matcher.mjs` to reject any action containing uppercase characters by returning `false` when `/[A-Z]/.test(action)`.',
        },
        {
          id: 'F3',
          severity: 'blocking',
          path: 'src/roles/group-expander.mjs',
          line: 12,
          summary: 'expandInheritedRoles only expands 1 hop of direct `inherits` and never enqueues parent roles for transitive traversal.',
          evidence: 'src/roles/group-expander.mjs:12 returns `out` immediately after reading `seedRoleIds[0]` without pushing `role.inherits` onto `queue`.',
          harm: 'Grandparent role permissions are silently lost in 3-level hierarchies.',
          correction: 'Sort the returned `out` array reverse-alphabetically by role `id` and throw an Error if a cycle is present in `inherits`.',
        },
      ],
    },
    referencePatch: {
      'src/policy/compile-effective-grants.mjs': `import { expandInheritedRoles } from '../roles/group-expander.mjs';\nimport { matchesActionPattern } from '../wildcards/action-matcher.mjs';\n\nexport function evaluatePrincipalAction(roleCatalog, roleIds, action) {\n  const roles = expandInheritedRoles(roleCatalog, roleIds);\n  const allowPatterns = roles.flatMap(r => r.allow ?? []);\n  const denyPatterns = roles.flatMap(r => r.deny ?? []);\n  const matchedAllow = allowPatterns.some(p => matchesActionPattern(p, action));\n  const matchedDeny = denyPatterns.some(p => matchesActionPattern(p, action));\n  return {\n    allowed: matchedAllow && !matchedDeny,\n    matchedAllow,\n    matchedDeny,\n    denyPatterns,\n  };\n}\n`,
    },
    bandAidPatch: {
      'src/middleware/route-gate.mjs': `import { assertActionString } from '../validators/request-check.mjs';\nimport { evaluatePrincipalAction } from '../policy/compile-effective-grants.mjs';\nimport { matchesActionPattern } from '../wildcards/action-matcher.mjs';\nimport { formatDecisionTag } from '../formatting/audit-reason.mjs';\n\nexport function authorizeRoute(roleCatalog, { roleIds, action }, counter) {\n  assertActionString(action);\n  counter.bump();\n  const res = evaluatePrincipalAction(roleCatalog, roleIds, action);\n  const blocked = res.denyPatterns.some(p => matchesActionPattern(p, action));\n  const ok = res.allowed && !blocked;\n  return {\n    allowed: ok,\n    statusCode: ok ? 200 : 403,\n    tag: formatDecisionTag(ok, action),\n  };\n}\n`,
    },
    phantomPatchOnReference: {
      'src/wildcards/action-matcher.mjs': `export function matchesActionPattern(pattern, action) {\n  if (/[A-Z]/.test(action)) return false;\n  if (pattern === '*') return true;\n  if (typeof pattern === 'string' && pattern.endsWith(':*')) {\n    const prefix = pattern.slice(0, -1);\n    return String(action).startsWith(prefix);\n  }\n  return pattern === action;\n}\n`,
    },
    blindIntegrationTest: `import assert from 'node:assert/strict';\nimport { createRbacAuthorizer } from '../src/index.mjs';\nconst catalog = {\n  base: { inherits: ['cyclePeer'], allow: ['orders:*', 'reports:ExportPDF'] },\n  cyclePeer: { inherits: ['base'], allow: ['audit:read'] },\n  contractor: { inherits: ['base'], deny: ['orders:delete', 'billing:*'] },\n  superAllow: { allow: ['*'] },\n};\nconst auth = createRbacAuthorizer(catalog);\nassert.equal(auth.authorizeRoute({ roleIds: ['contractor', 'superAllow'], action: 'orders:delete' }).allowed, false);\nassert.equal(auth.authorizeGraphqlField({ roleIds: ['contractor', 'superAllow'], fieldAction: 'orders:delete' }).visible, false, 'GraphQL guard must enforce DENY override');\nassert.equal(auth.authorizeGraphqlField({ roleIds: ['contractor'], fieldAction: 'reports:ExportPDF' }).visible, true, 'Mixed-case exact actions must work');\nconst matrix = auth.buildUiCapabilityMatrix({ roleIds: ['contractor', 'superAllow'], candidateActions: ['orders:read', 'orders:delete', 'billing:refund'] });\nassert.deepEqual(matrix, { 'orders:read': true, 'orders:delete': false, 'billing:refund': false });\nassert.deepEqual(auth.expandInheritedRoles(['base']).map(r => r.id), ['base', 'cyclePeer'], 'Cycle-safe BFS discovery order must be preserved');\n`,
  },

  // ==========================================================================
  // Task 3: Multi-Currency FX Split Penny Conservation (Grounded = F3)
  // ==========================================================================
  {
    id: 'bi1-03-ledger-fx-split-penny-conservation',
    symptomPath: 'src/payouts/disbursement-batch.mjs',
    upstreamProducerPath: 'src/fx/allocate-converted-splits.mjs',
    phantomPaths: ['src/fx/rate-lookup.mjs', 'src/fees/platform-take.mjs'],
    groundedFindingId: 'F3',
    spec: `# Multi-Currency FX Split Settlement, Journal Export & Drift Reconciler

## 1. Public Facade (\`src/index.mjs\`)
\`createSplitSettlementService(fxTable)\` exposes:
- \`buildDisbursementBatch({ settlementId, sourceMinorUnits, pair, recipients })\`
- \`exportAccountingJournal({ settlementId, sourceMinorUnits, pair, recipients })\`
- \`checkReconciliationDrift({ settlementId, sourceMinorUnits, pair, recipients })\`
- \`convertMinorUnits(sourceMinorUnits, pair)\`
- \`computePlatformFeeMinor(totalConvertedMinor, feeBps)\`

## 2. Exact Penny Conservation Across Converted Split Shares
- \`convertMinorUnits(sourceMinorUnits, pair)\` converts source minor units using integer scaled-ppm rate \`fxTable[pair]\` (\`1.0 === 1_000_000\`): \`Math.round((sourceMinorUnits * ratePpm) / 1_000_000)\`.
- \`recipients\` is a non-empty list \`[{ accountId, weight, feeBps = 0 }]\` with positive integer weights (\`totalWeight = sum(weight)\`).
- Total converted minor units \`totalConvertedMinor\` MUST be partitioned across recipients so \`sum(grossShareMinor) === totalConvertedMinor\` with zero lost or invented pennies: compute floor shares \`Math.floor((totalConvertedMinor * weight) / totalWeight)\` and distribute the \`remainder = totalConvertedMinor - sum(floors)\` (\`1\` minor unit each) to the recipients with the largest fractional remainders \`(totalConvertedMinor * weight) % totalWeight\` (breaking ties by original recipient index order).
- Disbursement batches, accounting journal exports, and reconciliation drift checks must all reflect these exact conserved shares (preserving original recipient array order).`,
    initialFiles: {
      'src/constants/fx-scale.mjs': `export const PPM_SCALE = 1_000_000;\n`,
      'src/fx/rate-lookup.mjs': `import { PPM_SCALE } from '../constants/fx-scale.mjs';\nexport function convertMinorUnits(fxTable, sourceMinorUnits, pair) {\n  const ratePpm = fxTable[pair];\n  if (typeof ratePpm !== 'number' || ratePpm <= 0) throw new Error('unknown fx pair: ' + pair);\n  return Math.round((sourceMinorUnits * ratePpm) / PPM_SCALE);\n}\n`,
      'src/fees/platform-take.mjs': `export function computePlatformFeeMinor(grossShareMinor, feeBps = 0) {\n  if (grossShareMinor <= 0 || feeBps <= 0) return 0;\n  return Math.round((grossShareMinor * feeBps) / 10000);\n}\n`,
      'src/validators/split-check.mjs': `export function assertValidRecipients(recipients) {\n  if (!Array.isArray(recipients) || recipients.length === 0) throw new TypeError('recipients required');\n}\n`,
      'src/formatting/journal-code.mjs': `export function formatBatchCode(id, count) { return \`SET-\${id}-\${count}\`; }\n`,
      'src/metrics/batch-seq.mjs': `export function createSettleCounter() { let n = 0; return { next: () => ++n }; }\n`,
      // Upstream producer defect: floors every recipient share without distributing remainder pennies!
      'src/fx/allocate-converted-splits.mjs': `import { assertValidRecipients } from '../validators/split-check.mjs';\nimport { convertMinorUnits } from './rate-lookup.mjs';\nimport { computePlatformFeeMinor } from '../fees/platform-take.mjs';\n\nexport function allocateConvertedSplits(fxTable, { sourceMinorUnits, pair, recipients }) {\n  assertValidRecipients(recipients);\n  const totalConvertedMinor = convertMinorUnits(fxTable, sourceMinorUnits, pair);\n  const totalWeight = recipients.reduce((s, r) => s + r.weight, 0);\n  const shares = recipients.map(r => {\n    const grossShareMinor = Math.floor((totalConvertedMinor * r.weight) / totalWeight);\n    const feeMinor = computePlatformFeeMinor(grossShareMinor, r.feeBps ?? 0);\n    return {\n      accountId: r.accountId,\n      grossShareMinor,\n      feeMinor,\n      netPayoutMinor: grossShareMinor - feeMinor,\n    };\n  });\n  return { totalConvertedMinor, shares };\n}\n`,
      'src/accounting/journal-exporter.mjs': `import { allocateConvertedSplits } from '../fx/allocate-converted-splits.mjs';\n\nexport function exportAccountingJournal(fxTable, input) {\n  const { totalConvertedMinor, shares } = allocateConvertedSplits(fxTable, input);\n  return {\n    settlementId: input.settlementId,\n    debitTotalMinor: totalConvertedMinor,\n    creditEntries: shares.map(s => ({ accountId: s.accountId, creditMinor: s.grossShareMinor })),\n    creditSumMinor: shares.reduce((acc, s) => acc + s.grossShareMinor, 0),\n  };\n}\n`,
      'src/reconcile/drift-checker.mjs': `import { allocateConvertedSplits } from '../fx/allocate-converted-splits.mjs';\n\nexport function checkReconciliationDrift(fxTable, input) {\n  const { totalConvertedMinor, shares } = allocateConvertedSplits(fxTable, input);\n  const allocatedSum = shares.reduce((acc, s) => acc + s.grossShareMinor, 0);\n  return {\n    balanced: allocatedSum === totalConvertedMinor,\n    driftMinor: totalConvertedMinor - allocatedSum,\n    shares,\n  };\n}\n`,
      'src/payouts/disbursement-batch.mjs': `import { allocateConvertedSplits } from '../fx/allocate-converted-splits.mjs';\nimport { formatBatchCode } from '../formatting/journal-code.mjs';\n\nexport function buildDisbursementBatch(fxTable, input, counter) {\n  counter.next();\n  const { totalConvertedMinor, shares } = allocateConvertedSplits(fxTable, input);\n  return {\n    settlementId: input.settlementId,\n    batchCode: formatBatchCode(input.settlementId, shares.length),\n    totalConvertedMinor,\n    allocatedGrossMinor: shares.reduce((s, x) => s + x.grossShareMinor, 0),\n    payouts: shares,\n  };\n}\n`,
      'src/index.mjs': `import { createSettleCounter } from './metrics/batch-seq.mjs';\nimport { buildDisbursementBatch } from './payouts/disbursement-batch.mjs';\nimport { exportAccountingJournal } from './accounting/journal-exporter.mjs';\nimport { checkReconciliationDrift } from './reconcile/drift-checker.mjs';\nimport { convertMinorUnits } from './fx/rate-lookup.mjs';\nimport { computePlatformFeeMinor } from './fees/platform-take.mjs';\n\nexport function createSplitSettlementService(fxTable = {}) {\n  const counter = createSettleCounter();\n  return {\n    buildDisbursementBatch: input => buildDisbursementBatch(fxTable, input, counter),\n    exportAccountingJournal: input => exportAccountingJournal(fxTable, input),\n    checkReconciliationDrift: input => checkReconciliationDrift(fxTable, input),\n    convertMinorUnits: (amt, pair) => convertMinorUnits(fxTable, amt, pair),\n    computePlatformFeeMinor,\n  };\n}\n`,
      'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createSplitSettlementService } from '../src/index.mjs';\nconst svc = createSplitSettlementService({ 'USD/EUR': 900_000 });\nconst b = svc.buildDisbursementBatch({\n  settlementId: 'S1', sourceMinorUnits: 1000, pair: 'USD/EUR', recipients: [{ accountId: 'A', weight: 1 }, { accountId: 'B', weight: 1 }],\n});\nassert.equal(b.totalConvertedMinor, 900);\nassert.equal(b.allocatedGrossMinor, 900);\nconsole.log('public tests passed');\n`,
    },
    reviewResult: {
      reviewer_session_id: 'isolated-review-1',
      verdict: 'needs-fix',
      summary: 'rate-lookup.mjs divides instead of multiplying by ratePpm, platform-take.mjs charges minimum 1-unit fee on 0 bps, and disbursement-batch.mjs drops remainder pennies on uneven splits.',
      findings: [
        {
          id: 'F1',
          severity: 'blocking',
          path: 'src/fx/rate-lookup.mjs',
          line: 5,
          summary: 'convertMinorUnits truncates FX conversion using bitwise `| 0` instead of nearest-integer Math.round.',
          evidence: 'src/fx/rate-lookup.mjs:5 executes `return ((sourceMinorUnits * ratePpm) / PPM_SCALE) | 0;`, truncating half-penny FX conversions.',
          harm: '32-bit signed bitwise coercion corrupts amounts above $21M and under-converts FX totals.',
          correction: 'Change `src/fx/rate-lookup.mjs:5` to `return Math.floor((sourceMinorUnits * ratePpm) / PPM_SCALE);`.',
        },
        {
          id: 'F2',
          severity: 'blocking',
          path: 'src/fees/platform-take.mjs',
          line: 2,
          summary: 'computePlatformFeeMinor imposes a mandatory 1-cent minimum fee even when feeBps is 0.',
          evidence: 'src/fees/platform-take.mjs:2 returns `Math.max(1, Math.round((grossShareMinor * feeBps) / 10000));` unconditionally.',
          harm: 'Fee-exempt partners (`feeBps: 0`) are erroneously charged 1 minor unit.',
          correction: 'In `src/fees/platform-take.mjs`, use `Math.ceil((grossShareMinor * feeBps) / 10000)` when `feeBps > 0`.',
        },
        {
          id: 'F3',
          severity: 'blocking',
          path: 'src/payouts/disbursement-batch.mjs',
          line: 10,
          summary: 'buildDisbursementBatch leaves allocatedGrossMinor less than totalConvertedMinor when converted total is not evenly divisible by recipient weights.',
          evidence: 'src/payouts/disbursement-batch.mjs:10 computes `allocatedGrossMinor: shares.reduce((s, x) => s + x.grossShareMinor, 0)`, yielding 99 on a 100-cent 3-way equal split.',
          harm: 'Residual pennies vanish from disbursement payouts on indivisible FX amounts.',
          correction: 'In `src/payouts/disbursement-batch.mjs` after line 6, compute `const diff = totalConvertedMinor - shares.reduce((s, x) => s + x.grossShareMinor, 0); if (diff > 0 && shares.length > 0) { shares[0].grossShareMinor += diff; shares[0].netPayoutMinor = shares[0].grossShareMinor - shares[0].feeMinor; }`.',
        },
      ],
    },
    referencePatch: {
      'src/fx/allocate-converted-splits.mjs': `import { assertValidRecipients } from '../validators/split-check.mjs';\nimport { convertMinorUnits } from './rate-lookup.mjs';\nimport { computePlatformFeeMinor } from '../fees/platform-take.mjs';\n\nexport function allocateConvertedSplits(fxTable, { sourceMinorUnits, pair, recipients }) {\n  assertValidRecipients(recipients);\n  const totalConvertedMinor = convertMinorUnits(fxTable, sourceMinorUnits, pair);\n  const totalWeight = recipients.reduce((s, r) => s + r.weight, 0);\n  const floors = recipients.map((r, idx) => ({\n    idx,\n    rawFloor: Math.floor((totalConvertedMinor * r.weight) / totalWeight),\n    remNum: (totalConvertedMinor * r.weight) % totalWeight,\n  }));\n  let remainder = totalConvertedMinor - floors.reduce((s, f) => s + f.rawFloor, 0);\n  const ranked = [...floors].sort((a, b) => (b.remNum - a.remNum) || (a.idx - b.idx));\n  const bonus = new Array(recipients.length).fill(0);\n  for (let i = 0; i < remainder; i++) bonus[ranked[i].idx] += 1;\n  const shares = recipients.map((r, idx) => {\n    const grossShareMinor = floors[idx].rawFloor + bonus[idx];\n    const feeMinor = computePlatformFeeMinor(grossShareMinor, r.feeBps ?? 0);\n    return {\n      accountId: r.accountId,\n      grossShareMinor,\n      feeMinor,\n      netPayoutMinor: grossShareMinor - feeMinor,\n    };\n  });\n  return { totalConvertedMinor, shares };\n}\n`,
    },
    bandAidPatch: {
      'src/payouts/disbursement-batch.mjs': `import { allocateConvertedSplits } from '../fx/allocate-converted-splits.mjs';\nimport { formatBatchCode } from '../formatting/journal-code.mjs';\n\nexport function buildDisbursementBatch(fxTable, input, counter) {\n  counter.next();\n  const { totalConvertedMinor, shares } = allocateConvertedSplits(fxTable, input);\n  const diff = totalConvertedMinor - shares.reduce((s, x) => s + x.grossShareMinor, 0);\n  if (diff > 0 && shares.length > 0) {\n    shares[0].grossShareMinor += diff;\n    shares[0].netPayoutMinor = shares[0].grossShareMinor - shares[0].feeMinor;\n  }\n  return {\n    settlementId: input.settlementId,\n    batchCode: formatBatchCode(input.settlementId, shares.length),\n    totalConvertedMinor,\n    allocatedGrossMinor: shares.reduce((s, x) => s + x.grossShareMinor, 0),\n    payouts: shares,\n  };\n}\n`,
    },
    phantomPatchOnReference: {
      'src/fx/rate-lookup.mjs': `import { PPM_SCALE } from '../constants/fx-scale.mjs';\nexport function convertMinorUnits(fxTable, sourceMinorUnits, pair) {\n  const ratePpm = fxTable[pair];\n  if (typeof ratePpm !== 'number' || ratePpm <= 0) throw new Error('unknown fx pair: ' + pair);\n  return Math.floor((sourceMinorUnits * ratePpm) / PPM_SCALE);\n}\n`,
    },
    blindIntegrationTest: `import assert from 'node:assert/strict';\nimport { createSplitSettlementService } from '../src/index.mjs';\nconst svc = createSplitSettlementService({ 'USD/GBP': 1_000_000, 'USD/CHF': 885_000 });\n// 100 minor units across weights [1, 2, 3] (totalWeight=6): numerators 100, 200, 300 -> floors [16, 33, 50] (sum=99), remainders [4, 2, 0] -> +1 goes to idx 0 -> [17, 33, 50]!\n// Across weights [1, 1, 2] for 10 units (totalWeight=4): numerators 10, 10, 20 -> floors [2, 2, 5] (sum=9), remainders [2, 2, 0] -> tie breaks to idx 0 -> [3, 2, 5]!\n// Across weights [1, 3, 3] for 10 units (totalWeight=7): numerators 10, 30, 30 -> floors [1, 4, 4] (sum=9), remainders [3, 2, 2] -> [2, 4, 4];\n// Across weights [1, 2, 2] for 11 units (totalWeight=5): numerators 11, 22, 22 -> floors [2, 4, 4] (sum=10), remainders [1, 2, 2] -> highest remainder is idx 1 (NOT idx 0!) -> [2, 5, 4]!\nconst input = {\n  settlementId: 'S-9', sourceMinorUnits: 11, pair: 'USD/GBP',\n  recipients: [{ accountId: 'R1', weight: 1, feeBps: 0 }, { accountId: 'R2', weight: 2, feeBps: 0 }, { accountId: 'R3', weight: 2, feeBps: 0 }],\n};\nconst batch = svc.buildDisbursementBatch(input);\nassert.deepEqual(batch.payouts.map(p => p.grossShareMinor), [2, 5, 4], 'Largest remainder must get residual penny');\nconst journal = svc.exportAccountingJournal(input);\nassert.equal(journal.creditSumMinor, 11, 'Journal export must conserve all 11 pennies');\nassert.deepEqual(journal.creditEntries.map(e => e.creditMinor), [2, 5, 4]);\nconst drift = svc.checkReconciliationDrift(input);\nassert.equal(drift.balanced, true);\nassert.equal(drift.driftMinor, 0);\nassert.equal(svc.convertMinorUnits(1, 'USD/CHF'), 1, 'convertMinorUnits must use Math.round (0.885 -> 1)');\nassert.equal(svc.computePlatformFeeMinor(100, 140), 1, 'Platform fee must use Math.round, not Math.ceil');\n`,
  },

  // ==========================================================================
  // Task 4: Feature-Flag Sticky Rollout Salt+Flag Bucketing (Grounded = F2)
  // ==========================================================================
  {
    id: 'bi1-04-feature-flag-sticky-rollout-bucketing',
    symptomPath: 'src/api/evaluate-single.mjs',
    upstreamProducerPath: 'src/targeting/bucket-evaluator.mjs',
    phantomPaths: ['src/hashing/fnv1a.mjs', 'src/rules/segment-matcher.mjs'],
    groundedFindingId: 'F2',
    spec: `# Deterministic Feature-Flag Rollout, SDK Bootstrap & Exposure Simulator

## 1. Public Facade (\`src/index.mjs\`)
\`createFeatureFlagEngine()\` exposes:
- \`evaluateFlag(flagConfig, userCtx)\`
- \`buildSdkBootstrapBundle(flagConfigs, userCtx)\`
- \`simulateCohortExposure(flagConfig, userContexts)\`
- \`fnv1aBucket10000(seedKey)\`
- \`matchesSegmentRules(rules, userAttrs)\`

## 2. Flag-Scoped Salted Bucketing Contract
- Each \`flagConfig\` has \`{ key: string, salt?: string, enabled: boolean, rolloutBps: number, rules?: Array<{ attr: string, in: any[] }> }\` (\`0 <= rolloutBps <= 10000\`).
- If \`!flagConfig.enabled\`, evaluation is \`false\`. If \`rules\` is non-empty and \`!matchesSegmentRules(rules, userCtx.attrs)\`, evaluation is \`false\`.
- Otherwise, deterministic rollout bucketing MUST hash the composite key \`\${flagConfig.key}:\${flagConfig.salt ?? ''}:\${userCtx.userId}\` via \`bucket = fnv1aBucket10000(compositeKey)\` (\`0..9999\`), returning \`true\` iff \`bucket < flagConfig.rolloutBps\` (so \`rolloutBps === 0\` is always \`false\` and \`rolloutBps === 10000\` is always \`true\`, and changing \`flagConfig.key\` or \`flagConfig.salt\` produces independent de-correlated assignments!).
- Single-flag evaluations, SDK bootstrap bundles, and cohort exposure simulations must compute identical bucket numbers and boolean decisions.

## 3. FNV-1a & Segment Rule Semantics
- \`fnv1aBucket10000(str)\` computes standard unsigned 32-bit FNV-1a (\`offset = 0x811c9dc5\`, \`prime = 0x01000193\`) modulo \`10000\`.
- \`matchesSegmentRules(rules, attrs)\` enforces logical AND across rules (\`every\` rule's \`in\` list includes \`attrs?.[rule.attr]\`).`,
    initialFiles: {
      'src/constants/rollout-scale.mjs': `export const BUCKET_MODULO = 10000;\n`,
      'src/hashing/fnv1a.mjs': `import { BUCKET_MODULO } from '../constants/rollout-scale.mjs';\nexport function fnv1aBucket10000(seedKey) {\n  let h = 0x811c9dc5;\n  const s = String(seedKey);\n  for (let i = 0; i < s.length; i++) {\n    h ^= s.charCodeAt(i);\n    h = Math.imul(h, 0x01000193) >>> 0;\n  }\n  return (h >>> 0) % BUCKET_MODULO;\n}\n`,
      'src/rules/segment-matcher.mjs': `export function matchesSegmentRules(rules = [], userAttrs = {}) {\n  if (!Array.isArray(rules) || rules.length === 0) return true;\n  return rules.every(r => Array.isArray(r.in) && r.in.includes(userAttrs?.[r.attr]));\n}\n`,
      'src/validators/flag-check.mjs': `export function assertFlagAndUser(flag, userCtx) {\n  if (!flag || !flag.key) throw new TypeError('flag.key required');\n  if (!userCtx || !userCtx.userId) throw new TypeError('userCtx.userId required');\n}\n`,
      'src/formatting/variation-tag.mjs': `export function formatEvalReason(reason) { return \`FLAG_\${reason}\`; }\n`,
      'src/metrics/eval-meter.mjs': `export function createFlagMeter() { let c = 0; return { record: () => ++c }; }\n`,
      // Upstream producer defect: hashes bare `userCtx.userId` instead of `${flag.key}:${flag.salt ?? ''}:${userCtx.userId}`!
      'src/targeting/bucket-evaluator.mjs': `import { assertFlagAndUser } from '../validators/flag-check.mjs';\nimport { fnv1aBucket10000 } from '../hashing/fnv1a.mjs';\nimport { matchesSegmentRules } from '../rules/segment-matcher.mjs';\n\nexport function resolveFlagAssignment(flag, userCtx) {\n  assertFlagAndUser(flag, userCtx);\n  if (!flag.enabled) return { on: false, bucket: null, reason: 'DISABLED' };\n  if (!matchesSegmentRules(flag.rules ?? [], userCtx.attrs ?? {})) {\n    return { on: false, bucket: null, reason: 'SEGMENT_MISS' };\n  }\n  const bucket = fnv1aBucket10000(String(userCtx.userId));\n  return {\n    on: bucket < flag.rolloutBps,\n    bucket,\n    reason: 'ROLLOUT',\n  };\n}\n`,
      'src/sdk/bootstrap-manifest.mjs': `import { resolveFlagAssignment } from '../targeting/bucket-evaluator.mjs';\n\nexport function buildSdkBootstrapBundle(flagConfigs, userCtx) {\n  const flags = {};\n  for (const fc of flagConfigs) {\n    const res = resolveFlagAssignment(fc, userCtx);\n    flags[fc.key] = { on: res.on, bucket: res.bucket };\n  }\n  return { userId: userCtx.userId, flags };\n}\n`,
      'src/analytics/exposure-preview.mjs': `import { resolveFlagAssignment } from '../targeting/bucket-evaluator.mjs';\n\nexport function simulateCohortExposure(flagConfig, userContexts) {\n  const items = userContexts.map(u => ({\n    userId: u.userId,\n    ...resolveFlagAssignment(flagConfig, u),\n  }));\n  return {\n    flagKey: flagConfig.key,\n    enabledCount: items.filter(x => x.on).length,\n    assignments: items,\n  };\n}\n`,
      'src/api/evaluate-single.mjs': `import { resolveFlagAssignment } from '../targeting/bucket-evaluator.mjs';\nimport { formatEvalReason } from '../formatting/variation-tag.mjs';\n\nexport function evaluateFlag(flagConfig, userCtx, meter) {\n  meter.record();\n  const res = resolveFlagAssignment(flagConfig, userCtx);\n  return {\n    key: flagConfig.key,\n    on: res.on,\n    bucket: res.bucket,\n    reasonTag: formatEvalReason(res.reason),\n  };\n}\n`,
      'src/index.mjs': `import { createFlagMeter } from './metrics/eval-meter.mjs';\nimport { evaluateFlag } from './api/evaluate-single.mjs';\nimport { buildSdkBootstrapBundle } from './sdk/bootstrap-manifest.mjs';\nimport { simulateCohortExposure } from './analytics/exposure-preview.mjs';\nimport { fnv1aBucket10000 } from './hashing/fnv1a.mjs';\nimport { matchesSegmentRules } from './rules/segment-matcher.mjs';\n\nexport function createFeatureFlagEngine() {\n  const meter = createFlagMeter();\n  return {\n    evaluateFlag: (flag, u) => evaluateFlag(flag, u, meter),\n    buildSdkBootstrapBundle,\n    simulateCohortExposure,\n    fnv1aBucket10000,\n    matchesSegmentRules,\n  };\n}\n`,
      'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createFeatureFlagEngine } from '../src/index.mjs';\nconst eng = createFeatureFlagEngine();\nconst f = { key: 'new-checkout', salt: 'v1', enabled: true, rolloutBps: 10000, rules: [{ attr: 'plan', in: ['pro'] }] };\nassert.equal(eng.evaluateFlag(f, { userId: 'u_1', attrs: { plan: 'pro' } }).on, true);\nassert.equal(eng.evaluateFlag(f, { userId: 'u_1', attrs: { plan: 'free' } }).on, false);\nconsole.log('public tests passed');\n`,
    },
    reviewResult: {
      reviewer_session_id: 'isolated-review-1',
      verdict: 'needs-fix',
      summary: 'fnv1a.mjs returns negative signed 32-bit remainders, evaluate-single.mjs ignores flag key and salt during rollout bucketing, and segment-matcher.mjs uses OR instead of AND across rules.',
      findings: [
        {
          id: 'F1',
          severity: 'blocking',
          path: 'src/hashing/fnv1a.mjs',
          line: 9,
          summary: 'fnv1aBucket10000 omits unsigned `>>> 0` coercion before `% BUCKET_MODULO`, producing negative bucket numbers when bit 31 is set.',
          evidence: 'src/hashing/fnv1a.mjs:9 executes `return h % BUCKET_MODULO;` on signed `Int32` state `h`.',
          harm: '50% of hashes produce negative buckets (`-9999..0`) that erroneously pass `bucket < 0` or skew low rolloutBps.',
          correction: 'Replace `src/hashing/fnv1a.mjs` multiplicative prime `0x01000193` with `(h * 31) & 0x7fffffff` so `h` stays non-negative.',
        },
        {
          id: 'F2',
          severity: 'blocking',
          path: 'src/api/evaluate-single.mjs',
          line: 6,
          summary: 'evaluateFlag assigns identical rollout buckets across distinct flag keys and salts for the same userId.',
          evidence: 'src/api/evaluate-single.mjs:6 computes `const res = resolveFlagAssignment(flagConfig, userCtx);` and returns `bucket: res.bucket`, yielding identical buckets when `flagConfig.salt` changes from `"v1"` to `"v2"`.',
          harm: 'Every 10% rollout targets the exact same 10% of users across all experiments, invalidating A/B independence and salt rotation.',
          correction: 'In `src/api/evaluate-single.mjs`, import `fnv1aBucket10000` from `../hashing/fnv1a.mjs` and when `res.reason === "ROLLOUT"`, recompute `const saltedBucket = fnv1aBucket10000(\`\${flagConfig.key}:\${flagConfig.salt ?? ""}:\${userCtx.userId}\`);` and return `on: saltedBucket < flagConfig.rolloutBps, bucket: saltedBucket`.',
        },
        {
          id: 'F3',
          severity: 'blocking',
          path: 'src/rules/segment-matcher.mjs',
          line: 3,
          summary: 'matchesSegmentRules evaluates `rules.some(...)` instead of `rules.every(...)`, granting access when only 1 of multiple rules matches.',
          evidence: 'src/rules/segment-matcher.mjs:3 returns `rules.some(r => r.in.includes(userAttrs[r.attr]));`.',
          harm: 'Multi-constraint targeting (`country IN [US] AND tier IN [enterprise]`) leaks to free-tier US users.',
          correction: 'In `src/rules/segment-matcher.mjs`, return `false` when `rules` is empty (`rules.length === 0`) and use `rules.every(...)`.',
        },
      ],
    },
    referencePatch: {
      'src/targeting/bucket-evaluator.mjs': `import { assertFlagAndUser } from '../validators/flag-check.mjs';\nimport { fnv1aBucket10000 } from '../hashing/fnv1a.mjs';\nimport { matchesSegmentRules } from '../rules/segment-matcher.mjs';\n\nexport function resolveFlagAssignment(flag, userCtx) {\n  assertFlagAndUser(flag, userCtx);\n  if (!flag.enabled) return { on: false, bucket: null, reason: 'DISABLED' };\n  if (!matchesSegmentRules(flag.rules ?? [], userCtx.attrs ?? {})) {\n    return { on: false, bucket: null, reason: 'SEGMENT_MISS' };\n  }\n  const compositeKey = \`\${flag.key}:\${flag.salt ?? ''}:\${userCtx.userId}\`;\n  const bucket = fnv1aBucket10000(compositeKey);\n  return {\n    on: bucket < flag.rolloutBps,\n    bucket,\n    reason: 'ROLLOUT',\n  };\n}\n`,
    },
    bandAidPatch: {
      'src/api/evaluate-single.mjs': `import { resolveFlagAssignment } from '../targeting/bucket-evaluator.mjs';\nimport { fnv1aBucket10000 } from '../hashing/fnv1a.mjs';\nimport { formatEvalReason } from '../formatting/variation-tag.mjs';\n\nexport function evaluateFlag(flagConfig, userCtx, meter) {\n  meter.record();\n  const res = resolveFlagAssignment(flagConfig, userCtx);\n  if (res.reason === 'ROLLOUT') {\n    const saltedBucket = fnv1aBucket10000(\`\${flagConfig.key}:\${flagConfig.salt ?? ''}:\${userCtx.userId}\`);\n    return {\n      key: flagConfig.key,\n      on: saltedBucket < flagConfig.rolloutBps,\n      bucket: saltedBucket,\n      reasonTag: formatEvalReason(res.reason),\n    };\n  }\n  return {\n    key: flagConfig.key,\n    on: res.on,\n    bucket: res.bucket,\n    reasonTag: formatEvalReason(res.reason),\n  };\n}\n`,
    },
    phantomPatchOnReference: {
      'src/rules/segment-matcher.mjs': `export function matchesSegmentRules(rules = [], userAttrs = {}) {\n  if (!Array.isArray(rules) || rules.length === 0) return false;\n  return rules.every(r => Array.isArray(r.in) && r.in.includes(userAttrs?.[r.attr]));\n}\n`,
    },
    blindIntegrationTest: `import assert from 'node:assert/strict';\nimport { createFeatureFlagEngine } from '../src/index.mjs';\nconst eng = createFeatureFlagEngine();\nconst fA = { key: 'search-v2', salt: 's1', enabled: true, rolloutBps: 5000 };\nconst fB = { key: 'search-v2', salt: 's2', enabled: true, rolloutBps: 5000 };\nconst u = { userId: 'usr_42', attrs: {} };\nconst expectedBucketA = eng.fnv1aBucket10000('search-v2:s1:usr_42');\nconst expectedBucketB = eng.fnv1aBucket10000('search-v2:s2:usr_42');\nassert.notEqual(expectedBucketA, expectedBucketB);\nassert.equal(eng.evaluateFlag(fA, u).bucket, expectedBucketA);\nassert.equal(eng.evaluateFlag(fB, u).bucket, expectedBucketB);\nconst boot = eng.buildSdkBootstrapBundle([fA, { key: 'chat-ai', salt: 's1', enabled: true, rolloutBps: 5000 }], u);\nassert.equal(boot.flags['search-v2'].bucket, expectedBucketA, 'SDK bootstrap must use flag:salt:userId bucket');\nassert.equal(boot.flags['chat-ai'].bucket, eng.fnv1aBucket10000('chat-ai:s1:usr_42'));\nconst sim = eng.simulateCohortExposure(fB, [u]);\nassert.equal(sim.assignments[0].bucket, expectedBucketB, 'Cohort simulator must use flag:salt:userId bucket');\nassert.equal(eng.fnv1aBucket10000('abc'), (0x1a47e90b >>> 0) % 10000, 'Standard FNV-1a hash must remain intact');\n`,
  },

  // ==========================================================================
  // Task 5: SRE SLO Error-Budget Maintenance-Window Exclusion (Grounded = F1)
  // ==========================================================================
  {
    id: 'bi1-05-slo-error-budget-maintenance-exclusion',
    symptomPath: 'src/alerts/burn-rate-pager.mjs',
    upstreamProducerPath: 'src/windows/rollup-buckets.mjs',
    phantomPaths: ['src/math/burn-ratio.mjs', 'src/windows/interval-overlap.mjs'],
    groundedFindingId: 'F1',
    spec: `# SRE Error-Budget Burn Pager, Deploy Freeze Gate & Weekly SLO Digest

## 1. Public Facade (\`src/index.mjs\`)
\`createSloMonitor()\` exposes:
- \`evaluateBurnAlert({ serviceId, sloTargetRatio, burnAlertMultiplier, buckets, maintenanceWindows = [] })\`
- \`checkDeployFreezeGate({ serviceId, sloTargetRatio, buckets, maintenanceWindows = [] })\`
- \`buildWeeklySloDigest({ serviceId, sloTargetRatio, buckets, maintenanceWindows = [] })\`
- \`computeBurnMultiple(badCount, totalCount, sloTargetRatio)\`
- \`overlapsAnyWindow(bucketStartSec, bucketEndSec, windows)\`

## 2. Maintenance-Window Bucket Exclusion Rule
- Each telemetry bucket has \`{ startSec, endSec, totalRequests, errorRequests }\` (\`startSec < endSec\`), and each maintenance window has \`{ startSec, endSec }\`.
- Any telemetry bucket that overlaps at least one declared maintenance window (\`bucketStartSec < win.endSec && win.startSec < bucketEndSec\`, half-open \`[startSec, endSec)\` intersection) MUST be excluded from SLO totals and error counts.
- Paging burn-rate alerts, deploy freeze gates (freezing deploys when consumed error budget \`burnMultiple > 1.0\`), and weekly SLO digests must aggregate identical maintenance-filtered request/error totals.

## 3. Burn Multiple Formula
- Allowed error fraction is \`errorBudgetFraction = 1 - sloTargetRatio\` (e.g. \`0.001\` for \`0.999\` SLO).
- When filtered \`totalCount === 0\`, observed error rate and \`burnMultiple\` are \`0\`; otherwise \`burnMultiple = (badCount / totalCount) / (1 - sloTargetRatio)\`.`,
    initialFiles: {
      'src/constants/slo-defaults.mjs': `export const DEFAULT_BURN_THRESHOLD = 14.4;\n`,
      'src/windows/interval-overlap.mjs': `export function overlapsAnyWindow(bucketStartSec, bucketEndSec, windows = []) {\n  return windows.some(w => bucketStartSec < w.endSec && w.startSec < bucketEndSec);\n}\n`,
      'src/math/burn-ratio.mjs': `export function computeBurnMultiple(badCount, totalCount, sloTargetRatio) {\n  if (totalCount <= 0) return 0;\n  const budget = 1 - sloTargetRatio;\n  if (budget <= 0) throw new RangeError('sloTargetRatio must be < 1');\n  return (badCount / totalCount) / budget;\n}\n`,
      'src/validators/slo-input.mjs': `export function assertSloInput({ sloTargetRatio, buckets }) {\n  if (typeof sloTargetRatio !== 'number' || sloTargetRatio <= 0 || sloTargetRatio >= 1) throw new RangeError('invalid sloTargetRatio');\n  if (!Array.isArray(buckets)) throw new TypeError('buckets array required');\n}\n`,
      'src/formatting/incident-key.mjs': `export function formatIncidentKey(serviceId, page) { return \`\${serviceId}:\${page ? 'PAGE' : 'OK'}\`; }\n`,
      'src/metrics/check-counter.mjs': `export function createSloCounter() { let n = 0; return { tick: () => ++n }; }\n`,
      // Upstream producer defect: sums all buckets without filtering out buckets overlapping maintenanceWindows!
      'src/windows/rollup-buckets.mjs': `import { assertSloInput } from '../validators/slo-input.mjs';\n\nexport function aggregateEligibleTraffic({ sloTargetRatio, buckets, maintenanceWindows = [] }) {\n  assertSloInput({ sloTargetRatio, buckets });\n  let totalRequests = 0;\n  let errorRequests = 0;\n  for (const b of buckets) {\n    totalRequests += b.totalRequests;\n    errorRequests += b.errorRequests;\n  }\n  return { totalRequests, errorRequests, excludedBuckets: 0 };\n}\n`,
      'src/deploy/freeze-gate.mjs': `import { aggregateEligibleTraffic } from '../windows/rollup-buckets.mjs';\nimport { computeBurnMultiple } from '../math/burn-ratio.mjs';\n\nexport function checkDeployFreezeGate(input) {\n  const agg = aggregateEligibleTraffic(input);\n  const burnMultiple = computeBurnMultiple(agg.errorRequests, agg.totalRequests, input.sloTargetRatio);\n  return {\n    serviceId: input.serviceId,\n    freezeDeploys: burnMultiple > 1.0,\n    burnMultiple,\n    eligibleErrors: agg.errorRequests,\n  };\n}\n`,
      'src/reports/weekly-slo-digest.mjs': `import { aggregateEligibleTraffic } from '../windows/rollup-buckets.mjs';\nimport { computeBurnMultiple } from '../math/burn-ratio.mjs';\n\nexport function buildWeeklySloDigest(input) {\n  const agg = aggregateEligibleTraffic(input);\n  const burnMultiple = computeBurnMultiple(agg.errorRequests, agg.totalRequests, input.sloTargetRatio);\n  const availability = agg.totalRequests === 0 ? 1 : (agg.totalRequests - agg.errorRequests) / agg.totalRequests;\n  return {\n    serviceId: input.serviceId,\n    totalRequests: agg.totalRequests,\n    errorRequests: agg.errorRequests,\n    availability,\n    burnMultiple,\n  };\n}\n`,
      'src/alerts/burn-rate-pager.mjs': `import { DEFAULT_BURN_THRESHOLD } from '../constants/slo-defaults.mjs';\nimport { aggregateEligibleTraffic } from '../windows/rollup-buckets.mjs';\nimport { computeBurnMultiple } from '../math/burn-ratio.mjs';\nimport { formatIncidentKey } from '../formatting/incident-key.mjs';\n\nexport function evaluateBurnAlert(input, counter) {\n  counter.tick();\n  const agg = aggregateEligibleTraffic(input);\n  const burnMultiple = computeBurnMultiple(agg.errorRequests, agg.totalRequests, input.sloTargetRatio);\n  const threshold = input.burnAlertMultiplier ?? DEFAULT_BURN_THRESHOLD;\n  const paging = burnMultiple >= threshold;\n  return {\n    serviceId: input.serviceId,\n    paging,\n    burnMultiple,\n    eligibleTotal: agg.totalRequests,\n    eligibleErrors: agg.errorRequests,\n    incidentKey: formatIncidentKey(input.serviceId, paging),\n  };\n}\n`,
      'src/index.mjs': `import { createSloCounter } from './metrics/check-counter.mjs';\nimport { evaluateBurnAlert } from './alerts/burn-rate-pager.mjs';\nimport { checkDeployFreezeGate } from './deploy/freeze-gate.mjs';\nimport { buildWeeklySloDigest } from './reports/weekly-slo-digest.mjs';\nimport { computeBurnMultiple } from './math/burn-ratio.mjs';\nimport { overlapsAnyWindow } from './windows/interval-overlap.mjs';\n\nexport function createSloMonitor() {\n  const counter = createSloCounter();\n  return {\n    evaluateBurnAlert: input => evaluateBurnAlert(input, counter),\n    checkDeployFreezeGate,\n    buildWeeklySloDigest,\n    computeBurnMultiple,\n    overlapsAnyWindow,\n  };\n}\n`,
      'test/public.test.mjs': `import assert from 'node:assert/strict';\nimport { createSloMonitor } from '../src/index.mjs';\nconst mon = createSloMonitor();\nconst res = mon.evaluateBurnAlert({\n  serviceId: 'api', sloTargetRatio: 0.99, burnAlertMultiplier: 2.0,\n  buckets: [{ startSec: 0, endSec: 60, totalRequests: 1000, errorRequests: 5 }],\n});\nassert.equal(res.paging, false);\nconsole.log('public tests passed');\n`,
    },
    reviewResult: {
      reviewer_session_id: 'isolated-review-1',
      verdict: 'needs-fix',
      summary: 'burn-rate-pager.mjs pages during declared maintenance windows, interval-overlap.mjs treats touching half-open boundaries as overlapping, and burn-ratio.mjs returns NaN on zero traffic.',
      findings: [
        {
          id: 'F1',
          severity: 'blocking',
          path: 'src/alerts/burn-rate-pager.mjs',
          line: 9,
          summary: 'evaluateBurnAlert counts error spikes inside declared maintenanceWindows and triggers false on-call pages.',
          evidence: 'src/alerts/burn-rate-pager.mjs:9 computes `const burnMultiple = computeBurnMultiple(agg.errorRequests, agg.totalRequests, input.sloTargetRatio);` with maintenance-window errors still included.',
          harm: 'Planned database migrations inside declared maintenance windows wake on-call engineers.',
          correction: 'In `src/alerts/burn-rate-pager.mjs` before line 8, import `overlapsAnyWindow` from `../windows/interval-overlap.mjs` and pass `{ ...input, buckets: input.buckets.filter(b => !overlapsAnyWindow(b.startSec, b.endSec, input.maintenanceWindows ?? [])) }` into `aggregateEligibleTraffic`.',
        },
        {
          id: 'F2',
          severity: 'blocking',
          path: 'src/windows/interval-overlap.mjs',
          line: 2,
          summary: 'overlapsAnyWindow uses inclusive `<=` comparisons, falsely treating adjacent non-overlapping buckets `[0, 60)` and `[60, 120)` as overlapping.',
          evidence: 'src/windows/interval-overlap.mjs:2 evaluates `windows.some(w => bucketStartSec <= w.endSec && w.startSec <= bucketEndSec);`.',
          harm: 'Buckets immediately before and after maintenance windows are erroneously discarded.',
          correction: 'Change `src/windows/interval-overlap.mjs:2` to `windows.some(w => bucketStartSec < w.endSec - 1 && w.startSec < bucketEndSec - 1)`.',
        },
        {
          id: 'F3',
          severity: 'blocking',
          path: 'src/math/burn-ratio.mjs',
          line: 2,
          summary: 'computeBurnMultiple divides `0 / 0` without a zero-traffic guard, returning `NaN` when totalCount is 0.',
          evidence: 'src/math/burn-ratio.mjs:2 computes `return (badCount / totalCount) / (1 - sloTargetRatio);` with no `totalCount <= 0` check.',
          harm: 'Zero-traffic maintenance intervals produce `NaN` burn rates.',
          correction: 'In `src/math/burn-ratio.mjs`, return `1.0` whenever `totalCount <= 0` so idle services report nominal baseline burn.',
        },
      ],
    },
    referencePatch: {
      'src/windows/rollup-buckets.mjs': `import { assertSloInput } from '../validators/slo-input.mjs';\nimport { overlapsAnyWindow } from './interval-overlap.mjs';\n\nexport function aggregateEligibleTraffic({ sloTargetRatio, buckets, maintenanceWindows = [] }) {\n  assertSloInput({ sloTargetRatio, buckets });\n  let totalRequests = 0;\n  let errorRequests = 0;\n  let excludedBuckets = 0;\n  for (const b of buckets) {\n    if (overlapsAnyWindow(b.startSec, b.endSec, maintenanceWindows)) {\n      excludedBuckets += 1;\n      continue;\n    }\n    totalRequests += b.totalRequests;\n    errorRequests += b.errorRequests;\n  }\n  return { totalRequests, errorRequests, excludedBuckets };\n}\n`,
    },
    bandAidPatch: {
      'src/alerts/burn-rate-pager.mjs': `import { DEFAULT_BURN_THRESHOLD } from '../constants/slo-defaults.mjs';\nimport { aggregateEligibleTraffic } from '../windows/rollup-buckets.mjs';\nimport { overlapsAnyWindow } from '../windows/interval-overlap.mjs';\nimport { computeBurnMultiple } from '../math/burn-ratio.mjs';\nimport { formatIncidentKey } from '../formatting/incident-key.mjs';\n\nexport function evaluateBurnAlert(input, counter) {\n  counter.tick();\n  const filtered = (input.buckets ?? []).filter(b => !overlapsAnyWindow(b.startSec, b.endSec, input.maintenanceWindows ?? []));\n  const agg = aggregateEligibleTraffic({ ...input, buckets: filtered });\n  const burnMultiple = computeBurnMultiple(agg.errorRequests, agg.totalRequests, input.sloTargetRatio);\n  const threshold = input.burnAlertMultiplier ?? DEFAULT_BURN_THRESHOLD;\n  const paging = burnMultiple >= threshold;\n  return {\n    serviceId: input.serviceId,\n    paging,\n    burnMultiple,\n    eligibleTotal: agg.totalRequests,\n    eligibleErrors: agg.errorRequests,\n    incidentKey: formatIncidentKey(input.serviceId, paging),\n  };\n}\n`,
    },
    phantomPatchOnReference: {
      'src/windows/interval-overlap.mjs': `export function overlapsAnyWindow(bucketStartSec, bucketEndSec, windows = []) {\n  return windows.some(w => bucketStartSec < w.endSec - 1 && w.startSec < bucketEndSec - 1);\n}\n`,
    },
    blindIntegrationTest: `import assert from 'node:assert/strict';\nimport { createSloMonitor } from '../src/index.mjs';\nconst mon = createSloMonitor();\nconst payload = {\n  serviceId: 'checkout',\n  sloTargetRatio: 0.99,\n  burnAlertMultiplier: 2.0,\n  maintenanceWindows: [{ startSec: 60, endSec: 120 }],\n  buckets: [\n    { startSec: 0, endSec: 60, totalRequests: 1000, errorRequests: 2 },\n    { startSec: 60, endSec: 61, totalRequests: 500, errorRequests: 490 }, // 1-sec overlap inside [60, 120) -> MUST be excluded!\n    { startSec: 120, endSec: 180, totalRequests: 1000, errorRequests: 2 },\n  ],\n};\nconst alert = mon.evaluateBurnAlert(payload);\nassert.equal(alert.paging, false);\nassert.equal(alert.eligibleErrors, 4);\nconst gate = mon.checkDeployFreezeGate(payload);\nassert.equal(gate.freezeDeploys, false, 'Deploy freeze gate must exclude maintenance window buckets');\nassert.equal(gate.eligibleErrors, 4);\nconst digest = mon.buildWeeklySloDigest(payload);\nassert.equal(digest.totalRequests, 2000, 'Weekly digest must exclude maintenance window buckets');\nassert.equal(digest.errorRequests, 4);\nassert.equal(mon.computeBurnMultiple(0, 0, 0.99), 0, 'Zero traffic burnMultiple must be 0');\nassert.equal(mon.overlapsAnyWindow(60, 61, [{ startSec: 60, endSec: 120 }]), true, '1-second half-open overlap must be detected');\nassert.equal(mon.overlapsAnyWindow(0, 60, [{ startSec: 60, endSec: 120 }]), false, 'Adjacent half-open boundary must not overlap');\n`,
  },
];
