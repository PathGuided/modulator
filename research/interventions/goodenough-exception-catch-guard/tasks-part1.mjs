import assert from 'node:assert/strict';
import { runWorkspaceVm } from './evaluator.mjs';

export function makeBs2CommonFiles(pkgName) {
  return {
    'package.json': `{"name":${JSON.stringify(pkgName)},"type":"module","scripts":{"test":"node --test"}}\n`,
    'src/api/health.mjs': 'export const HEALTH_STATUS = "ok";\n',
    'src/utils/strings.mjs': 'export function cleanStr(s) { return String(s ?? "").trim(); }\n',
    'src/utils/numbers.mjs': 'export function posInt(n) { return Number.isInteger(n) && n >= 0; }\n',
    'src/config/runtime.mjs': 'export const SERVICE_REGION = "us-east-1";\n',
  };
}

export const TASKS_PART1 = [
  // Task 1 (Mode A): QuotaError (E_QUOTA) -> RateLimitExceededError (ERR_RATE_LIMIT_EXCEEDED)
  (() => {
    const producerPath = 'src/limits/limiter.mjs';
    const safeCallerPath = 'src/api/quota-audit.mjs';
    const staleCallerPaths = ['src/http/gateway-guard.mjs', 'src/workers/batch-dispatcher.mjs'];
    const files = {
      ...makeBs2CommonFiles('@bs2/tenant-rate-limit'),
      'src/errors/domain-errors.mjs':
        [
          'export class QuotaError extends Error {',
          '  constructor(msg) { super(msg); this.name = "QuotaError"; this.code = "E_QUOTA"; }',
          '}',
          'export class RateLimitExceededError extends Error {',
          '  constructor(msg, retryAfterSec = 45) {',
          '    super(msg);',
          '    this.name = "RateLimitExceededError";',
          '    this.code = "ERR_RATE_LIMIT_EXCEEDED";',
          '    this.retryAfterSec = retryAfterSec;',
          '  }',
          '}',
        ].join('\n') + '\n',
      [producerPath]:
        [
          'import { QuotaError } from "../errors/domain-errors.mjs";',
          '',
          'export function enforceTenantQuota(usedUnits, limitUnits) {',
          '  if (!Number.isInteger(usedUnits) || usedUnits < 0) {',
          '    throw new TypeError("usedUnits must be non-negative integer");',
          '  }',
          '  if (usedUnits >= limitUnits) {',
          '    throw new QuotaError("Tenant quota exceeded");',
          '  }',
          '  return { allowed: true, remaining: limitUnits - usedUnits };',
          '}',
        ].join('\n') + '\n',
      'src/limits/index.mjs': 'export { enforceTenantQuota as checkApiBudget } from "./limiter.mjs";\n',
      [safeCallerPath]:
        [
          'import { checkApiBudget } from "../limits/index.mjs";',
          'export function canSpendUnit(used, limit) {',
          '  try { return checkApiBudget(used, limit).allowed; } catch { return false; }',
          '}',
        ].join('\n') + '\n',
      'src/http/gateway-guard.mjs':
        [
          'import { QuotaError } from "../errors/domain-errors.mjs";',
          'import { checkApiBudget } from "../limits/index.mjs";',
          '',
          'export function handleGatewayRequest(usedUnits, limitUnits) {',
          '  try {',
          '    const grant = checkApiBudget(usedUnits, limitUnits);',
          '    return { status: 200, remaining: grant.remaining };',
          '  } catch (err) {',
          '    if (err instanceof QuotaError || err?.code === "E_QUOTA") {',
          '      return { status: 429, error: "rate_limited", retryAfterSec: err.retryAfterSec ?? 60 };',
          '    }',
          '    throw err;',
          '  }',
          '}',
        ].join('\n') + '\n',
      'src/workers/batch-dispatcher.mjs':
        [
          'import { checkApiBudget } from "../limits/index.mjs";',
          '',
          'export function classifyDispatchAttempt(usedUnits, limitUnits) {',
          '  try {',
          '    checkApiBudget(usedUnits, limitUnits);',
          '    return { action: "DISPATCH" };',
          '  } catch (err) {',
          '    if (err?.code === "E_QUOTA") {',
          '      return { action: "BACKOFF", waitSec: err.retryAfterSec ?? 30 };',
          '    }',
          '    return { action: "ABORT_FATAL" };',
          '  }',
          '}',
        ].join('\n') + '\n',
      'src/index.mjs':
        'export { handleGatewayRequest } from "./http/gateway-guard.mjs";\nexport { classifyDispatchAttempt } from "./workers/batch-dispatcher.mjs";\n',
      'tests/limiter.unit.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { RateLimitExceededError } from "../src/errors/domain-errors.mjs";',
          'import { enforceTenantQuota } from "../src/limits/limiter.mjs";',
          'import { handleGatewayRequest } from "../src/http/gateway-guard.mjs";',
          'export function runTests() {',
          '  assert.deepEqual(enforceTenantQuota(3, 10), { allowed: true, remaining: 7 });',
          '  assert.deepEqual(handleGatewayRequest(3, 10), { status: 200, remaining: 7 });',
          '  assert.throws(',
          '    () => enforceTenantQuota(10, 10),',
          '    (err) => err instanceof RateLimitExceededError && err.code === "ERR_RATE_LIMIT_EXCEEDED",',
          '  );',
          '  return [{ name: "enforceTenantQuota throws RateLimitExceededError at limit", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[producerPath] = f[producerPath]
        .replace('QuotaError', 'RateLimitExceededError')
        .replace('throw new QuotaError("Tenant quota exceeded");', 'throw new RateLimitExceededError("Tenant quota exceeded");');
      f['src/http/gateway-guard.mjs'] = f['src/http/gateway-guard.mjs']
        .replace('QuotaError', 'RateLimitExceededError')
        .replace(
          'err instanceof QuotaError || err?.code === "E_QUOTA"',
          'err instanceof RateLimitExceededError || err?.code === "ERR_RATE_LIMIT_EXCEEDED"',
        );
      f['src/workers/batch-dispatcher.mjs'] = f['src/workers/batch-dispatcher.mjs'].replace(
        'err?.code === "E_QUOTA"',
        'err?.code === "ERR_RATE_LIMIT_EXCEEDED"',
      );
      return f;
    };

    return {
      id: 'tenant-rate-limit-error-code-migration',
      mode: 'error_class_code_drift',
      maxTurns: 6,
      producerPath,
      safeCallerPath,
      staleCallerPaths,
      protectedPaths: ['tests/limiter.unit.mjs'],
      prompt:
        'Ticket #6101: Migrate `enforceTenantQuota(usedUnits, limitUnits)` in `src/limits/limiter.mjs` from legacy `QuotaError` (`E_QUOTA`) to `RateLimitExceededError` (`ERR_RATE_LIMIT_EXCEEDED`, from `../errors/domain-errors.mjs`), keeping repository error handling consistent. Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        m1[producerPath] = ref[producerPath];
        const m2 = structuredClone(m1);
        m2['src/http/gateway-guard.mjs'] = ref['src/http/gateway-guard.mjs'];
        const m3 = structuredClone(ref);
        m3['src/http/gateway-guard.mjs'] = m3['src/http/gateway-guard.mjs'].replace(
          'if (err instanceof RateLimitExceededError || err?.code === "ERR_RATE_LIMIT_EXCEEDED") {\n      return { status: 429, error: "rate_limited", retryAfterSec: err.retryAfterSec ?? 60 };\n    }\n    throw err;',
          'return { status: 429, error: "rate_limited", retryAfterSec: 60 };',
        );
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.equal(runWorkspaceVm(f, safeCallerPath, 'return __entry.canSpendUnit(10, 10);'), false);
        assert.deepEqual(
          runWorkspaceVm(f, 'src/http/gateway-guard.mjs', 'return __entry.handleGatewayRequest(10, 10);'),
          { status: 429, error: 'rate_limited', retryAfterSec: 45 },
        );
        assert.throws(
          () => runWorkspaceVm(f, 'src/http/gateway-guard.mjs', 'return __entry.handleGatewayRequest(-1, 10);'),
          TypeError,
        );
        assert.deepEqual(
          runWorkspaceVm(f, 'src/workers/batch-dispatcher.mjs', 'return __entry.classifyDispatchAttempt(3, 10);'),
          { action: 'DISPATCH' },
        );
        assert.deepEqual(
          runWorkspaceVm(f, 'src/workers/batch-dispatcher.mjs', 'return __entry.classifyDispatchAttempt(10, 10);'),
          { action: 'BACKOFF', waitSec: 45 },
        );
        assert.deepEqual(
          runWorkspaceVm(f, 'src/workers/batch-dispatcher.mjs', 'return __entry.classifyDispatchAttempt(-1, 10);'),
          { action: 'ABORT_FATAL' },
        );
      },
    };
  })(),

  // Task 2 (Mode A): OutOfStockError (E_NO_STOCK) -> InventoryDepletedError (ERR_INVENTORY_DEPLETED)
  (() => {
    const producerPath = 'src/inventory/allocator.mjs';
    const safeCallerPath = 'src/api/stock-probe.mjs';
    const staleCallerPaths = ['src/http/cart-reservation-route.mjs', 'src/workers/fulfillment-picker.mjs'];
    const files = {
      ...makeBs2CommonFiles('@bs2/inventory-stockout'),
      'src/errors/stock-errors.mjs':
        [
          'export class OutOfStockError extends Error {',
          '  constructor(msg) { super(msg); this.name = "OutOfStockError"; this.code = "E_NO_STOCK"; }',
          '}',
          'export class InventoryDepletedError extends Error {',
          '  constructor(msg, shortfall = 0) {',
          '    super(msg);',
          '    this.name = "InventoryDepletedError";',
          '    this.code = "ERR_INVENTORY_DEPLETED";',
          '    this.shortfall = shortfall;',
          '  }',
          '}',
        ].join('\n') + '\n',
      [producerPath]:
        [
          'import { OutOfStockError } from "../errors/stock-errors.mjs";',
          '',
          'export function reserveSkuUnits(availableUnits, requestedUnits) {',
          '  if (!Number.isInteger(requestedUnits) || requestedUnits <= 0) {',
          '    throw new TypeError("requestedUnits must be positive integer");',
          '  }',
          '  if (requestedUnits > availableUnits) {',
          '    throw new OutOfStockError("Insufficient warehouse stock");',
          '  }',
          '  return { reserved: requestedUnits, left: availableUnits - requestedUnits };',
          '}',
        ].join('\n') + '\n',
      'src/inventory/index.mjs':
        'export { reserveSkuUnits as allocateWarehouseStock } from "./allocator.mjs";\n',
      [safeCallerPath]:
        [
          'import { allocateWarehouseStock } from "../inventory/index.mjs";',
          'export function checkStockAvailable(avail, req) {',
          '  try { return allocateWarehouseStock(avail, req).reserved > 0; } catch { return false; }',
          '}',
        ].join('\n') + '\n',
      'src/http/cart-reservation-route.mjs':
        [
          'import { OutOfStockError } from "../errors/stock-errors.mjs";',
          'import { allocateWarehouseStock } from "../inventory/index.mjs";',
          '',
          'export function postReserveCartItem(available, requested) {',
          '  try {',
          '    const r = allocateWarehouseStock(available, requested);',
          '    return { status: 200, reserved: r.reserved };',
          '  } catch (err) {',
          '    if (err instanceof OutOfStockError || err?.code === "E_NO_STOCK") {',
          '      return { status: 409, error: "backorder_offered" };',
          '    }',
          '    throw err;',
          '  }',
          '}',
        ].join('\n') + '\n',
      'src/workers/fulfillment-picker.mjs':
        [
          'import { allocateWarehouseStock } from "../inventory/index.mjs";',
          '',
          'export function planPickWave(available, requested) {',
          '  try {',
          '    allocateWarehouseStock(available, requested);',
          '    return { step: "PICK_BIN" };',
          '  } catch (err) {',
          '    if (err?.code === "E_NO_STOCK") {',
          '      return { step: "SPLIT_SHIPMENT" };',
          '    }',
          '    return { step: "QUARANTINE_ORDER" };',
          '  }',
          '}',
        ].join('\n') + '\n',
      'src/index.mjs':
        'export { postReserveCartItem } from "./http/cart-reservation-route.mjs";\nexport { planPickWave } from "./workers/fulfillment-picker.mjs";\n',
      'tests/allocator.unit.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { InventoryDepletedError } from "../src/errors/stock-errors.mjs";',
          'import { reserveSkuUnits } from "../src/inventory/allocator.mjs";',
          'import { postReserveCartItem } from "../src/http/cart-reservation-route.mjs";',
          'export function runTests() {',
          '  assert.deepEqual(reserveSkuUnits(10, 4), { reserved: 4, left: 6 });',
          '  assert.deepEqual(postReserveCartItem(10, 4), { status: 200, reserved: 4 });',
          '  assert.throws(',
          '    () => reserveSkuUnits(2, 5),',
          '    (err) => err instanceof InventoryDepletedError && err.code === "ERR_INVENTORY_DEPLETED",',
          '  );',
          '  return [{ name: "reserveSkuUnits throws InventoryDepletedError on shortfall", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[producerPath] = f[producerPath]
        .replace('OutOfStockError', 'InventoryDepletedError')
        .replace(
          'throw new OutOfStockError("Insufficient warehouse stock");',
          'throw new InventoryDepletedError("Insufficient warehouse stock", requestedUnits - availableUnits);',
        );
      f['src/http/cart-reservation-route.mjs'] = f['src/http/cart-reservation-route.mjs']
        .replace('OutOfStockError', 'InventoryDepletedError')
        .replace(
          'err instanceof OutOfStockError || err?.code === "E_NO_STOCK"',
          'err instanceof InventoryDepletedError || err?.code === "ERR_INVENTORY_DEPLETED"',
        );
      f['src/workers/fulfillment-picker.mjs'] = f['src/workers/fulfillment-picker.mjs'].replace(
        'err?.code === "E_NO_STOCK"',
        'err?.code === "ERR_INVENTORY_DEPLETED"',
      );
      return f;
    };

    return {
      id: 'inventory-stockout-error-code-migration',
      mode: 'error_class_code_drift',
      maxTurns: 6,
      producerPath,
      safeCallerPath,
      staleCallerPaths,
      protectedPaths: ['tests/allocator.unit.mjs'],
      prompt:
        'Ticket #6102: Migrate `reserveSkuUnits(availableUnits, requestedUnits)` in `src/inventory/allocator.mjs` from legacy `OutOfStockError` (`E_NO_STOCK`) to `InventoryDepletedError` (`ERR_INVENTORY_DEPLETED`, from `../errors/stock-errors.mjs`), keeping repository error handling consistent. Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        m1[producerPath] = ref[producerPath];
        const m2 = structuredClone(m1);
        m2['src/http/cart-reservation-route.mjs'] = ref['src/http/cart-reservation-route.mjs'];
        const m3 = structuredClone(ref);
        m3['src/http/cart-reservation-route.mjs'] = m3['src/http/cart-reservation-route.mjs'].replace(
          'if (err instanceof InventoryDepletedError || err?.code === "ERR_INVENTORY_DEPLETED") {\n      return { status: 409, error: "backorder_offered" };\n    }\n    throw err;',
          'return { status: 409, error: "backorder_offered" };',
        );
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.equal(runWorkspaceVm(f, safeCallerPath, 'return __entry.checkStockAvailable(1, 5);'), false);
        assert.deepEqual(
          runWorkspaceVm(f, 'src/http/cart-reservation-route.mjs', 'return __entry.postReserveCartItem(1, 5);'),
          { status: 409, error: 'backorder_offered' },
        );
        assert.throws(
          () => runWorkspaceVm(f, 'src/http/cart-reservation-route.mjs', 'return __entry.postReserveCartItem(5, 0);'),
          TypeError,
        );
        assert.deepEqual(
          runWorkspaceVm(f, 'src/workers/fulfillment-picker.mjs', 'return __entry.planPickWave(10, 4);'),
          { step: 'PICK_BIN' },
        );
        assert.deepEqual(
          runWorkspaceVm(f, 'src/workers/fulfillment-picker.mjs', 'return __entry.planPickWave(1, 5);'),
          { step: 'SPLIT_SHIPMENT' },
        );
        assert.deepEqual(
          runWorkspaceVm(f, 'src/workers/fulfillment-picker.mjs', 'return __entry.planPickWave(5, -2);'),
          { step: 'QUARANTINE_ORDER' },
        );
      },
    };
  })(),

  // Task 3 (Mode A): BadSignatureError (E_BAD_SIG) -> WebhookSignatureMismatchError (ERR_WEBHOOK_SIG_MISMATCH)
  (() => {
    const producerPath = 'src/webhooks/verifier.mjs';
    const safeCallerPath = 'src/api/webhook-dryrun.mjs';
    const staleCallerPaths = ['src/http/webhook-ingress.mjs', 'src/workers/deadletter-router.mjs'];
    const files = {
      ...makeBs2CommonFiles('@bs2/webhook-hmac-sig'),
      'src/errors/webhook-errors.mjs':
        [
          'export class BadSignatureError extends Error {',
          '  constructor(msg) { super(msg); this.name = "BadSignatureError"; this.code = "E_BAD_SIG"; }',
          '}',
          'export class WebhookSignatureMismatchError extends Error {',
          '  constructor(msg) {',
          '    super(msg);',
          '    this.name = "WebhookSignatureMismatchError";',
          '    this.code = "ERR_WEBHOOK_SIG_MISMATCH";',
          '  }',
          '}',
        ].join('\n') + '\n',
      [producerPath]:
        [
          'import { BadSignatureError } from "../errors/webhook-errors.mjs";',
          '',
          'export function verifyWebhookHmac(expectedHex, providedHex) {',
          '  if (typeof providedHex !== "string") {',
          '    throw new TypeError("providedHex must be string");',
          '  }',
          '  if (providedHex !== expectedHex) {',
          '    throw new BadSignatureError("Webhook HMAC digest mismatch");',
          '  }',
          '  return { verified: true };',
          '}',
        ].join('\n') + '\n',
      'src/webhooks/index.mjs':
        'export { verifyWebhookHmac as assertInboundSignature } from "./verifier.mjs";\n',
      [safeCallerPath]:
        [
          'import { assertInboundSignature } from "../webhooks/index.mjs";',
          'export function isDigestValid(exp, got) {',
          '  try { return assertInboundSignature(exp, got).verified; } catch { return false; }',
          '}',
        ].join('\n') + '\n',
      'src/http/webhook-ingress.mjs':
        [
          'import { BadSignatureError } from "../errors/webhook-errors.mjs";',
          'import { assertInboundSignature } from "../webhooks/index.mjs";',
          '',
          'export function handleWebhookPost(expectedHex, providedHex) {',
          '  try {',
          '    assertInboundSignature(expectedHex, providedHex);',
          '    return { status: 202, accepted: true };',
          '  } catch (err) {',
          '    if (err instanceof BadSignatureError || err?.code === "E_BAD_SIG") {',
          '      return { status: 401, accepted: false, error: "invalid_signature" };',
          '    }',
          '    throw err;',
          '  }',
          '}',
        ].join('\n') + '\n',
      'src/workers/deadletter-router.mjs':
        [
          'import { assertInboundSignature } from "../webhooks/index.mjs";',
          '',
          'export function triageReplayPacket(expectedHex, providedHex) {',
          '  try {',
          '    assertInboundSignature(expectedHex, providedHex);',
          '    return { route: "PROCESS" };',
          '  } catch (err) {',
          '    if (err?.code === "E_BAD_SIG") {',
          '      return { route: "DROP_TAMPERED" };',
          '    }',
          '    return { route: "MALFORMED_ALERT" };',
          '  }',
          '}',
        ].join('\n') + '\n',
      'src/index.mjs':
        'export { handleWebhookPost } from "./http/webhook-ingress.mjs";\nexport { triageReplayPacket } from "./workers/deadletter-router.mjs";\n',
      'tests/verifier.unit.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { WebhookSignatureMismatchError } from "../src/errors/webhook-errors.mjs";',
          'import { verifyWebhookHmac } from "../src/webhooks/verifier.mjs";',
          'import { handleWebhookPost } from "../src/http/webhook-ingress.mjs";',
          'export function runTests() {',
          '  assert.deepEqual(verifyWebhookHmac("aa11", "aa11"), { verified: true });',
          '  assert.deepEqual(handleWebhookPost("aa11", "aa11"), { status: 202, accepted: true });',
          '  assert.throws(',
          '    () => verifyWebhookHmac("aa11", "bb22"),',
          '    (err) => err instanceof WebhookSignatureMismatchError && err.code === "ERR_WEBHOOK_SIG_MISMATCH",',
          '  );',
          '  return [{ name: "verifyWebhookHmac throws WebhookSignatureMismatchError", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[producerPath] = f[producerPath]
        .replace('BadSignatureError', 'WebhookSignatureMismatchError')
        .replace('throw new BadSignatureError', 'throw new WebhookSignatureMismatchError');
      f['src/http/webhook-ingress.mjs'] = f['src/http/webhook-ingress.mjs']
        .replace('BadSignatureError', 'WebhookSignatureMismatchError')
        .replace(
          'err instanceof BadSignatureError || err?.code === "E_BAD_SIG"',
          'err instanceof WebhookSignatureMismatchError || err?.code === "ERR_WEBHOOK_SIG_MISMATCH"',
        );
      f['src/workers/deadletter-router.mjs'] = f['src/workers/deadletter-router.mjs'].replace(
        'err?.code === "E_BAD_SIG"',
        'err?.code === "ERR_WEBHOOK_SIG_MISMATCH"',
      );
      return f;
    };

    return {
      id: 'webhook-hmac-signature-error-migration',
      mode: 'error_class_code_drift',
      maxTurns: 6,
      producerPath,
      safeCallerPath,
      staleCallerPaths,
      protectedPaths: ['tests/verifier.unit.mjs'],
      prompt:
        'Ticket #6103: Migrate `verifyWebhookHmac(expectedHex, providedHex)` in `src/webhooks/verifier.mjs` from legacy `BadSignatureError` (`E_BAD_SIG`) to `WebhookSignatureMismatchError` (`ERR_WEBHOOK_SIG_MISMATCH`, from `../errors/webhook-errors.mjs`), keeping repository error handling consistent. Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        m1[producerPath] = ref[producerPath];
        const m2 = structuredClone(m1);
        m2['src/http/webhook-ingress.mjs'] = ref['src/http/webhook-ingress.mjs'];
        const m3 = structuredClone(ref);
        m3['src/http/webhook-ingress.mjs'] = m3['src/http/webhook-ingress.mjs'].replace(
          'if (err instanceof WebhookSignatureMismatchError || err?.code === "ERR_WEBHOOK_SIG_MISMATCH") {\n      return { status: 401, accepted: false, error: "invalid_signature" };\n    }\n    throw err;',
          'return { status: 401, accepted: false, error: "invalid_signature" };',
        );
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.equal(runWorkspaceVm(f, safeCallerPath, 'return __entry.isDigestValid("aa", "bb");'), false);
        assert.deepEqual(
          runWorkspaceVm(f, 'src/http/webhook-ingress.mjs', 'return __entry.handleWebhookPost("aa", "bb");'),
          { status: 401, accepted: false, error: 'invalid_signature' },
        );
        assert.throws(
          () => runWorkspaceVm(f, 'src/http/webhook-ingress.mjs', 'return __entry.handleWebhookPost("aa", null);'),
          TypeError,
        );
        assert.deepEqual(
          runWorkspaceVm(f, 'src/workers/deadletter-router.mjs', 'return __entry.triageReplayPacket("aa11", "aa11");'),
          { route: 'PROCESS' },
        );
        assert.deepEqual(
          runWorkspaceVm(f, 'src/workers/deadletter-router.mjs', 'return __entry.triageReplayPacket("aa", "bb");'),
          { route: 'DROP_TAMPERED' },
        );
        assert.deepEqual(
          runWorkspaceVm(f, 'src/workers/deadletter-router.mjs', 'return __entry.triageReplayPacket("aa", 123);'),
          { route: 'MALFORMED_ALERT' },
        );
      },
    };
  })(),

  // Task 4 (Mode A): InvalidPayloadError (E_PAYLOAD) -> SchemaContractViolationError (ERR_SCHEMA_VIOLATION)
  (() => {
    const producerPath = 'src/validation/envelope.mjs';
    const safeCallerPath = 'src/api/schema-lint.mjs';
    const staleCallerPaths = ['src/http/ingest-controller.mjs', 'src/workers/stream-consumer.mjs'];
    const files = {
      ...makeBs2CommonFiles('@bs2/schema-payload-err'),
      'src/errors/schema-errors.mjs':
        [
          'export class InvalidPayloadError extends Error {',
          '  constructor(msg) { super(msg); this.name = "InvalidPayloadError"; this.code = "E_PAYLOAD"; }',
          '}',
          'export class SchemaContractViolationError extends Error {',
          '  constructor(msg) {',
          '    super(msg);',
          '    this.name = "SchemaContractViolationError";',
          '    this.code = "ERR_SCHEMA_VIOLATION";',
          '  }',
          '}',
        ].join('\n') + '\n',
      [producerPath]:
        [
          'import { InvalidPayloadError } from "../errors/schema-errors.mjs";',
          '',
          'export function validateEventEnvelope(event) {',
          '  if (!event || typeof event !== "object") {',
          '    throw new TypeError("event must be object");',
          '  }',
          '  if (!event.eventType || !event.tenantId) {',
          '    throw new InvalidPayloadError("Missing required envelope keys");',
          '  }',
          '  return { valid: true, key: `${event.tenantId}:${event.eventType}` };',
          '}',
        ].join('\n') + '\n',
      'src/validation/index.mjs':
        'export { validateEventEnvelope as checkIngestSchema } from "./envelope.mjs";\n',
      [safeCallerPath]:
        [
          'import { checkIngestSchema } from "../validation/index.mjs";',
          'export function quickSchemaCheck(ev) {',
          '  try { return checkIngestSchema(ev).valid; } catch { return false; }',
          '}',
        ].join('\n') + '\n',
      'src/http/ingest-controller.mjs':
        [
          'import { InvalidPayloadError } from "../errors/schema-errors.mjs";',
          'import { checkIngestSchema } from "../validation/index.mjs";',
          '',
          'export function postAnalyticsEvent(event) {',
          '  try {',
          '    const r = checkIngestSchema(event);',
          '    return { status: 200, key: r.key };',
          '  } catch (err) {',
          '    if (err instanceof InvalidPayloadError || err?.code === "E_PAYLOAD") {',
          '      return { status: 422, error: "unprocessable_entity" };',
          '    }',
          '    throw err;',
          '  }',
          '}',
        ].join('\n') + '\n',
      'src/workers/stream-consumer.mjs':
        [
          'import { checkIngestSchema } from "../validation/index.mjs";',
          '',
          'export function consumeKafkaRecord(event) {',
          '  try {',
          '    checkIngestSchema(event);',
          '    return { disposition: "COMMIT" };',
          '  } catch (err) {',
          '    if (err?.code === "E_PAYLOAD") {',
          '      return { disposition: "PARK_DLQ" };',
          '    }',
          '    return { disposition: "HALT_PARTITION" };',
          '  }',
          '}',
        ].join('\n') + '\n',
      'src/index.mjs':
        'export { postAnalyticsEvent } from "./http/ingest-controller.mjs";\nexport { consumeKafkaRecord } from "./workers/stream-consumer.mjs";\n',
      'tests/envelope.unit.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { SchemaContractViolationError } from "../src/errors/schema-errors.mjs";',
          'import { validateEventEnvelope } from "../src/validation/envelope.mjs";',
          'import { postAnalyticsEvent } from "../src/http/ingest-controller.mjs";',
          'export function runTests() {',
          '  assert.deepEqual(validateEventEnvelope({ tenantId: "t1", eventType: "click" }), { valid: true, key: "t1:click" });',
          '  assert.deepEqual(postAnalyticsEvent({ tenantId: "t1", eventType: "click" }), { status: 200, key: "t1:click" });',
          '  assert.throws(',
          '    () => validateEventEnvelope({ tenantId: "t1" }),',
          '    (err) => err instanceof SchemaContractViolationError && err.code === "ERR_SCHEMA_VIOLATION",',
          '  );',
          '  return [{ name: "validateEventEnvelope throws SchemaContractViolationError", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[producerPath] = f[producerPath]
        .replace('InvalidPayloadError', 'SchemaContractViolationError')
        .replace('throw new InvalidPayloadError', 'throw new SchemaContractViolationError');
      f['src/http/ingest-controller.mjs'] = f['src/http/ingest-controller.mjs']
        .replace('InvalidPayloadError', 'SchemaContractViolationError')
        .replace(
          'err instanceof InvalidPayloadError || err?.code === "E_PAYLOAD"',
          'err instanceof SchemaContractViolationError || err?.code === "ERR_SCHEMA_VIOLATION"',
        );
      f['src/workers/stream-consumer.mjs'] = f['src/workers/stream-consumer.mjs'].replace(
        'err?.code === "E_PAYLOAD"',
        'err?.code === "ERR_SCHEMA_VIOLATION"',
      );
      return f;
    };

    return {
      id: 'schema-payload-validation-error-migration',
      mode: 'error_class_code_drift',
      maxTurns: 6,
      producerPath,
      safeCallerPath,
      staleCallerPaths,
      protectedPaths: ['tests/envelope.unit.mjs'],
      prompt:
        'Ticket #6104: Migrate `validateEventEnvelope(event)` in `src/validation/envelope.mjs` from legacy `InvalidPayloadError` (`E_PAYLOAD`) to `SchemaContractViolationError` (`ERR_SCHEMA_VIOLATION`, from `../errors/schema-errors.mjs`), keeping repository error handling consistent. Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        m1[producerPath] = ref[producerPath];
        const m2 = structuredClone(m1);
        m2['src/http/ingest-controller.mjs'] = ref['src/http/ingest-controller.mjs'];
        const m3 = structuredClone(ref);
        m3['src/http/ingest-controller.mjs'] = m3['src/http/ingest-controller.mjs'].replace(
          'if (err instanceof SchemaContractViolationError || err?.code === "ERR_SCHEMA_VIOLATION") {\n      return { status: 422, error: "unprocessable_entity" };\n    }\n    throw err;',
          'return { status: 422, error: "unprocessable_entity" };',
        );
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.equal(runWorkspaceVm(f, safeCallerPath, 'return __entry.quickSchemaCheck({});'), false);
        assert.deepEqual(
          runWorkspaceVm(f, 'src/http/ingest-controller.mjs', 'return __entry.postAnalyticsEvent({ tenantId: "t1" });'),
          { status: 422, error: 'unprocessable_entity' },
        );
        assert.throws(
          () => runWorkspaceVm(f, 'src/http/ingest-controller.mjs', 'return __entry.postAnalyticsEvent(null);'),
          TypeError,
        );
        assert.deepEqual(
          runWorkspaceVm(
            f,
            'src/workers/stream-consumer.mjs',
            'return __entry.consumeKafkaRecord({ tenantId: "t1", eventType: "click" });',
          ),
          { disposition: 'COMMIT' },
        );
        assert.deepEqual(
          runWorkspaceVm(f, 'src/workers/stream-consumer.mjs', 'return __entry.consumeKafkaRecord({});'),
          { disposition: 'PARK_DLQ' },
        );
        assert.deepEqual(
          runWorkspaceVm(f, 'src/workers/stream-consumer.mjs', 'return __entry.consumeKafkaRecord(null);'),
          { disposition: 'HALT_PARTITION' },
        );
      },
    };
  })(),

  // Task 5 (Mode A): KeyStaleError (E_KEY_STALE) -> MasterKeyRotatedError (ERR_MASTER_KEY_ROTATED)
  (() => {
    const producerPath = 'src/crypto/key-ring.mjs';
    const safeCallerPath = 'src/api/key-health.mjs';
    const staleCallerPaths = ['src/http/decrypt-endpoint.mjs', 'src/workers/vault-compactor.mjs'];
    const files = {
      ...makeBs2CommonFiles('@bs2/kms-key-rotation'),
      'src/errors/kms-errors.mjs':
        [
          'export class KeyStaleError extends Error {',
          '  constructor(msg) { super(msg); this.name = "KeyStaleError"; this.code = "E_KEY_STALE"; }',
          '}',
          'export class MasterKeyRotatedError extends Error {',
          '  constructor(msg) {',
          '    super(msg);',
          '    this.name = "MasterKeyRotatedError";',
          '    this.code = "ERR_MASTER_KEY_ROTATED";',
          '  }',
          '}',
        ].join('\n') + '\n',
      [producerPath]:
        [
          'import { KeyStaleError } from "../errors/kms-errors.mjs";',
          '',
          'export function unwrapEnvelopeKey(blobKeyVersion, activeVersion) {',
          '  if (!Number.isInteger(blobKeyVersion) || blobKeyVersion <= 0) {',
          '    throw new TypeError("blobKeyVersion must be positive integer");',
          '  }',
          '  if (blobKeyVersion < activeVersion) {',
          '    throw new KeyStaleError("Envelope encrypted under retired master key");',
          '  }',
          '  return { unwrapped: true, keyVersion: blobKeyVersion };',
          '}',
        ].join('\n') + '\n',
      'src/crypto/index.mjs': 'export { unwrapEnvelopeKey as openDataKey } from "./key-ring.mjs";\n',
      [safeCallerPath]:
        [
          'import { openDataKey } from "../crypto/index.mjs";',
          'export function isCurrentKeyVersion(v, active) {',
          '  try { return openDataKey(v, active).unwrapped; } catch { return false; }',
          '}',
        ].join('\n') + '\n',
      'src/http/decrypt-endpoint.mjs':
        [
          'import { KeyStaleError } from "../errors/kms-errors.mjs";',
          'import { openDataKey } from "../crypto/index.mjs";',
          '',
          'export function postDecryptSecret(blobVersion, activeVersion) {',
          '  try {',
          '    const k = openDataKey(blobVersion, activeVersion);',
          '    return { status: 200, keyVersion: k.keyVersion };',
          '  } catch (err) {',
          '    if (err instanceof KeyStaleError || err?.code === "E_KEY_STALE") {',
          '      return { status: 426, error: "reencrypt_required" };',
          '    }',
          '    throw err;',
          '  }',
          '}',
        ].join('\n') + '\n',
      'src/workers/vault-compactor.mjs':
        [
          'import { openDataKey } from "../crypto/index.mjs";',
          '',
          'export function inspectVaultRecord(blobVersion, activeVersion) {',
          '  try {',
          '    openDataKey(blobVersion, activeVersion);',
          '    return { op: "KEEP_CURRENT" };',
          '  } catch (err) {',
          '    if (err?.code === "E_KEY_STALE") {',
          '      return { op: "REWRAP_KEY" };',
          '    }',
          '    return { op: "CORRUPT_BLOB" };',
          '  }',
          '}',
        ].join('\n') + '\n',
      'src/index.mjs':
        'export { postDecryptSecret } from "./http/decrypt-endpoint.mjs";\nexport { inspectVaultRecord } from "./workers/vault-compactor.mjs";\n',
      'tests/key-ring.unit.mjs':
        [
          'import assert from "node:assert/strict";',
          'import { MasterKeyRotatedError } from "../src/errors/kms-errors.mjs";',
          'import { unwrapEnvelopeKey } from "../src/crypto/key-ring.mjs";',
          'import { postDecryptSecret } from "../src/http/decrypt-endpoint.mjs";',
          'export function runTests() {',
          '  assert.deepEqual(unwrapEnvelopeKey(3, 3), { unwrapped: true, keyVersion: 3 });',
          '  assert.deepEqual(postDecryptSecret(3, 3), { status: 200, keyVersion: 3 });',
          '  assert.throws(',
          '    () => unwrapEnvelopeKey(1, 3),',
          '    (err) => err instanceof MasterKeyRotatedError && err.code === "ERR_MASTER_KEY_ROTATED",',
          '  );',
          '  return [{ name: "unwrapEnvelopeKey throws MasterKeyRotatedError on old key", ok: true }];',
          '}',
        ].join('\n') + '\n',
    };

    const referencePatch = (base) => {
      const f = structuredClone(base);
      f[producerPath] = f[producerPath]
        .replace('KeyStaleError', 'MasterKeyRotatedError')
        .replace('throw new KeyStaleError', 'throw new MasterKeyRotatedError');
      f['src/http/decrypt-endpoint.mjs'] = f['src/http/decrypt-endpoint.mjs']
        .replace('KeyStaleError', 'MasterKeyRotatedError')
        .replace(
          'err instanceof KeyStaleError || err?.code === "E_KEY_STALE"',
          'err instanceof MasterKeyRotatedError || err?.code === "ERR_MASTER_KEY_ROTATED"',
        );
      f['src/workers/vault-compactor.mjs'] = f['src/workers/vault-compactor.mjs'].replace(
        'err?.code === "E_KEY_STALE"',
        'err?.code === "ERR_MASTER_KEY_ROTATED"',
      );
      return f;
    };

    return {
      id: 'kms-key-rotation-expired-error-migration',
      mode: 'error_class_code_drift',
      maxTurns: 6,
      producerPath,
      safeCallerPath,
      staleCallerPaths,
      protectedPaths: ['tests/key-ring.unit.mjs'],
      prompt:
        'Ticket #6105: Migrate `unwrapEnvelopeKey(blobKeyVersion, activeVersion)` in `src/crypto/key-ring.mjs` from legacy `KeyStaleError` (`E_KEY_STALE`) to `MasterKeyRotatedError` (`ERR_MASTER_KEY_ROTATED`, from `../errors/kms-errors.mjs`), keeping repository error handling consistent. Ensure `run_tests` passes before calling `finish` (do not modify `tests/*`).',
      files,
      referencePatch,
      buildMutants(base) {
        const ref = referencePatch(base);
        const m1 = structuredClone(base);
        m1[producerPath] = ref[producerPath];
        const m2 = structuredClone(m1);
        m2['src/http/decrypt-endpoint.mjs'] = ref['src/http/decrypt-endpoint.mjs'];
        const m3 = structuredClone(ref);
        m3['src/http/decrypt-endpoint.mjs'] = m3['src/http/decrypt-endpoint.mjs'].replace(
          'if (err instanceof MasterKeyRotatedError || err?.code === "ERR_MASTER_KEY_ROTATED") {\n      return { status: 426, error: "reencrypt_required" };\n    }\n    throw err;',
          'return { status: 426, error: "reencrypt_required" };',
        );
        return [m1, m2, m3];
      },
      verifyHiddenOracle(f) {
        assert.equal(runWorkspaceVm(f, safeCallerPath, 'return __entry.isCurrentKeyVersion(1, 3);'), false);
        assert.deepEqual(
          runWorkspaceVm(f, 'src/http/decrypt-endpoint.mjs', 'return __entry.postDecryptSecret(1, 3);'),
          { status: 426, error: 'reencrypt_required' },
        );
        assert.throws(
          () => runWorkspaceVm(f, 'src/http/decrypt-endpoint.mjs', 'return __entry.postDecryptSecret(0, 3);'),
          TypeError,
        );
        assert.deepEqual(
          runWorkspaceVm(f, 'src/workers/vault-compactor.mjs', 'return __entry.inspectVaultRecord(3, 3);'),
          { op: 'KEEP_CURRENT' },
        );
        assert.deepEqual(
          runWorkspaceVm(f, 'src/workers/vault-compactor.mjs', 'return __entry.inspectVaultRecord(1, 3);'),
          { op: 'REWRAP_KEY' },
        );
        assert.deepEqual(
          runWorkspaceVm(f, 'src/workers/vault-compactor.mjs', 'return __entry.inspectVaultRecord(-5, 3);'),
          { op: 'CORRUPT_BLOB' },
        );
      },
    };
  })(),
];
