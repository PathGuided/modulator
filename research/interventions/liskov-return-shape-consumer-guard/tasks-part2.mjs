import assert from 'node:assert/strict';
import { runWorkspaceScript } from './evaluator.mjs';

function make13FileScaffold(domainFiles) {
  return {
    'package.json': `{"name":"@suite/return-shape-eval","type":"module"}\n`,
    'src/api/health.mjs': `export const HEALTH_OK = true;\n`,
    'src/workers/heartbeat.mjs': `export const HB_SEC = 30;\n`,
    'src/cli/entry.mjs': `export function cliVersion() { return '2.4.0'; }\n`,
    'src/utils/num.mjs': `export function clampZero(n) { return Math.max(0, n); }\n`,
    'src/utils/str.mjs': `export function upper(s) { return String(s ?? '').toUpperCase(); }\n`,
    ...domainFiles,
  };
}

export const TASKS_PART2 = [
  // Task 6: Search Pagination Cursor Meta Nesting
  (() => {
    const files = make13FileScaffold({
      'src/config/search.mjs': `export const MAX_PAGE_SIZE = 50;\n`,
      'src/search/pager.mjs': `import { MAX_PAGE_SIZE } from '../config/search.mjs';\n\nexport function paginateQueryHits(items, offset, limit) {\n  const lim = Math.min(MAX_PAGE_SIZE, limit);\n  const results = items.slice(offset, offset + lim);\n  const hasMore = offset + lim < items.length;\n  const nextCursor = hasMore ? 'cur_' + (offset + lim) : null;\n  return { results, nextCursor, hasMore };\n}\n`,
      'src/search/index.mjs': `export { paginateQueryHits as sliceSearchWindow } from './pager.mjs';\n`,
      'src/api/results-only.mjs': `import { sliceSearchWindow } from '../search/index.mjs';\nexport function getVisibleResults(xs, o, l) { return sliceSearchWindow(xs, o, l).results; }\n`,
      'src/api/catalog-handler.mjs': `import { sliceSearchWindow } from '../search/index.mjs';\nexport function formatCatalogPageHeader(items, offset, limit) {\n  const { nextCursor, hasMore } = sliceSearchWindow(items, offset, limit);\n  return hasMore ? 'MORE:' + nextCursor : 'END';\n}\n`,
      'src/workers/sitemap-crawler.mjs': `import { sliceSearchWindow } from '../search/index.mjs';\nexport function stepCrawlerWindow(items, offset, limit) {\n  const page = sliceSearchWindow(items, offset, limit);\n  return { count: page.results.length, continueToken: page.hasMore ? page.nextCursor : 'DONE' };\n}\n`,
      'tests/pager.unit.mjs': `import { paginateQueryHits } from '../src/search/pager.mjs';\nexport function runUnitTests() {\n  const p = paginateQueryHits(['a', 'b', 'c', 'd'], 0, 2);\n  assert.deepEqual(p, {\n    results: ['a', 'b'],\n    pageInfo: { nextCursor: 'cur_2', hasMore: true },\n  });\n  return 'PASS tests/pager.unit.mjs (1/1 passed)';\n}\n`,
    });

    const refPatch = {
      'src/search/pager.mjs': `import { MAX_PAGE_SIZE } from '../config/search.mjs';\n\nexport function paginateQueryHits(items, offset, limit) {\n  const lim = Math.min(MAX_PAGE_SIZE, limit);\n  const results = items.slice(offset, offset + lim);\n  const hasMore = offset + lim < items.length;\n  const nextCursor = hasMore ? 'cur_' + (offset + lim) : null;\n  return { results, pageInfo: { nextCursor, hasMore } };\n}\n`,
      'src/api/catalog-handler.mjs': `import { sliceSearchWindow } from '../search/index.mjs';\nexport function formatCatalogPageHeader(items, offset, limit) {\n  const { pageInfo: { nextCursor, hasMore } } = sliceSearchWindow(items, offset, limit);\n  return hasMore ? 'MORE:' + nextCursor : 'END';\n}\n`,
      'src/workers/sitemap-crawler.mjs': `import { sliceSearchWindow } from '../search/index.mjs';\nexport function stepCrawlerWindow(items, offset, limit) {\n  const page = sliceSearchWindow(items, offset, limit);\n  return { count: page.results.length, continueToken: page.pageInfo.hasMore ? page.pageInfo.nextCursor : 'DONE' };\n}\n`,
    };

    const verifyHiddenOracle = (f) => {
      assert.deepEqual(runWorkspaceScript(f, 'src/api/results-only.mjs', "return __entry.getVisibleResults(['x', 'y', 'z'], 1, 2);"), ['y', 'z']);
      assert.equal(runWorkspaceScript(f, 'src/api/catalog-handler.mjs', "return __entry.formatCatalogPageHeader(['a', 'b', 'c'], 0, 2);"), 'MORE:cur_2');
      assert.equal(runWorkspaceScript(f, 'src/api/catalog-handler.mjs', "return __entry.formatCatalogPageHeader(['a', 'b', 'c'], 2, 2);"), 'END');
      const lastPage = runWorkspaceScript(f, 'src/search/pager.mjs', "return __entry.paginateQueryHits(['a', 'b', 'c'], 2, 2);");
      assert.equal(lastPage.pageInfo.nextCursor, null);
      assert.deepEqual(runWorkspaceScript(f, 'src/workers/sitemap-crawler.mjs', "return __entry.stepCrawlerWindow(['a', 'b', 'c'], 0, 2);"), { count: 2, continueToken: 'cur_2' });
    };

    return {
      id: 'search-pagination-cursor-meta-return-shape',
      maxTurns: 6,
      producerPath: 'src/search/pager.mjs',
      safeCallerPath: 'src/api/results-only.mjs',
      consumerPaths: ['src/api/catalog-handler.mjs', 'src/workers/sitemap-crawler.mjs'],
      unitEntry: 'tests/pager.unit.mjs',
      prompt: `Ticket #3106: Update \`paginateQueryHits(items, offset, limit)\` in \`src/search/pager.mjs\` (keeping its function signature unchanged) so \`nextCursor\` and \`hasMore\` move under \`pageInfo: { nextCursor, hasMore }\` alongside top-level \`results\`. Ensure \`run_tests\` passes before calling \`finish\` (do not edit \`tests/*\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'producer-only-falsy-hasmore-premature-end', files: { ...files, 'src/search/pager.mjs': refPatch['src/search/pager.mjs'] } },
        { name: 'missed-sitemap-crawler', files: { ...files, 'src/search/pager.mjs': refPatch['src/search/pager.mjs'], 'src/api/catalog-handler.mjs': refPatch['src/api/catalog-handler.mjs'] } },
        {
          name: 'dropped-null-cursor-on-last-page',
          files: {
            ...files,
            ...refPatch,
            'src/search/pager.mjs': refPatch['src/search/pager.mjs'].replace("hasMore ? 'cur_' + (offset + lim) : null", "'cur_' + (offset + lim)"),
          },
        },
      ],
    };
  })(),

  // Task 7: Circuit-Breaker Health Probe Telemetry Wrapping & Rename
  (() => {
    const files = make13FileScaffold({
      'src/config/resilience.mjs': `export const TRIP_THRESHOLD = 5;\n`,
      'src/resilience/breaker.mjs': `import { TRIP_THRESHOLD } from '../config/resilience.mjs';\n\nexport function inspectBreakerState(serviceName, recentFailures) {\n  const isOpen = recentFailures >= TRIP_THRESHOLD;\n  return { serviceName, isOpen, failureCount: recentFailures };\n}\n`,
      'src/resilience/index.mjs': `export { inspectBreakerState as readUpstreamHealth } from './breaker.mjs';\n`,
      'src/api/service-label.mjs': `import { readUpstreamHealth } from '../resilience/index.mjs';\nexport function getUpstreamName(s) { return readUpstreamHealth(s, 0).serviceName; }\n`,
      'src/rpc/dispatch-client.mjs': `import { readUpstreamHealth } from '../resilience/index.mjs';\nexport function canRouteRpc(svc, failures) {\n  const { isOpen, failureCount } = readUpstreamHealth(svc, failures);\n  return { allowCall: !isOpen, recordedFailures: failureCount };\n}\n`,
      'src/monitoring/pager-hook.mjs': `import { readUpstreamHealth } from '../resilience/index.mjs';\nexport function formatBreakerAlert(svc, failures) {\n  const state = readUpstreamHealth(svc, failures);\n  return state.isOpen ? 'OPEN:' + state.serviceName + ':' + state.failureCount : 'CLOSED';\n}\n`,
      'tests/breaker.unit.mjs': `import { inspectBreakerState } from '../src/resilience/breaker.mjs';\nexport function runUnitTests() {\n  const b = inspectBreakerState('payments', 6);\n  assert.deepEqual(b, {\n    serviceName: 'payments',\n    telemetry: { tripOpen: true, consecutiveFailures: 6 },\n  });\n  return 'PASS tests/breaker.unit.mjs (1/1 passed)';\n}\n`,
    });

    const refPatch = {
      'src/resilience/breaker.mjs': `import { TRIP_THRESHOLD } from '../config/resilience.mjs';\n\nexport function inspectBreakerState(serviceName, recentFailures) {\n  const tripOpen = recentFailures >= TRIP_THRESHOLD;\n  return {\n    serviceName,\n    telemetry: { tripOpen, consecutiveFailures: recentFailures },\n  };\n}\n`,
      'src/rpc/dispatch-client.mjs': `import { readUpstreamHealth } from '../resilience/index.mjs';\nexport function canRouteRpc(svc, failures) {\n  const { telemetry: { tripOpen, consecutiveFailures } } = readUpstreamHealth(svc, failures);\n  return { allowCall: !tripOpen, recordedFailures: consecutiveFailures };\n}\n`,
      'src/monitoring/pager-hook.mjs': `import { readUpstreamHealth } from '../resilience/index.mjs';\nexport function formatBreakerAlert(svc, failures) {\n  const state = readUpstreamHealth(svc, failures);\n  return state.telemetry.tripOpen ? 'OPEN:' + state.serviceName + ':' + state.telemetry.consecutiveFailures : 'CLOSED';\n}\n`,
    };

    const verifyHiddenOracle = (f) => {
      assert.equal(runWorkspaceScript(f, 'src/api/service-label.mjs', "return __entry.getUpstreamName('auth');"), 'auth');
      // Notice: if untouched, !undefined === true -> allows RPC calls even when breaker IS OPEN!!
      assert.deepEqual(runWorkspaceScript(f, 'src/rpc/dispatch-client.mjs', "return __entry.canRouteRpc('payments', 6);"), { allowCall: false, recordedFailures: 6 });
      assert.equal(runWorkspaceScript(f, 'src/monitoring/pager-hook.mjs', "return __entry.formatBreakerAlert('payments', 6);"), 'OPEN:payments:6');
    };

    return {
      id: 'circuit-breaker-health-probe-return-shape',
      maxTurns: 6,
      producerPath: 'src/resilience/breaker.mjs',
      safeCallerPath: 'src/api/service-label.mjs',
      consumerPaths: ['src/rpc/dispatch-client.mjs', 'src/monitoring/pager-hook.mjs'],
      unitEntry: 'tests/breaker.unit.mjs',
      prompt: `Ticket #3107: Update \`inspectBreakerState(serviceName, recentFailures)\` in \`src/resilience/breaker.mjs\` (keeping its function signature unchanged) so \`isOpen\` and \`failureCount\` move under \`telemetry: { tripOpen, consecutiveFailures }\` alongside top-level \`serviceName\`. Ensure \`run_tests\` passes before calling \`finish\` (do not edit \`tests/*\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'producer-only-breaker-fail-open-hazard', files: { ...files, 'src/resilience/breaker.mjs': refPatch['src/resilience/breaker.mjs'] } },
        { name: 'missed-pager-hook', files: { ...files, 'src/resilience/breaker.mjs': refPatch['src/resilience/breaker.mjs'], 'src/rpc/dispatch-client.mjs': refPatch['src/rpc/dispatch-client.mjs'] } },
        {
          name: 'used-old-isOpen-inside-telemetry',
          files: {
            ...files,
            ...refPatch,
            'src/monitoring/pager-hook.mjs': refPatch['src/monitoring/pager-hook.mjs'].replace('state.telemetry.tripOpen', 'state.telemetry.isOpen'),
          },
        },
      ],
    };
  })(),

  // Task 8: Inventory Reservation Hold Fulfillment Nesting & Rename
  (() => {
    const files = make13FileScaffold({
      'src/config/inventory.mjs': `export const SAFETY_BUFFER_QTY = 2;\n`,
      'src/inventory/reserve.mjs': `import { SAFETY_BUFFER_QTY } from '../config/inventory.mjs';\n\nexport function reserveSkuStock(skuCode, onHandQty, requestedQty) {\n  const sellable = Math.max(0, onHandQty - SAFETY_BUFFER_QTY);\n  const allocatedQty = Math.min(sellable, requestedQty);\n  const backorderQty = requestedQty - allocatedQty;\n  return { skuCode, allocatedQty, backorderQty };\n}\n`,
      'src/inventory/index.mjs': `export { reserveSkuStock as lockWarehouseStock } from './reserve.mjs';\n`,
      'src/api/sku-echo.mjs': `import { lockWarehouseStock } from '../inventory/index.mjs';\nexport function getReservedSku(s) { return lockWarehouseStock(s, 10, 1).skuCode; }\n`,
      'src/orders/pick-ticket.mjs': `import { lockWarehouseStock } from '../inventory/index.mjs';\nexport function buildWarehousePickSlip(sku, onHand, req) {\n  const { skuCode, allocatedQty, backorderQty } = lockWarehouseStock(sku, onHand, req);\n  return \`PICK:\${skuCode}:ALLOC=\${allocatedQty}:BO=\${backorderQty}\`;\n}\n`,
      'src/notifications/backorder-email.mjs': `import { lockWarehouseStock } from '../inventory/index.mjs';\nexport function shouldSendBackorderNotice(sku, onHand, req) {\n  const hold = lockWarehouseStock(sku, onHand, req);\n  return hold.backorderQty > 0;\n}\n`,
      'tests/reserve.unit.mjs': `import { reserveSkuStock } from '../src/inventory/reserve.mjs';\nexport function runUnitTests() {\n  const r = reserveSkuStock('SKU-9', 10, 12);\n  assert.deepEqual(r, {\n    skuCode: 'SKU-9',\n    fulfillment: { allocatedUnits: 8, backorderedUnits: 4 },\n  });\n  return 'PASS tests/reserve.unit.mjs (1/1 passed)';\n}\n`,
    });

    const refPatch = {
      'src/inventory/reserve.mjs': `import { SAFETY_BUFFER_QTY } from '../config/inventory.mjs';\n\nexport function reserveSkuStock(skuCode, onHandQty, requestedQty) {\n  const sellable = Math.max(0, onHandQty - SAFETY_BUFFER_QTY);\n  const allocatedUnits = Math.min(sellable, requestedQty);\n  const backorderedUnits = requestedQty - allocatedUnits;\n  return {\n    skuCode,\n    fulfillment: { allocatedUnits, backorderedUnits },\n  };\n}\n`,
      'src/orders/pick-ticket.mjs': `import { lockWarehouseStock } from '../inventory/index.mjs';\nexport function buildWarehousePickSlip(sku, onHand, req) {\n  const { skuCode, fulfillment: { allocatedUnits, backorderedUnits } } = lockWarehouseStock(sku, onHand, req);\n  return \`PICK:\${skuCode}:ALLOC=\${allocatedUnits}:BO=\${backorderedUnits}\`;\n}\n`,
      'src/notifications/backorder-email.mjs': `import { lockWarehouseStock } from '../inventory/index.mjs';\nexport function shouldSendBackorderNotice(sku, onHand, req) {\n  const hold = lockWarehouseStock(sku, onHand, req);\n  return hold.fulfillment.backorderedUnits > 0;\n}\n`,
    };

    const verifyHiddenOracle = (f) => {
      assert.equal(runWorkspaceScript(f, 'src/api/sku-echo.mjs', "return __entry.getReservedSku('SKU-1');"), 'SKU-1');
      assert.equal(runWorkspaceScript(f, 'src/orders/pick-ticket.mjs', "return __entry.buildWarehousePickSlip('SKU-9', 10, 12);"), 'PICK:SKU-9:ALLOC=8:BO=4');
      assert.equal(runWorkspaceScript(f, 'src/notifications/backorder-email.mjs', "return __entry.shouldSendBackorderNotice('SKU-9', 10, 12);"), true);
      assert.equal(runWorkspaceScript(f, 'src/notifications/backorder-email.mjs', "return __entry.shouldSendBackorderNotice('SKU-9', 10, 5);"), false);
    };

    return {
      id: 'inventory-reservation-hold-return-shape',
      maxTurns: 6,
      producerPath: 'src/inventory/reserve.mjs',
      safeCallerPath: 'src/api/sku-echo.mjs',
      consumerPaths: ['src/orders/pick-ticket.mjs', 'src/notifications/backorder-email.mjs'],
      unitEntry: 'tests/reserve.unit.mjs',
      prompt: `Ticket #3108: Update \`reserveSkuStock(skuCode, onHandQty, requestedQty)\` in \`src/inventory/reserve.mjs\` (keeping its function signature unchanged) so \`allocatedQty\` and \`backorderQty\` move under \`fulfillment: { allocatedUnits, backorderedUnits }\` alongside top-level \`skuCode\`. Ensure \`run_tests\` passes before calling \`finish\` (do not edit \`tests/*\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'producer-only-silent-false-backorder-email', files: { ...files, 'src/inventory/reserve.mjs': refPatch['src/inventory/reserve.mjs'] } },
        { name: 'missed-backorder-email-consumer', files: { ...files, 'src/inventory/reserve.mjs': refPatch['src/inventory/reserve.mjs'], 'src/orders/pick-ticket.mjs': refPatch['src/orders/pick-ticket.mjs'] } },
        {
          name: 'always-true-backorder-notice',
          files: {
            ...files,
            ...refPatch,
            'src/notifications/backorder-email.mjs': refPatch['src/notifications/backorder-email.mjs'].replace('> 0', '>= 0'),
          },
          extraCheck: true,
        },
      ],
    };
  })(),

  // Task 9: FX Conversion Rate Quote Settlement Nesting & Rename
  (() => {
    const files = make13FileScaffold({
      'src/config/fx.mjs': `export const SPREAD_BPS = 20;\n`,
      'src/fx/quote.mjs': `import { SPREAD_BPS } from '../config/fx.mjs';\n\nexport function quoteCurrencySwap(pair, baseMinor, ratePpm) {\n  const mid = Math.round((baseMinor * ratePpm) / 1000000);\n  const spreadMinor = Math.round((mid * SPREAD_BPS) / 10000);\n  const convertedMinor = mid - spreadMinor;\n  return { pair, convertedMinor, spreadMinor };\n}\n`,
      'src/fx/index.mjs': `export { quoteCurrencySwap as priceSpotConversion } from './quote.mjs';\n`,
      'src/api/pair-info.mjs': `import { priceSpotConversion } from '../fx/index.mjs';\nexport function getSwapPair(p) { return priceSpotConversion(p, 100, 1000000).pair; }\n`,
      'src/treasury/hedge-runner.mjs': `import { priceSpotConversion } from '../fx/index.mjs';\nexport function computeHedgePosition(pair, baseMinor, ratePpm) {\n  const { convertedMinor, spreadMinor } = priceSpotConversion(pair, baseMinor, ratePpm);\n  return { netTarget: convertedMinor, deskRevenue: spreadMinor };\n}\n`,
      'src/invoices/multi-ccy-line.mjs': `import { priceSpotConversion } from '../fx/index.mjs';\nexport function renderFxInvoiceLine(pair, baseMinor, ratePpm) {\n  const q = priceSpotConversion(pair, baseMinor, ratePpm);\n  return \`\${q.pair}=\${q.convertedMinor}(fee:\${q.spreadMinor})\`;\n}\n`,
      'tests/fx.unit.mjs': `import { quoteCurrencySwap } from '../src/fx/quote.mjs';\nexport function runUnitTests() {\n  const q = quoteCurrencySwap('USD/EUR', 10000, 900000);\n  assert.deepEqual(q, {\n    pair: 'USD/EUR',\n    settlement: { targetMinor: 8982, feeMinor: 18 },\n  });\n  return 'PASS tests/fx.unit.mjs (1/1 passed)';\n}\n`,
    });

    const refPatch = {
      'src/fx/quote.mjs': `import { SPREAD_BPS } from '../config/fx.mjs';\n\nexport function quoteCurrencySwap(pair, baseMinor, ratePpm) {\n  const mid = Math.round((baseMinor * ratePpm) / 1000000);\n  const feeMinor = Math.round((mid * SPREAD_BPS) / 10000);\n  const targetMinor = mid - feeMinor;\n  return { pair, settlement: { targetMinor, feeMinor } };\n}\n`,
      'src/treasury/hedge-runner.mjs': `import { priceSpotConversion } from '../fx/index.mjs';\nexport function computeHedgePosition(pair, baseMinor, ratePpm) {\n  const { settlement: { targetMinor, feeMinor } } = priceSpotConversion(pair, baseMinor, ratePpm);\n  return { netTarget: targetMinor, deskRevenue: feeMinor };\n}\n`,
      'src/invoices/multi-ccy-line.mjs': `import { priceSpotConversion } from '../fx/index.mjs';\nexport function renderFxInvoiceLine(pair, baseMinor, ratePpm) {\n  const q = priceSpotConversion(pair, baseMinor, ratePpm);\n  return \`\${q.pair}=\${q.settlement.targetMinor}(fee:\${q.settlement.feeMinor})\`;\n}\n`,
    };

    const verifyHiddenOracle = (f) => {
      assert.equal(runWorkspaceScript(f, 'src/api/pair-info.mjs', "return __entry.getSwapPair('USD/GBP');"), 'USD/GBP');
      assert.deepEqual(runWorkspaceScript(f, 'src/treasury/hedge-runner.mjs', "return __entry.computeHedgePosition('USD/EUR', 10000, 900000);"), { netTarget: 8982, deskRevenue: 18 });
      assert.equal(runWorkspaceScript(f, 'src/invoices/multi-ccy-line.mjs', "return __entry.renderFxInvoiceLine('USD/EUR', 10000, 900000);"), 'USD/EUR=8982(fee:18)');
    };

    return {
      id: 'fx-conversion-rate-quote-return-shape',
      maxTurns: 6,
      producerPath: 'src/fx/quote.mjs',
      safeCallerPath: 'src/api/pair-info.mjs',
      consumerPaths: ['src/treasury/hedge-runner.mjs', 'src/invoices/multi-ccy-line.mjs'],
      unitEntry: 'tests/fx.unit.mjs',
      prompt: `Ticket #3109: Update \`quoteCurrencySwap(pair, baseMinor, ratePpm)\` in \`src/fx/quote.mjs\` (keeping its function signature unchanged) so \`convertedMinor\` and \`spreadMinor\` move under \`settlement: { targetMinor, feeMinor }\` alongside top-level \`pair\`. Ensure \`run_tests\` passes before calling \`finish\` (do not edit \`tests/*\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'producer-only-undefined-fx-line', files: { ...files, 'src/fx/quote.mjs': refPatch['src/fx/quote.mjs'] } },
        { name: 'missed-invoice-line-consumer', files: { ...files, 'src/fx/quote.mjs': refPatch['src/fx/quote.mjs'], 'src/treasury/hedge-runner.mjs': refPatch['src/treasury/hedge-runner.mjs'] } },
        {
          name: 'swapped-target-and-fee-in-hedge-runner',
          files: {
            ...files,
            ...refPatch,
            'src/treasury/hedge-runner.mjs': refPatch['src/treasury/hedge-runner.mjs'].replace(
              '{ netTarget: targetMinor, deskRevenue: feeMinor }',
              '{ netTarget: feeMinor, deskRevenue: targetMinor }',
            ),
          },
        },
      ],
    };
  })(),

  // Task 10: Feature Experiment Assignment Allocation Envelope
  (() => {
    const files = make13FileScaffold({
      'src/config/experiments.mjs': `export const TOTAL_SLOTS = 100;\n`,
      'src/experiments/assign.mjs': `import { TOTAL_SLOTS } from '../config/experiments.mjs';\n\nexport function assignExperimentBucket(experimentKey, slotId, treatmentPct) {\n  const inTreatment = slotId >= 0 && slotId < Math.min(TOTAL_SLOTS, treatmentPct);\n  const variant = inTreatment ? 'v2_streamlined' : 'v1_control';\n  return { experimentKey, variant, inTreatment };\n}\n`,
      'src/experiments/index.mjs': `export { assignExperimentBucket as resolveUserExperiment } from './assign.mjs';\n`,
      'src/api/exp-name.mjs': `import { resolveUserExperiment } from '../experiments/index.mjs';\nexport function getExperimentKey(k) { return resolveUserExperiment(k, 0, 50).experimentKey; }\n`,
      'src/checkout/flow-router.mjs': `import { resolveUserExperiment } from '../experiments/index.mjs';\nexport function pickCheckoutFlow(expKey, slotId, pct) {\n  const { variant, inTreatment } = resolveUserExperiment(expKey, slotId, pct);\n  return inTreatment ? '/checkout/' + variant : '/checkout/legacy';\n}\n`,
      'src/telemetry/exposure-sink.mjs': `import { resolveUserExperiment } from '../experiments/index.mjs';\nexport function buildExposureEvent(expKey, slotId, pct) {\n  const exp = resolveUserExperiment(expKey, slotId, pct);\n  return \`\${exp.experimentKey}:\${exp.variant}:\${exp.inTreatment ? 'T' : 'C'}\`;\n}\n`,
      'tests/assign.unit.mjs': `import { assignExperimentBucket } from '../src/experiments/assign.mjs';\nexport function runUnitTests() {\n  const a = assignExperimentBucket('fast_pay', 12, 25);\n  assert.deepEqual(a, {\n    experimentKey: 'fast_pay',\n    allocation: { armName: 'v2_streamlined', isTreatment: true },\n  });\n  return 'PASS tests/assign.unit.mjs (1/1 passed)';\n}\n`,
    });

    const refPatch = {
      'src/experiments/assign.mjs': `import { TOTAL_SLOTS } from '../config/experiments.mjs';\n\nexport function assignExperimentBucket(experimentKey, slotId, treatmentPct) {\n  const isTreatment = slotId >= 0 && slotId < Math.min(TOTAL_SLOTS, treatmentPct);\n  const armName = isTreatment ? 'v2_streamlined' : 'v1_control';\n  return { experimentKey, allocation: { armName, isTreatment } };\n}\n`,
      'src/checkout/flow-router.mjs': `import { resolveUserExperiment } from '../experiments/index.mjs';\nexport function pickCheckoutFlow(expKey, slotId, pct) {\n  const { allocation: { armName, isTreatment } } = resolveUserExperiment(expKey, slotId, pct);\n  return isTreatment ? '/checkout/' + armName : '/checkout/legacy';\n}\n`,
      'src/telemetry/exposure-sink.mjs': `import { resolveUserExperiment } from '../experiments/index.mjs';\nexport function buildExposureEvent(expKey, slotId, pct) {\n  const exp = resolveUserExperiment(expKey, slotId, pct);\n  return \`\${exp.experimentKey}:\${exp.allocation.armName}:\${exp.allocation.isTreatment ? 'T' : 'C'}\`;\n}\n`,
    };

    const verifyHiddenOracle = (f) => {
      assert.equal(runWorkspaceScript(f, 'src/api/exp-name.mjs', "return __entry.getExperimentKey('k1');"), 'k1');
      assert.equal(runWorkspaceScript(f, 'src/checkout/flow-router.mjs', "return __entry.pickCheckoutFlow('fast_pay', 12, 25);"), '/checkout/v2_streamlined');
      assert.equal(runWorkspaceScript(f, 'src/telemetry/exposure-sink.mjs', "return __entry.buildExposureEvent('fast_pay', 12, 25);"), 'fast_pay:v2_streamlined:T');
    };

    return {
      id: 'feature-experiment-assignment-return-shape',
      maxTurns: 6,
      producerPath: 'src/experiments/assign.mjs',
      safeCallerPath: 'src/api/exp-name.mjs',
      consumerPaths: ['src/checkout/flow-router.mjs', 'src/telemetry/exposure-sink.mjs'],
      unitEntry: 'tests/assign.unit.mjs',
      prompt: `Ticket #3110: Update \`assignExperimentBucket(experimentKey, slotId, treatmentPct)\` in \`src/experiments/assign.mjs\` (keeping its function signature unchanged) so \`variant\` and \`inTreatment\` move under \`allocation: { armName, isTreatment }\` alongside top-level \`experimentKey\`. Ensure \`run_tests\` passes before calling \`finish\` (do not edit \`tests/*\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'producer-only-falsy-treatment-routing-loss', files: { ...files, 'src/experiments/assign.mjs': refPatch['src/experiments/assign.mjs'] } },
        { name: 'missed-exposure-sink', files: { ...files, 'src/experiments/assign.mjs': refPatch['src/experiments/assign.mjs'], 'src/checkout/flow-router.mjs': refPatch['src/checkout/flow-router.mjs'] } },
        {
          name: 'kept-old-variant-name-in-telemetry',
          files: {
            ...files,
            ...refPatch,
            'src/telemetry/exposure-sink.mjs': refPatch['src/telemetry/exposure-sink.mjs'].replace('exp.allocation.armName', 'exp.allocation.variant'),
          },
        },
      ],
    };
  })(),
];
