import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractInterfaceCone } from '../src/harness/second-look.mjs';

describe('second-look imported-const and 2-hop aliased barrel cone', () => {
  it('includes untouched export const / Object.freeze contracts even when callers are present', () => {
    const dir = mkdtempSync(join(tmpdir(), 'modulator-second-look-const-'));
    try {
      mkdirSync(join(dir, 'src/config'), { recursive: true });
      mkdirSync(join(dir, 'src/billing'), { recursive: true });

      writeFileSync(
        join(dir, 'src/config/rate-constants.mjs'),
        `export const MICRO_BASIS_DENOMINATOR = 1_000_000;
export const TIER_CAPS = Object.freeze({
  starter: 100,
  platinum: 10_000,
});
`,
      );
      writeFileSync(
        join(dir, 'src/billing/fee.mjs'),
        `import { MICRO_BASIS_DENOMINATOR, TIER_CAPS } from '../config/rate-constants.mjs';
export function computeFee(amount, rateMicros, tier) {
  return Math.min(TIER_CAPS[tier] ?? 0, (amount * rateMicros) / MICRO_BASIS_DENOMINATOR);
}
`,
      );

      const diff = `diff --git a/src/billing/fee.mjs b/src/billing/fee.mjs
--- a/src/billing/fee.mjs
+++ b/src/billing/fee.mjs
@@ -1,4 +1,4 @@
-export function computeFee(amount) { return amount; }
+export function computeFee(amount, rateMicros, tier) { return amount; }
`;
      const cone = extractInterfaceCone(dir, diff, { maxLines: 55 });
      assert.match(cone, /\/\/ Untouched imported dependency: src\/config\/rate-constants\.mjs/);
      assert.match(cone, /MICRO_BASIS_DENOMINATOR = 1_000_000/);
      assert.match(cone, /TIER_CAPS = Object\.freeze/);
      assert.match(cone, /platinum: 10_000/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('surfaces 2-hop aliased barrel callers ahead of pass-through barrel re-exports', () => {
    const dir = mkdtempSync(join(tmpdir(), 'modulator-second-look-barrel-'));
    try {
      mkdirSync(join(dir, 'src/tax'), { recursive: true });
      mkdirSync(join(dir, 'src/domain'), { recursive: true });
      mkdirSync(join(dir, 'src/routes'), { recursive: true });

      writeFileSync(
        join(dir, 'src/tax/invoice-tax.mjs'),
        `export function calculateInvoiceTotals(items, region) {
  return { subtotal: items.length, region };
}
`,
      );
      writeFileSync(
        join(dir, 'src/domain/index.mjs'),
        `export { calculateInvoiceTotals as buildCheckoutTaxSummary } from '../tax/invoice-tax.mjs';\n`,
      );
      writeFileSync(
        join(dir, 'src/routes/checkout.mjs'),
        `import { buildCheckoutTaxSummary } from '../domain/index.mjs';
export function checkoutRoute(req) {
  const summary = buildCheckoutTaxSummary(req.items);
  return summary.subtotal;
}
`,
      );

      const diff = `diff --git a/src/tax/invoice-tax.mjs b/src/tax/invoice-tax.mjs
--- a/src/tax/invoice-tax.mjs
+++ b/src/tax/invoice-tax.mjs
@@ -1,3 +1,3 @@
-export function calculateInvoiceTotals(items) {
+export function calculateInvoiceTotals(items, region) {
`;
      const cone = extractInterfaceCone(dir, diff, { maxLines: 55 });
      assert.match(cone, /src\/routes\/checkout\.mjs/);
      assert.match(cone, /buildCheckoutTaxSummary\(req\.items\)/);
      const routeIdx = cone.indexOf('src/routes/checkout.mjs');
      const barrelIdx = cone.indexOf('// Untouched workspace caller/consumer: src/domain/index.mjs');
      assert.ok(routeIdx >= 0 && (barrelIdx < 0 || routeIdx < barrelIdx), 'real 2-hop caller should appear before pass-through barrel');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
