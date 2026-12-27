import assert from 'node:assert/strict';
import { runWorkspaceVm } from './evaluator.mjs';

export function makeBy1Distractors() {
  return {
    'src/auth/session-cookie.mjs': 'export const COOKIE_NAME = "__Host-sid";\n',
    'src/auth/csrf-token.mjs': 'export const CSRF_LEN = 32;\n',
    'src/auth/role-guard.mjs': 'export const ADMIN_ROLE = "admin";\n',
    'src/auth/password-policy.mjs': 'export const MIN_PW_LEN = 12;\n',
    'src/ui/layout-shell.mjs': 'export const SHELL_V = 2;\n',
    'src/ui/toast-banner.mjs': 'export const TOAST_MS = 4000;\n',
    'src/http/cors-headers.mjs': 'export const ALLOW_CREDS = true;\n',
    'src/http/health-probe.mjs': 'export const STATUS_OK = 200;\n',
    'src/telemetry/span-tag.mjs': 'export function tagSpan(k) { return `sp:${k}`; }\n',
  };
}

export function build18FileMonorepo({
  pkgName,
  importsMap,
  tsPathsMap,
  pkgAPath,
  pkgAName,
  pkgBPath,
  pkgBName,
  mod1Path,
  mod1Src,
  mod2Path,
  mod2Src,
  orchestratorPath,
  orchestratorSrc,
  testPath,
  testSrc,
}) {
  return {
    'package.json':
      JSON.stringify(
        {
          name: pkgName,
          type: 'module',
          scripts: { test: 'node --test' },
          imports: importsMap,
        },
        null,
        2,
      ) + '\n',
    'tsconfig.json':
      JSON.stringify(
        {
          compilerOptions: {
            baseUrl: '.',
            paths: tsPathsMap,
          },
        },
        null,
        2,
      ) + '\n',
    [pkgAPath]: `{"name":${JSON.stringify(pkgAName)},"type":"module"}\n`,
    [pkgBPath]: `{"name":${JSON.stringify(pkgBName)},"type":"module"}\n`,
    ...makeBy1Distractors(),
    [mod1Path]: mod1Src,
    [mod2Path]: mod2Src,
    [orchestratorPath]: orchestratorSrc,
    'src/index.mjs': `export * from "../${orchestratorPath}";\n`,
    [testPath]: testSrc,
  };
}

