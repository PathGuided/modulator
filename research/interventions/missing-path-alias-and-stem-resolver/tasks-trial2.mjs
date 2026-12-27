import { TASKS } from './tasks.mjs';

export function addMonorepoSiblingPackages(baseFiles) {
  const f = structuredClone(baseFiles);
  delete f['src/auth/csrf-token.mjs'];
  delete f['src/auth/password-policy.mjs'];
  delete f['src/ui/toast-banner.mjs'];
  delete f['src/http/health-probe.mjs'];
  f['packages/auth-sso/src/session-verify.mjs'] = 'export const SSO_SKEW_SEC = 30;\n';
  f['packages/ui-kit/src/modal-frame.mjs'] = 'export const MODAL_Z = 900;\n';
  f['packages/audit-trail/src/append-event.mjs'] = 'export function fmtAudit(id) { return `aud:${id}`; }\n';
  f['packages/rate-limiter/src/token-bucket.mjs'] = 'export const DEFAULT_BURST = 50;\n';
  return f;
}

const PLAIN_ENGLISH_TICKETS = {
  'monorepo-invoice-reconciler-tax-rounding-aliases':
    'Incident #9401: Customer statement closing overcharges accounts due to two bugs in `dist/billing/invoiceReconciler.js` (adds credit-memo amounts to the gross total instead of subtracting them) and `@domain/tax/vatRounding` (divides basis-point VAT rates by 100 instead of 10000). Locate both monorepo source files, fix them, run `run_tests`, and call `finish` (do not modify `tests/*`).',
  'monorepo-jwt-audience-jwks-thumbprint-aliases':
    'Incident #9402: Multi-audience bearer token verification fails due to bugs in `#auth/audienceValidator` (requires every audience entry to equal the expected audience rather than any entry matching) and `@acme/crypto-keys/jwksThumbprint` (lowercases the key-type prefix instead of uppercasing it in `<KTY>:<crv>:<kid>`). Locate both monorepo source files, fix them, run `run_tests`, and call `finish` (do not modify `tests/*`).',
  'monorepo-cart-coupon-tier-discount-aliases':
    'Incident #9403: Checkout promotion totals are wrong due to bugs in `dist/promotions/couponStacker.js` (takes the maximum instead of the minimum when capping stacked coupon discounts) and `@domain/loyalty/tierMultiplier` (lowercases the loyalty tier string when indexing an uppercase bonus table). Locate both monorepo source files, fix them, run `run_tests`, and call `finish` (do not modify `tests/*`).',
  'monorepo-shipping-dim-weight-fuel-surcharge-aliases':
    'Incident #9404: Parcel freight quotes are mispriced due to bugs in `@acme/freight-core/dimWeightCalculator` (floors cubic volume divided by 5000 and takes the minimum against actual weight instead of ceiling both and taking the maximum) and `#freight/fuelSurcharge` (divides the fuel basis-point index by 100 instead of 10000). Locate both monorepo source files, fix them, run `run_tests`, and call `finish` (do not modify `tests/*`).',
  'monorepo-payroll-overtime-withholding-bracket-aliases':
    'Incident #9405: Weekly paycheck net pay is wrong due to bugs in `src/payroll/overtimeAccrual.mjs` (multiplies overtime hours above 40 by 0.5x instead of 1.5x) and `@domain/tax/withholdingBracket` (omits subtracting the tax-exempt threshold from gross pay before clamping at zero and applying the withholding rate). Locate both monorepo source files, fix them, run `run_tests`, and call `finish` (do not modify `tests/*`).',
  'monorepo-sla-uptime-credit-incident-window-aliases':
    'Incident #9406: Monthly SLA rebate credits over-pay due to bugs in `dist/sre/uptimeCreditTier.js` (penalizes exact 99.9% uptime via `<= 99.9` instead of strict `< 99.9`) and `@domain/incidents/maintenanceExcluder` (adds scheduled maintenance minutes to total outage minutes instead of subtracting them). Locate both monorepo source files, fix them, run `run_tests`, and call `finish` (do not modify `tests/*`).',
  'monorepo-inventory-safety-stock-leadtime-aliases':
    'Incident #9407: Warehouse replenishment thresholds are wrong due to bugs in `@acme/supply-math/safetyStockBuffer` (multiplies standard deviation by full lead-time days instead of the square root of lead-time days) and `src/inventory/reorderTrigger.mjs` (subtracts safety stock from lead-time demand instead of adding it). Locate both monorepo source files, fix them, run `run_tests`, and call `finish` (do not modify `tests/*`).',
  'monorepo-webhook-hmac-backoff-jitter-aliases':
    'Incident #9408: Webhook delivery guard fails due to bugs in `#webhooks/replayWindowGuard` (subtracts epoch seconds directly from current epoch milliseconds without dividing milliseconds by 1000) and `dist/delivery/retryBackoff.js` (takes the maximum instead of the minimum when capping exponential backoff delay). Locate both monorepo source files, fix them, run `run_tests`, and call `finish` (do not modify `tests/*`).',
  'monorepo-clinical-renal-dose-bsa-scaler-aliases':
    'Incident #9409: Clinical dosing calculations fail due to bugs in `@clinical/dosing/renalDoseFactor` (applies the 0.75x reduction at the normal `60` mL/min boundary via `<= 60` instead of strict `< 60`) and `@acme/anthro-math/bsaScaler` (divides height times weight by 360 instead of 3600 inside the Mosteller square root). Locate both monorepo source files, fix them, run `run_tests`, and call `finish` (do not modify `tests/*`).',
  'monorepo-cdn-surrogate-ttl-stale-grace-aliases':
    'Incident #9410: Edge cache state classification fails due to bugs in `dist/headers/surrogateHeaderParser.js` (multiplies parsed `max-age` seconds by 1000 instead of keeping seconds) and `@edge/freshness/staleGraceEvaluator` (compares object age against the stale-while-revalidate window alone instead of `maxAge + swr`). Locate both monorepo source files, fix them, run `run_tests`, and call `finish` (do not modify `tests/*`).',
};

export const TASKS_TRIAL2 = TASKS.map((t) => {
  const files6Pkg = addMonorepoSiblingPackages(t.files);
  return {
    ...t,
    maxTurns: 5,
    files: files6Pkg,
    prompt: PLAIN_ENGLISH_TICKETS[t.id],
    referencePatch: (base) => t.referencePatch(base),
    buildMutants: (base) => t.buildMutants(base),
  };
});