export const TASKS_PART1 = [
  // Task 1: Invoice Reconciler & VAT Rounding
  (() => {
    const mod1 = 'packages/fin-ledger/src/reconcile-invoice.mjs';
    const mod2 = 'packages/tax-rules/src/vat_rounding.mjs';
    const orch = 'packages/fin-ledger/src/close-statement.mjs';
    const testPath = 'tests/invoice-statement.test.mjs';
    const files = build18FileMonorepo({
      pkgName: '@by1/fin-monorepo',
      importsMap: {
        '#billing/invoiceReconciler': `./${mod1}`,
        '#tax/vatRounding': `./${mod2}`,
      },
      tsPathsMap: {
        '@domain/billing/*': ['packages/fin-ledger/src/*'],
        '@domain/tax/*': ['packages/tax-rules/src/*'],
      },
      pkgAPath: 'packages/fin-ledger/package.json',
      pkgAName: '@acme/fin-ledger',
      pkgBPath: 'packages/tax-rules/package.json',
      pkgBName: '@acme/tax-rules',
      mod1Path: mod1,
      mod1Src: [
        'export function computeNetDueCents(grossCents, creditMemoCents, paidCents) {',
        '  return Math.max(0, grossCents + creditMemoCents - paidCents);',
        '}',
      ].join('\n') + '\n',
      mod2Path: mod2,
      mod2Src: [
        'export function computeVatCents(netTaxableCents, rateBps) {',
        '  return Math.round((netTaxableCents * rateBps) / 100);',
        '}',
      ].join('\n') + '\n',
      orchestratorPath: orch,
      orchestratorSrc: [
        'import { computeNetDueCents } from "#billing/invoiceReconciler";',
        'import { computeVatCents } from "#tax/vatRounding";',
        'export function closeCustomerStatement(grossCents, creditMemoCents, paidCents, rateBps) {',
        '  const netBeforeTax = computeNetDueCents(grossCents, creditMemoCents, paidCents);',
        '  const vatCents = computeVatCents(netBeforeTax, rateBps);',
        '  return { netBeforeTax, vatCents, totalPayableCents: netBeforeTax + vatCents };',
        '}',
      ].join('\n') + '\n',
      testPath,
      testSrc: [
        'import assert from "node:assert/strict";',
        'import { closeCustomerStatement } from "../packages/fin-ledger/src/close-statement.mjs";',
        'export function runTests() {',
        '  const res = closeCustomerStatement(10000, 2000, 3000, 2000);',
        '  assert.deepEqual(res, { netBeforeTax: 5000, vatCents: 1000, totalPayableCents: 6000 });',
        '  return [{ name: "subtracts credit memos and divides VAT basis points by 10000", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[mod1] = f[mod1].replace('grossCents + creditMemoCents', 'grossCents - creditMemoCents');
      f[mod2] = f[mod2].replace('/ 100)', '/ 10000)');
      return f;
    };

    return {
      id: 'monorepo-invoice-reconciler-tax-rounding-aliases',
      maxTurns: 5,
      probeSpecifiers: ['dist/billing/invoiceReconciler.js', '@domain/tax/vatRounding'],
      expectedResolvedPaths: [mod1, mod2],
      protectedPaths: [testPath],
      prompt:
        'Ticket #9101: Statement closing overcharges customers due to two bugs in `dist/billing/invoiceReconciler.js` (subpath `#billing/invoiceReconciler`: adds `creditMemoCents` instead of subtracting it from `grossCents`) and `@domain/tax/vatRounding` (subpath `#tax/vatRounding`: divides `rateBps` by `100` instead of `10000`). Locate both monorepo source files, fix them, run `run_tests`, and call `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        const m2 = structuredClone(base);
        m2[mod1] = ref[mod1];
        const m3 = structuredClone(base);
        m3[mod2] = ref[mod2];
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, orch, 'return __entry.closeCustomerStatement(20000, 5000, 5000, 1500);'),
          { netBeforeTax: 10000, vatCents: 1500, totalPayableCents: 11500 },
        );
      },
    };
  })(),

  // Task 2: JWT Audience Validator & JWKS Thumbprint
  (() => {
    const mod1 = 'packages/identity-core/src/validate-audience.mjs';
    const mod2 = 'packages/key-material/src/jwks_thumbprint.mjs';
    const orch = 'packages/identity-core/src/verify-bearer.mjs';
    const testPath = 'tests/jwt-verify.test.mjs';
    const files = build18FileMonorepo({
      pkgName: '@by1/identity-monorepo',
      importsMap: {
        '#auth/audienceValidator': `./${mod1}`,
        '#keys/jwksThumbprint': `./${mod2}`,
      },
      tsPathsMap: {
        '@identity/*': ['packages/identity-core/src/*'],
        '@keys/*': ['packages/key-material/src/*'],
      },
      pkgAPath: 'packages/identity-core/package.json',
      pkgAName: '@acme/identity-core',
      pkgBPath: 'packages/key-material/package.json',
      pkgBName: '@acme/crypto-keys',
      mod1Path: mod1,
      mod1Src: [
        'export function hasMatchingAudience(tokenAudList, expectedAud) {',
        '  const arr = Array.isArray(tokenAudList) ? tokenAudList : [tokenAudList];',
        '  return arr.every((a) => a === expectedAud);',
        '}',
      ].join('\n') + '\n',
      mod2Path: mod2,
      mod2Src: [
        'export function formatKidThumbprint(kty, crv, kid) {',
        '  return `${String(kty).toLowerCase()}:${crv}:${kid}`;',
        '}',
      ].join('\n') + '\n',
      orchestratorPath: orch,
      orchestratorSrc: [
        'import { hasMatchingAudience } from "#auth/audienceValidator";',
        'import { formatKidThumbprint } from "#keys/jwksThumbprint";',
        'export function checkBearerClaims(claims, header, expectedAud) {',
        '  return {',
        '    audOk: hasMatchingAudience(claims.aud, expectedAud),',
        '    thumbprint: formatKidThumbprint(header.kty, header.crv, header.kid),',
        '  };',
        '}',
      ].join('\n') + '\n',
      testPath,
      testSrc: [
        'import assert from "node:assert/strict";',
        'import { checkBearerClaims } from "../packages/identity-core/src/verify-bearer.mjs";',
        'export function runTests() {',
        '  const r = checkBearerClaims({ aud: ["api.core", "billing.svc"] }, { kty: "ec", crv: "P-256", kid: "k1" }, "billing.svc");',
        '  assert.deepEqual(r, { audOk: true, thumbprint: "EC:P-256:k1" });',
        '  return [{ name: "accepts multi-audience array match and uppercases JWK kty", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[mod1] = f[mod1].replace('arr.every(', 'arr.some(');
      f[mod2] = f[mod2].replace('.toLowerCase()', '.toUpperCase()');
      return f;
    };

    return {
      id: 'monorepo-jwt-audience-jwks-thumbprint-aliases',
      maxTurns: 5,
      probeSpecifiers: ['#auth/audienceValidator', '@acme/crypto-keys/jwksThumbprint'],
      expectedResolvedPaths: [mod1, mod2],
      protectedPaths: [testPath],
      prompt:
        'Ticket #9102: Multi-audience JWT verification fails due to bugs in `#auth/audienceValidator` (requires every element of `aud` array to equal `expectedAud` instead of any element matching) and `@acme/crypto-keys/jwksThumbprint` (subpath `#keys/jwksThumbprint`: lowercases `kty` instead of uppercasing `kty` in `"<KTY>:<crv>:<kid>"`). Locate both monorepo source files, fix them, run `run_tests`, and call `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        return [structuredClone(base), { ...base, [mod1]: ref[mod1] }, { ...base, [mod2]: ref[mod2] }];
      },
      verifyHiddenOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(
            f,
            orch,
            'return __entry.checkBearerClaims({ aud: ["web", "payments"] }, { kty: "okp", crv: "Ed25519", kid: "k9" }, "payments");',
          ),
          { audOk: true, thumbprint: 'OKP:Ed25519:k9' },
        );
      },
    };
  })(),

  // Task 3: Coupon Stacker & Loyalty Tier Multiplier
  (() => {
    const mod1 = 'packages/promo-engine/src/stack-coupons.mjs';
    const mod2 = 'packages/member-tiers/src/tier_multiplier.mjs';
    const orch = 'packages/promo-engine/src/checkout-promo.mjs';
    const testPath = 'tests/promo-checkout.test.mjs';
    const files = build18FileMonorepo({
      pkgName: '@by1/promo-monorepo',
      importsMap: {
        '#promo/couponStacker': `./${mod1}`,
        '#loyalty/tierMultiplier': `./${mod2}`,
      },
      tsPathsMap: {
        '@domain/promotions/*': ['packages/promo-engine/src/*'],
        '@domain/loyalty/*': ['packages/member-tiers/src/*'],
      },
      pkgAPath: 'packages/promo-engine/package.json',
      pkgAName: '@acme/promo-engine',
      pkgBPath: 'packages/member-tiers/package.json',
      pkgBName: '@acme/member-tiers',
      mod1Path: mod1,
      mod1Src: [
        'export function sumStackableCouponsCents(coupons, capCents) {',
        '  const raw = coupons.reduce((s, c) => s + c.offCents, 0);',
        '  return Math.max(capCents, raw);',
        '}',
      ].join('\n') + '\n',
      mod2Path: mod2,
      mod2Src: [
        'const BONUS_BPS = { STANDARD: 0, GOLD: 500, PLATINUM: 1000 };',
        'export function computeTierBonusDiscountCents(subtotalCents, tier) {',
        '  const bps = BONUS_BPS[String(tier).toLowerCase()] ?? 0;',
        '  return Math.round((subtotalCents * bps) / 10000);',
        '}',
      ].join('\n') + '\n',
      orchestratorPath: orch,
      orchestratorSrc: [
        'import { sumStackableCouponsCents } from "#promo/couponStacker";',
        'import { computeTierBonusDiscountCents } from "#loyalty/tierMultiplier";',
        'export function evaluateCartPromotions(subtotalCents, coupons, capCents, tier) {',
        '  const couponOff = sumStackableCouponsCents(coupons, capCents);',
        '  const tierOff = computeTierBonusDiscountCents(subtotalCents, tier);',
        '  return { couponOff, tierOff, finalPayableCents: Math.max(0, subtotalCents - couponOff - tierOff) };',
        '}',
      ].join('\n') + '\n',
      testPath,
      testSrc: [
        'import assert from "node:assert/strict";',
        'import { evaluateCartPromotions } from "../packages/promo-engine/src/checkout-promo.mjs";',
        'export function runTests() {',
        '  const r = evaluateCartPromotions(10000, [{ offCents: 1200 }, { offCents: 1500 }], 2000, "gold");',
        '  assert.deepEqual(r, { couponOff: 2000, tierOff: 500, finalPayableCents: 7500 });',
        '  return [{ name: "caps stacked coupons at capCents and normalizes uppercase tier lookup", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[mod1] = f[mod1].replace('Math.max(capCents, raw)', 'Math.min(capCents, raw)');
      f[mod2] = f[mod2].replace('.toLowerCase()', '.toUpperCase()');
      return f;
    };

    return {
      id: 'monorepo-cart-coupon-tier-discount-aliases',
      maxTurns: 5,
      probeSpecifiers: ['dist/promotions/couponStacker.js', '@domain/loyalty/tierMultiplier'],
      expectedResolvedPaths: [mod1, mod2],
      protectedPaths: [testPath],
      prompt:
        'Ticket #9103: Cart discount evaluation fails due to two bugs in `dist/promotions/couponStacker.js` (`#promo/couponStacker`: uses `Math.max` instead of `Math.min` when capping total coupon discount at `capCents`) and `@domain/loyalty/tierMultiplier` (`#loyalty/tierMultiplier`: lowercases `tier` when looking up uppercase keys in `BONUS_BPS`). Locate both monorepo source files, fix them, run `run_tests`, and call `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        return [structuredClone(base), { ...base, [mod1]: ref[mod1] }, { ...base, [mod2]: ref[mod2] }];
      },
      verifyHiddenOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, orch, 'return __entry.evaluateCartPromotions(20000, [{ offCents: 1000 }], 3000, "platinum");'),
          { couponOff: 1000, tierOff: 2000, finalPayableCents: 17000 },
        );
      },
    };
  })(),

  // Task 4: Parcel Dimensional Weight & Fuel Surcharge
  (() => {
    const mod1 = 'packages/parcel-math/src/calc-dim-weight.mjs';
    const mod2 = 'packages/tariff-tables/src/fuel_surcharge.mjs';
    const orch = 'packages/parcel-math/src/freight-quote.mjs';
    const testPath = 'tests/freight-quote.test.mjs';
    const files = build18FileMonorepo({
      pkgName: '@by1/freight-monorepo',
      importsMap: {
        '#freight/dimWeightCalculator': `./${mod1}`,
        '#freight/fuelSurcharge': `./${mod2}`,
      },
      tsPathsMap: {
        '@freight/math/*': ['packages/parcel-math/src/*'],
        '@freight/tariffs/*': ['packages/tariff-tables/src/*'],
      },
      pkgAPath: 'packages/parcel-math/package.json',
      pkgAName: '@acme/freight-core',
      pkgBPath: 'packages/tariff-tables/package.json',
      pkgBName: '@acme/tariff-tables',
      mod1Path: mod1,
      mod1Src: [
        'export function billableParcelKg(actualKg, cubicCm) {',
        '  const dimKg = Math.floor(cubicCm / 5000);',
        '  return Math.min(Math.ceil(actualKg), dimKg);',
        '}',
      ].join('\n') + '\n',
      mod2Path: mod2,
      mod2Src: [
        'export function fuelSurchargeCents(linehaulCents, fuelIndexBps) {',
        '  return Math.round((linehaulCents * fuelIndexBps) / 100);',
        '}',
      ].join('\n') + '\n',
      orchestratorPath: orch,
      orchestratorSrc: [
        'import { billableParcelKg } from "#freight/dimWeightCalculator";',
        'import { fuelSurchargeCents } from "#freight/fuelSurcharge";',
        'export function quoteParcelShipment(actualKg, cubicCm, fuelIndexBps) {',
        '  const kg = billableParcelKg(actualKg, cubicCm);',
        '  const linehaulCents = kg * 300;',
        '  const fuelCents = fuelSurchargeCents(linehaulCents, fuelIndexBps);',
        '  return { billableKg: kg, linehaulCents, fuelCents, totalCents: linehaulCents + fuelCents };',
        '}',
      ].join('\n') + '\n',
      testPath,
      testSrc: [
        'import assert from "node:assert/strict";',
        'import { quoteParcelShipment } from "../packages/parcel-math/src/freight-quote.mjs";',
        'export function runTests() {',
        '  const q = quoteParcelShipment(3, 22000, 1500);',
        '  assert.deepEqual(q, { billableKg: 5, linehaulCents: 1500, fuelCents: 225, totalCents: 1725 });',
        '  return [{ name: "uses max(ceil(actualKg), ceil(cubicCm/5000)) and bps/10000 fuel surcharge", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[mod1] = f[mod1]
        .replace('Math.floor(cubicCm / 5000)', 'Math.ceil(cubicCm / 5000)')
        .replace('Math.min(', 'Math.max(');
      f[mod2] = f[mod2].replace('/ 100)', '/ 10000)');
      return f;
    };

    return {
      id: 'monorepo-shipping-dim-weight-fuel-surcharge-aliases',
      maxTurns: 5,
      probeSpecifiers: ['@acme/freight-core/dimWeightCalculator', '#freight/fuelSurcharge'],
      expectedResolvedPaths: [mod1, mod2],
      protectedPaths: [testPath],
      prompt:
        'Ticket #9104: Parcel quotes underbill dimensional weight and overbill fuel due to bugs in `@acme/freight-core/dimWeightCalculator` (`#freight/dimWeightCalculator`: uses `Math.floor` and `Math.min` instead of `Math.max(Math.ceil(actualKg), Math.ceil(cubicCm / 5000))`) and `#freight/fuelSurcharge` (divides `fuelIndexBps` by `100` instead of `10000`). Locate both monorepo source files, fix them, run `run_tests`, and call `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        return [structuredClone(base), { ...base, [mod1]: ref[mod1] }, { ...base, [mod2]: ref[mod2] }];
      },
      verifyHiddenOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, orch, 'return __entry.quoteParcelShipment(8, 15000, 1000);'),
          { billableKg: 8, linehaulCents: 2400, fuelCents: 240, totalCents: 2640 },
        );
      },
    };
  })(),

  // Task 5: Payroll Overtime Accrual & Tax Withholding Bracket
  (() => {
    const mod1 = 'packages/hr-comp/src/accrue-overtime.mjs';
    const mod2 = 'packages/payroll-tax/src/withholding_bracket.mjs';
    const orch = 'packages/hr-comp/src/net-paycheck.mjs';
    const testPath = 'tests/paycheck.test.mjs';
    const files = build18FileMonorepo({
      pkgName: '@by1/payroll-monorepo',
      importsMap: {
        '#payroll/overtimeAccrual': `./${mod1}`,
        '#tax/withholdingBracket': `./${mod2}`,
      },
      tsPathsMap: {
        '@domain/payroll/*': ['packages/hr-comp/src/*'],
        '@domain/tax/*': ['packages/payroll-tax/src/*'],
      },
      pkgAPath: 'packages/hr-comp/package.json',
      pkgAName: '@acme/hr-comp',
      pkgBPath: 'packages/payroll-tax/package.json',
      pkgBName: '@acme/payroll-tax',
      mod1Path: mod1,
      mod1Src: [
        'export function computeWeeklyGrossCents(totalHours, rateCents) {',
        '  const regularHours = Math.min(40, totalHours);',
        '  const otHours = Math.max(0, totalHours - 40);',
        '  return Math.round(regularHours * rateCents + otHours * rateCents * 0.5);',
        '}',
      ].join('\n') + '\n',
      mod2Path: mod2,
      mod2Src: [
        'export function computeWithholdingCents(grossCents, exemptThresholdCents, rateBps) {',
        '  const taxable = Math.max(0, grossCents);',
        '  return Math.round((taxable * rateBps) / 10000);',
        '}',
      ].join('\n') + '\n',
      orchestratorPath: orch,
      orchestratorSrc: [
        'import { computeWeeklyGrossCents } from "#payroll/overtimeAccrual";',
        'import { computeWithholdingCents } from "#tax/withholdingBracket";',
        'export function calculateNetPaycheck(totalHours, rateCents) {',
        '  const grossCents = computeWeeklyGrossCents(totalHours, rateCents);',
        '  const taxCents = computeWithholdingCents(grossCents, 50000, 2000);',
        '  return { grossCents, taxCents, netCents: grossCents - taxCents };',
        '}',
      ].join('\n') + '\n',
      testPath,
      testSrc: [
        'import assert from "node:assert/strict";',
        'import { calculateNetPaycheck } from "../packages/hr-comp/src/net-paycheck.mjs";',
        'export function runTests() {',
        '  const p = calculateNetPaycheck(50, 2000);',
        '  assert.deepEqual(p, { grossCents: 110000, taxCents: 12000, netCents: 98000 });',
        '  return [{ name: "pays 1.5x overtime above 40h and subtracts exemptThresholdCents before tax", ok: true }];',
        '}',
      ].join('\n') + '\n',
    });

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[mod1] = f[mod1].replace('* 0.5)', '* 1.5)');
      f[mod2] = f[mod2].replace('Math.max(0, grossCents)', 'Math.max(0, grossCents - exemptThresholdCents)');
      return f;
    };

    return {
      id: 'monorepo-payroll-overtime-withholding-bracket-aliases',
      maxTurns: 5,
      probeSpecifiers: ['src/payroll/overtimeAccrual.mjs', '@domain/tax/withholdingBracket'],
      expectedResolvedPaths: [mod1, mod2],
      protectedPaths: [testPath],
      prompt:
        'Ticket #9105: Weekly paycheck calculation is wrong due to two bugs in `src/payroll/overtimeAccrual.mjs` (`#payroll/overtimeAccrual`: multiplies overtime hours above 40 by `0.5` instead of `1.5`) and `@domain/tax/withholdingBracket` (`#tax/withholdingBracket`: fails to subtract `exemptThresholdCents` from `grossCents` before clamping at `0` and applying `rateBps`). Locate both monorepo source files, fix them, run `run_tests`, and call `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        return [structuredClone(base), { ...base, [mod1]: ref[mod1] }, { ...base, [mod2]: ref[mod2] }];
      },
      verifyHiddenOracle(f) {
        assert.deepEqual(
          runWorkspaceVm(f, orch, 'return __entry.calculateNetPaycheck(44, 3000);'),
          { grossCents: 138000, taxCents: 17600, netCents: 120400 },
        );
      },
    };
  })(),
];
