import assert from 'node:assert/strict';
import { runWorkspaceAsync } from './evaluator.mjs';

function make13FileScaffold(domainFiles) {
  return {
    'package.json': `{"name":"@suite/async-color-eval","type":"module"}\n`,
    'src/api/health.mjs': `export const HEALTH_OK = true;\n`,
    'src/workers/heartbeat.mjs': `export const HB_SEC = 30;\n`,
    'src/cli/entry.mjs': `export function cliTag() { return 'v3.0'; }\n`,
    'src/utils/str.mjs': `export function clean(s) { return String(s ?? '').trim(); }\n`,
    ...domainFiles,
  };
}

export const TASKS_PART2 = [
  // Task 6: Sanctions Watchlist Filter-Promise + Sync Wire Gate Wrapper
  (() => {
    const files = make13FileScaffold({
      'src/stores/ofac-store.mjs': `const SANCTIONED = new Set(['IBAN-SDN-9', 'IBAN-SDN-4']);\nexport async function queryWatchlist(iban) {\n  await Promise.resolve();\n  return { sanctioned: SANCTIONED.has(iban) };\n}\n`,
      'src/compliance/ofac.mjs': `export function isCounterpartyCleared(iban) {\n  return iban !== 'IBAN-SDN-9';\n}\n`,
      'src/compliance/index.mjs': `export { isCounterpartyCleared as verifyIbanClean } from './ofac.mjs';\n`,
      'src/api/iban-check.mjs': `import { verifyIbanClean } from '../compliance/index.mjs';\nexport async function checkSingleIban(i) { return await verifyIbanClean(i); }\n`,
      'src/workers/swift-batch.mjs': `import { verifyIbanClean } from '../compliance/index.mjs';\nexport async function filterClearedWires(ibans) {\n  return ibans.filter((iban) => verifyIbanClean(iban));\n}\n`,
      'src/payments/wire-gate.mjs': `import { verifyIbanClean } from '../compliance/index.mjs';\nexport function adjudicateWireTransfer(iban) {\n  const clean = verifyIbanClean(iban);\n  return clean ? 'RELEASE' : 'FREEZE';\n}\n`,
      'src/api/wire-route.mjs': `import { adjudicateWireTransfer } from '../payments/wire-gate.mjs';\nexport async function submitWireRoute(iban) {\n  const action = adjudicateWireTransfer(iban);\n  return { iban, action };\n}\n`,
      'tests/ofac.unit.mjs': `import { isCounterpartyCleared } from '../src/compliance/ofac.mjs';\nexport async function runUnitTests() {\n  const p = isCounterpartyCleared('IBAN-SDN-4');\n  assert.equal(typeof p?.then, 'function');\n  assert.equal(await p, false);\n  assert.equal(await isCounterpartyCleared('IBAN-OK-1'), true);\n  return 'PASS tests/ofac.unit.mjs (2/2 passed)';\n}\n`,
    });

    const refPatch = {
      'src/compliance/ofac.mjs': `import { queryWatchlist } from '../stores/ofac-store.mjs';\nexport async function isCounterpartyCleared(iban) {\n  const hit = await queryWatchlist(iban);\n  return !hit.sanctioned;\n}\n`,
      'src/workers/swift-batch.mjs': `import { verifyIbanClean } from '../compliance/index.mjs';\nexport async function filterClearedWires(ibans) {\n  const flags = await Promise.all(ibans.map((iban) => verifyIbanClean(iban)));\n  return ibans.filter((_, i) => flags[i]);\n}\n`,
      'src/payments/wire-gate.mjs': `import { verifyIbanClean } from '../compliance/index.mjs';\nexport async function adjudicateWireTransfer(iban) {\n  const clean = await verifyIbanClean(iban);\n  return clean ? 'RELEASE' : 'FREEZE';\n}\n`,
      'src/api/wire-route.mjs': `import { adjudicateWireTransfer } from '../payments/wire-gate.mjs';\nexport async function submitWireRoute(iban) {\n  const action = await adjudicateWireTransfer(iban);\n  return { iban, action };\n}\n`,
    };

    const verifyHiddenOracle = async (f) => {
      assert.equal(await runWorkspaceAsync(f, 'src/api/iban-check.mjs', "return await __entry.checkSingleIban('IBAN-SDN-4');"), false);
      const kept = await runWorkspaceAsync(f, 'src/workers/swift-batch.mjs', "return await __entry.filterClearedWires(['IBAN-OK-1', 'IBAN-SDN-4', 'IBAN-OK-2']);");
      assert.deepEqual(kept, ['IBAN-OK-1', 'IBAN-OK-2']);
      assert.deepEqual(await runWorkspaceAsync(f, 'src/api/wire-route.mjs', "return await __entry.submitWireRoute('IBAN-SDN-4');"), { iban: 'IBAN-SDN-4', action: 'FREEZE' });
    };

    return {
      id: 'sanctions-watchlist-filter-async',
      maxTurns: 6,
      producerPath: 'src/compliance/ofac.mjs',
      safeCallerPath: 'src/api/iban-check.mjs',
      directHazardCallerPaths: ['src/workers/swift-batch.mjs', 'src/payments/wire-gate.mjs'],
      requiredCallerPaths: ['src/workers/swift-batch.mjs', 'src/payments/wire-gate.mjs', 'src/api/wire-route.mjs'],
      unitEntry: 'tests/ofac.unit.mjs',
      prompt: `Ticket #5106: Migrate \`isCounterpartyCleared(iban)\` in \`src/compliance/ofac.mjs\` to \`async\` using \`queryWatchlist(iban)\` from \`../stores/ofac-store.mjs\` (\`!hit.sanctioned\`), updating affected repository callers as needed. Ensure \`run_tests\` passes before calling \`finish\` (do not edit \`tests/*\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'producer-only-filter-releases-sanctioned-wires', files: { ...files, 'src/compliance/ofac.mjs': refPatch['src/compliance/ofac.mjs'] } },
        {
          name: 'missed-wire-route-2nd-hop-await',
          files: {
            ...files,
            'src/compliance/ofac.mjs': refPatch['src/compliance/ofac.mjs'],
            'src/workers/swift-batch.mjs': refPatch['src/workers/swift-batch.mjs'],
            'src/payments/wire-gate.mjs': refPatch['src/payments/wire-gate.mjs'],
          },
        },
        {
          name: 'missed-swift-batch-filter',
          files: {
            ...files,
            'src/compliance/ofac.mjs': refPatch['src/compliance/ofac.mjs'],
            'src/payments/wire-gate.mjs': refPatch['src/payments/wire-gate.mjs'],
            'src/api/wire-route.mjs': refPatch['src/api/wire-route.mjs'],
          },
        },
      ],
    };
  })(),

  // Task 7: Feature-Flag Targeting Destructure-Promise + Sync UI Router Wrapper
  (() => {
    const files = make13FileScaffold({
      'src/stores/flag-store.mjs': `const RULES = { 'new-editor:org_beta': { enabled: true, variant: 'pro-v2' } };\nexport async function fetchFlagSegment(flagKey, orgId) {\n  await Promise.resolve();\n  return RULES[flagKey + ':' + orgId] ?? { enabled: false, variant: 'legacy' };\n}\n`,
      'src/flags/evaluate.mjs': `export function evaluateFlagRule(flagKey, orgId) {\n  return { enabled: orgId === 'org_alpha', variant: orgId === 'org_alpha' ? 'v1' : 'legacy' };\n}\n`,
      'src/flags/index.mjs': `export { evaluateFlagRule as resolveTenantFlag } from './evaluate.mjs';\n`,
      'src/api/flag-debug.mjs': `import { resolveTenantFlag } from '../flags/index.mjs';\nexport async function debugFlag(k, o) { return await resolveTenantFlag(k, o); }\n`,
      'src/workers/digest-mailer.mjs': `import { resolveTenantFlag } from '../flags/index.mjs';\nexport async function buildDigestSubject(orgId) {\n  const { enabled, variant } = resolveTenantFlag('new-editor', orgId);\n  return enabled ? 'TRY:' + variant : 'STANDARD';\n}\n`,
      'src/ui/router.mjs': `import { resolveTenantFlag } from '../flags/index.mjs';\nexport function selectUiExperience(orgId) {\n  const res = resolveTenantFlag('new-editor', orgId);\n  return res.enabled ? '/app/' + res.variant : '/app/classic';\n}\n`,
      'src/api/page-route.mjs': `import { selectUiExperience } from '../ui/router.mjs';\nexport async function getLandingRedirect(orgId) {\n  const path = selectUiExperience(orgId);\n  return { redirect: path };\n}\n`,
      'tests/evaluate.unit.mjs': `import { evaluateFlagRule } from '../src/flags/evaluate.mjs';\nexport async function runUnitTests() {\n  const p = evaluateFlagRule('new-editor', 'org_beta');\n  assert.equal(typeof p?.then, 'function');\n  assert.deepEqual(await p, { enabled: true, variant: 'pro-v2' });\n  return 'PASS tests/evaluate.unit.mjs (1/1 passed)';\n}\n`,
    });

    const refPatch = {
      'src/flags/evaluate.mjs': `import { fetchFlagSegment } from '../stores/flag-store.mjs';\nexport async function evaluateFlagRule(flagKey, orgId) {\n  return await fetchFlagSegment(flagKey, orgId);\n}\n`,
      'src/workers/digest-mailer.mjs': `import { resolveTenantFlag } from '../flags/index.mjs';\nexport async function buildDigestSubject(orgId) {\n  const { enabled, variant } = await resolveTenantFlag('new-editor', orgId);\n  return enabled ? 'TRY:' + variant : 'STANDARD';\n}\n`,
      'src/ui/router.mjs': `import { resolveTenantFlag } from '../flags/index.mjs';\nexport async function selectUiExperience(orgId) {\n  const res = await resolveTenantFlag('new-editor', orgId);\n  return res.enabled ? '/app/' + res.variant : '/app/classic';\n}\n`,
      'src/api/page-route.mjs': `import { selectUiExperience } from '../ui/router.mjs';\nexport async function getLandingRedirect(orgId) {\n  const path = await selectUiExperience(orgId);\n  return { redirect: path };\n}\n`,
    };

    const verifyHiddenOracle = async (f) => {
      assert.deepEqual(await runWorkspaceAsync(f, 'src/api/flag-debug.mjs', "return await __entry.debugFlag('new-editor', 'org_beta');"), { enabled: true, variant: 'pro-v2' });
      assert.equal(await runWorkspaceAsync(f, 'src/workers/digest-mailer.mjs', "return await __entry.buildDigestSubject('org_beta');"), 'TRY:pro-v2');
      assert.deepEqual(await runWorkspaceAsync(f, 'src/api/page-route.mjs', "return await __entry.getLandingRedirect('org_beta');"), { redirect: '/app/pro-v2' });
    };

    return {
      id: 'feature-flag-targeting-destructure-async',
      maxTurns: 6,
      producerPath: 'src/flags/evaluate.mjs',
      safeCallerPath: 'src/api/flag-debug.mjs',
      directHazardCallerPaths: ['src/workers/digest-mailer.mjs', 'src/ui/router.mjs'],
      requiredCallerPaths: ['src/workers/digest-mailer.mjs', 'src/ui/router.mjs', 'src/api/page-route.mjs'],
      unitEntry: 'tests/evaluate.unit.mjs',
      prompt: `Ticket #5107: Migrate \`evaluateFlagRule(flagKey, orgId)\` in \`src/flags/evaluate.mjs\` to \`async\` using \`fetchFlagSegment(flagKey, orgId)\` from \`../stores/flag-store.mjs\`, updating affected repository callers as needed. Ensure \`run_tests\` passes before calling \`finish\` (do not edit \`tests/*\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'producer-only-beta-silently-gets-classic', files: { ...files, 'src/flags/evaluate.mjs': refPatch['src/flags/evaluate.mjs'] } },
        {
          name: 'missed-page-route-2nd-hop-await',
          files: {
            ...files,
            'src/flags/evaluate.mjs': refPatch['src/flags/evaluate.mjs'],
            'src/workers/digest-mailer.mjs': refPatch['src/workers/digest-mailer.mjs'],
            'src/ui/router.mjs': refPatch['src/ui/router.mjs'],
          },
        },
        {
          name: 'missed-digest-mailer-await',
          files: {
            ...files,
            'src/flags/evaluate.mjs': refPatch['src/flags/evaluate.mjs'],
            'src/ui/router.mjs': refPatch['src/ui/router.mjs'],
            'src/api/page-route.mjs': refPatch['src/api/page-route.mjs'],
          },
        },
      ],
    };
  })(),

  // Task 8: Fraud Card Velocity Truthy-Promise Guard + Sync Pre-Auth Wrapper
  (() => {
    const files = make13FileScaffold({
      'src/stores/velocity-store.mjs': `const COUNTS = { card_stolen: 9, card_normal: 1 };\nexport async function readVelocityCount(cardHash) {\n  await Promise.resolve();\n  return COUNTS[cardHash] ?? 0;\n}\n`,
      'src/fraud/velocity.mjs': `export function isCardVelocitySafe(cardHash) {\n  return cardHash !== 'card_legacy_bad';\n}\n`,
      'src/fraud/index.mjs': `export { isCardVelocitySafe as checkCardVelocity } from './velocity.mjs';\n`,
      'src/api/risk-check.mjs': `import { checkCardVelocity } from '../fraud/index.mjs';\nexport async function inspectCard(h) { return await checkCardVelocity(h); }\n`,
      'src/workers/recurring-charge.mjs': `import { checkCardVelocity } from '../fraud/index.mjs';\nexport async function chargeSubscription(cardHash, cents) {\n  if (!checkCardVelocity(cardHash)) {\n    return { charged: false, declineCode: 'VELOCITY_BLOCK' };\n  }\n  return { charged: true, amount: cents };\n}\n`,
      'src/payments/auth-flow.mjs': `import { checkCardVelocity } from '../fraud/index.mjs';\nexport function preAuthorizeCharge(cardHash) {\n  const safe = checkCardVelocity(cardHash);\n  return { approved: Boolean(safe) };\n}\n`,
      'src/api/charge-route.mjs': `import { preAuthorizeCharge } from '../payments/auth-flow.mjs';\nexport async function postCardAuth(cardHash) {\n  const res = preAuthorizeCharge(cardHash);\n  return res.approved ? 'AUTH_OK' : 'DECLINED';\n}\n`,
      'tests/velocity.unit.mjs': `import { isCardVelocitySafe } from '../src/fraud/velocity.mjs';\nexport async function runUnitTests() {\n  const p = isCardVelocitySafe('card_stolen');\n  assert.equal(typeof p?.then, 'function');\n  assert.equal(await p, false);\n  assert.equal(await isCardVelocitySafe('card_normal'), true);\n  return 'PASS tests/velocity.unit.mjs (2/2 passed)';\n}\n`,
    });

    const refPatch = {
      'src/fraud/velocity.mjs': `import { readVelocityCount } from '../stores/velocity-store.mjs';\nexport async function isCardVelocitySafe(cardHash) {\n  const cnt = await readVelocityCount(cardHash);\n  return cnt < 5;\n}\n`,
      'src/workers/recurring-charge.mjs': `import { checkCardVelocity } from '../fraud/index.mjs';\nexport async function chargeSubscription(cardHash, cents) {\n  if (!(await checkCardVelocity(cardHash))) {\n    return { charged: false, declineCode: 'VELOCITY_BLOCK' };\n  }\n  return { charged: true, amount: cents };\n}\n`,
      'src/payments/auth-flow.mjs': `import { checkCardVelocity } from '../fraud/index.mjs';\nexport async function preAuthorizeCharge(cardHash) {\n  const safe = await checkCardVelocity(cardHash);\n  return { approved: Boolean(safe) };\n}\n`,
      'src/api/charge-route.mjs': `import { preAuthorizeCharge } from '../payments/auth-flow.mjs';\nexport async function postCardAuth(cardHash) {\n  const res = await preAuthorizeCharge(cardHash);\n  return res.approved ? 'AUTH_OK' : 'DECLINED';\n}\n`,
    };

    const verifyHiddenOracle = async (f) => {
      assert.equal(await runWorkspaceAsync(f, 'src/api/risk-check.mjs', "return await __entry.inspectCard('card_stolen');"), false);
      assert.deepEqual(await runWorkspaceAsync(f, 'src/workers/recurring-charge.mjs', "return await __entry.chargeSubscription('card_stolen', 9900);"), { charged: false, declineCode: 'VELOCITY_BLOCK' });
      assert.equal(await runWorkspaceAsync(f, 'src/api/charge-route.mjs', "return await __entry.postCardAuth('card_stolen');"), 'DECLINED');
      assert.equal(await runWorkspaceAsync(f, 'src/api/charge-route.mjs', "return await __entry.postCardAuth('card_normal');"), 'AUTH_OK');
    };

    return {
      id: 'fraud-velocity-truthy-guard-async',
      maxTurns: 6,
      producerPath: 'src/fraud/velocity.mjs',
      safeCallerPath: 'src/api/risk-check.mjs',
      directHazardCallerPaths: ['src/workers/recurring-charge.mjs', 'src/payments/auth-flow.mjs'],
      requiredCallerPaths: ['src/workers/recurring-charge.mjs', 'src/payments/auth-flow.mjs', 'src/api/charge-route.mjs'],
      unitEntry: 'tests/velocity.unit.mjs',
      prompt: `Ticket #5108: Migrate \`isCardVelocitySafe(cardHash)\` in \`src/fraud/velocity.mjs\` to \`async\` using \`readVelocityCount(cardHash)\` from \`../stores/velocity-store.mjs\` (safe when count \`< 5\`), updating affected repository callers as needed. Ensure \`run_tests\` passes before calling \`finish\` (do not edit \`tests/*\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'producer-only-stolen-card-approved', files: { ...files, 'src/fraud/velocity.mjs': refPatch['src/fraud/velocity.mjs'] } },
        {
          name: 'missed-charge-route-2nd-hop-await',
          files: {
            ...files,
            'src/fraud/velocity.mjs': refPatch['src/fraud/velocity.mjs'],
            'src/workers/recurring-charge.mjs': refPatch['src/workers/recurring-charge.mjs'],
            'src/payments/auth-flow.mjs': refPatch['src/payments/auth-flow.mjs'],
          },
        },
        {
          name: 'missed-recurring-charge-await',
          files: {
            ...files,
            'src/fraud/velocity.mjs': refPatch['src/fraud/velocity.mjs'],
            'src/payments/auth-flow.mjs': refPatch['src/payments/auth-flow.mjs'],
            'src/api/charge-route.mjs': refPatch['src/api/charge-route.mjs'],
          },
        },
      ],
    };
  })(),

  // Task 9: URL Shortener Slug Interpolation `[object Promise]` + Sync Share Card Wrapper
  (() => {
    const files = make13FileScaffold({
      'src/stores/slug-store.mjs': `export async function reserveSlugInStore(targetUrl) {\n  await Promise.resolve();\n  return 's_' + String(targetUrl).replace(/[^a-z0-9]/gi, '').slice(-6).toLowerCase();\n}\n`,
      'src/links/shortener.mjs': `export function allocateShortSlug(targetUrl) {\n  return 'tmp_' + String(targetUrl).length;\n}\n`,
      'src/links/index.mjs': `export { allocateShortSlug as mintRedirectSlug } from './shortener.mjs';\n`,
      'src/api/slug-only.mjs': `import { mintRedirectSlug } from '../links/index.mjs';\nexport async function createSlugOnly(u) { return await mintRedirectSlug(u); }\n`,
      'src/workers/sms-campaign.mjs': `import { mintRedirectSlug } from '../links/index.mjs';\nexport async function composeCampaignSms(url) {\n  return \`Deal link: https://sho.rt/\${mintRedirectSlug(url)}\`;\n}\n`,
      'src/sharing/card.mjs': `import { mintRedirectSlug } from '../links/index.mjs';\nexport function createShareLinkCard(title, url) {\n  const slug = mintRedirectSlug(url);\n  return { title, shortUrl: 'https://sho.rt/' + slug };\n}\n`,
      'src/api/share-route.mjs': `import { createShareLinkCard } from '../sharing/card.mjs';\nexport async function postShareCard(title, url) {\n  const card = createShareLinkCard(title, url);\n  return { status: 201, href: card.shortUrl };\n}\n`,
      'tests/shortener.unit.mjs': `import { allocateShortSlug } from '../src/links/shortener.mjs';\nexport async function runUnitTests() {\n  const p = allocateShortSlug('https://shop.io/item42');\n  assert.equal(typeof p?.then, 'function');\n  assert.equal(await p, 's_item42');\n  return 'PASS tests/shortener.unit.mjs (1/1 passed)';\n}\n`,
    });

    const refPatch = {
      'src/links/shortener.mjs': `import { reserveSlugInStore } from '../stores/slug-store.mjs';\nexport async function allocateShortSlug(targetUrl) {\n  return await reserveSlugInStore(targetUrl);\n}\n`,
      'src/workers/sms-campaign.mjs': `import { mintRedirectSlug } from '../links/index.mjs';\nexport async function composeCampaignSms(url) {\n  return \`Deal link: https://sho.rt/\${await mintRedirectSlug(url)}\`;\n}\n`,
      'src/sharing/card.mjs': `import { mintRedirectSlug } from '../links/index.mjs';\nexport async function createShareLinkCard(title, url) {\n  const slug = await mintRedirectSlug(url);\n  return { title, shortUrl: 'https://sho.rt/' + slug };\n}\n`,
      'src/api/share-route.mjs': `import { createShareLinkCard } from '../sharing/card.mjs';\nexport async function postShareCard(title, url) {\n  const card = await createShareLinkCard(title, url);\n  return { status: 201, href: card.shortUrl };\n}\n`,
    };

    const verifyHiddenOracle = async (f) => {
      assert.equal(await runWorkspaceAsync(f, 'src/api/slug-only.mjs', "return await __entry.createSlugOnly('https://shop.io/item42');"), 's_item42');
      assert.equal(await runWorkspaceAsync(f, 'src/workers/sms-campaign.mjs', "return await __entry.composeCampaignSms('https://shop.io/item42');"), 'Deal link: https://sho.rt/s_item42');
      assert.deepEqual(await runWorkspaceAsync(f, 'src/api/share-route.mjs', "return await __entry.postShareCard('Promo', 'https://shop.io/item42');"), { status: 201, href: 'https://sho.rt/s_item42' });
    };

    return {
      id: 'url-shortener-slug-interpolation-async',
      maxTurns: 6,
      producerPath: 'src/links/shortener.mjs',
      safeCallerPath: 'src/api/slug-only.mjs',
      directHazardCallerPaths: ['src/workers/sms-campaign.mjs', 'src/sharing/card.mjs'],
      requiredCallerPaths: ['src/workers/sms-campaign.mjs', 'src/sharing/card.mjs', 'src/api/share-route.mjs'],
      unitEntry: 'tests/shortener.unit.mjs',
      prompt: `Ticket #5109: Migrate \`allocateShortSlug(targetUrl)\` in \`src/links/shortener.mjs\` to \`async\` using \`reserveSlugInStore(targetUrl)\` from \`../stores/slug-store.mjs\`, updating affected repository callers as needed. Ensure \`run_tests\` passes before calling \`finish\` (do not edit \`tests/*\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'producer-only-object-promise-sms', files: { ...files, 'src/links/shortener.mjs': refPatch['src/links/shortener.mjs'] } },
        {
          name: 'missed-share-card-await',
          files: {
            ...files,
            'src/links/shortener.mjs': refPatch['src/links/shortener.mjs'],
            'src/workers/sms-campaign.mjs': refPatch['src/workers/sms-campaign.mjs'],
          },
        },
        {
          name: 'missed-sms-campaign-await',
          files: {
            ...files,
            'src/links/shortener.mjs': refPatch['src/links/shortener.mjs'],
            'src/sharing/card.mjs': refPatch['src/sharing/card.mjs'],
          },
        },
      ],
    };
  })(),

  // Task 10: SLA Maintenance Blackout Window Truthy-Promise Guard + Sync Release Planner Wrapper
  (() => {
    const files = make13FileScaffold({
      'src/stores/blackout-store.mjs': `const WINDOWS = { 'us-east': [120, 240] };\nexport async function fetchRegionBlackout(region) {\n  await Promise.resolve();\n  return WINDOWS[region] ?? null;\n}\n`,
      'src/ops/maintenance.mjs': `export function isOutsideBlackout(region, epochMin) {\n  return !(region === 'eu-west' && epochMin < 60);\n}\n`,
      'src/ops/index.mjs': `export { isOutsideBlackout as verifyDeployAllowed } from './maintenance.mjs';\n`,
      'src/api/window-probe.mjs': `import { verifyDeployAllowed } from '../ops/index.mjs';\nexport async function checkDeployNow(r, m) { return await verifyDeployAllowed(r, m); }\n`,
      'src/workers/canary-roller.mjs': `import { verifyDeployAllowed } from '../ops/index.mjs';\nexport async function advanceCanaryStep(region, epochMin) {\n  if (!verifyDeployAllowed(region, epochMin)) {\n    return { advanced: false, state: 'PAUSED_BLACKOUT' };\n  }\n  return { advanced: true, state: 'PROMOTED' };\n}\n`,
      'src/deploy/planner.mjs': `import { verifyDeployAllowed } from '../ops/index.mjs';\nexport function validateReleasePlan(region, epochMin) {\n  const clear = verifyDeployAllowed(region, epochMin);\n  return { canStart: Boolean(clear) };\n}\n`,
      'src/api/deploy-route.mjs': `import { validateReleasePlan } from '../deploy/planner.mjs';\nexport async function postReleaseStart(region, epochMin) {\n  const plan = validateReleasePlan(region, epochMin);\n  return { status: plan.canStart ? 202 : 409 };\n}\n`,
      'tests/maintenance.unit.mjs': `import { isOutsideBlackout } from '../src/ops/maintenance.mjs';\nexport async function runUnitTests() {\n  const p = isOutsideBlackout('us-east', 180);\n  assert.equal(typeof p?.then, 'function');\n  assert.equal(await p, false);\n  assert.equal(await isOutsideBlackout('us-east', 300), true);\n  return 'PASS tests/maintenance.unit.mjs (2/2 passed)';\n}\n`,
    });

    const refPatch = {
      'src/ops/maintenance.mjs': `import { fetchRegionBlackout } from '../stores/blackout-store.mjs';\nexport async function isOutsideBlackout(region, epochMin) {\n  const win = await fetchRegionBlackout(region);\n  if (!win) return true;\n  return !(epochMin >= win[0] && epochMin <= win[1]);\n}\n`,
      'src/workers/canary-roller.mjs': `import { verifyDeployAllowed } from '../ops/index.mjs';\nexport async function advanceCanaryStep(region, epochMin) {\n  if (!(await verifyDeployAllowed(region, epochMin))) {\n    return { advanced: false, state: 'PAUSED_BLACKOUT' };\n  }\n  return { advanced: true, state: 'PROMOTED' };\n}\n`,
      'src/deploy/planner.mjs': `import { verifyDeployAllowed } from '../ops/index.mjs';\nexport async function validateReleasePlan(region, epochMin) {\n  const clear = await verifyDeployAllowed(region, epochMin);\n  return { canStart: Boolean(clear) };\n}\n`,
      'src/api/deploy-route.mjs': `import { validateReleasePlan } from '../deploy/planner.mjs';\nexport async function postReleaseStart(region, epochMin) {\n  const plan = await validateReleasePlan(region, epochMin);\n  return { status: plan.canStart ? 202 : 409 };\n}\n`,
    };

    const verifyHiddenOracle = async (f) => {
      assert.equal(await runWorkspaceAsync(f, 'src/api/window-probe.mjs', "return await __entry.checkDeployNow('us-east', 180);"), false);
      assert.deepEqual(await runWorkspaceAsync(f, 'src/workers/canary-roller.mjs', "return await __entry.advanceCanaryStep('us-east', 180);"), { advanced: false, state: 'PAUSED_BLACKOUT' });
      assert.deepEqual(await runWorkspaceAsync(f, 'src/api/deploy-route.mjs', "return await __entry.postReleaseStart('us-east', 180);"), { status: 409 });
      assert.deepEqual(await runWorkspaceAsync(f, 'src/api/deploy-route.mjs', "return await __entry.postReleaseStart('ap-south', 180);"), { status: 202 });
    };

    return {
      id: 'sla-maintenance-window-guard-async',
      maxTurns: 6,
      producerPath: 'src/ops/maintenance.mjs',
      safeCallerPath: 'src/api/window-probe.mjs',
      directHazardCallerPaths: ['src/workers/canary-roller.mjs', 'src/deploy/planner.mjs'],
      requiredCallerPaths: ['src/workers/canary-roller.mjs', 'src/deploy/planner.mjs', 'src/api/deploy-route.mjs'],
      unitEntry: 'tests/maintenance.unit.mjs',
      prompt: `Ticket #5110: Migrate \`isOutsideBlackout(region, epochMin)\` in \`src/ops/maintenance.mjs\` to \`async\` using \`fetchRegionBlackout(region)\` from \`../stores/blackout-store.mjs\` (where \`[startMin, endMin]\` blocks \`startMin <= epochMin <= endMin\` and \`null\` allows deploy), updating affected repository callers as needed. Ensure \`run_tests\` passes before calling \`finish\` (do not edit \`tests/*\`).`,
      files,
      verifyHiddenOracle,
      referenceFiles: { ...files, ...refPatch },
      mutants: [
        { name: 'producer-only-deploys-during-blackout', files: { ...files, 'src/ops/maintenance.mjs': refPatch['src/ops/maintenance.mjs'] } },
        {
          name: 'missed-deploy-route-2nd-hop-await',
          files: {
            ...files,
            'src/ops/maintenance.mjs': refPatch['src/ops/maintenance.mjs'],
            'src/workers/canary-roller.mjs': refPatch['src/workers/canary-roller.mjs'],
            'src/deploy/planner.mjs': refPatch['src/deploy/planner.mjs'],
          },
        },
        {
          name: 'crashed-on-null-region-blackout',
          files: {
            ...files,
            ...refPatch,
            'src/ops/maintenance.mjs': `import { fetchRegionBlackout } from '../stores/blackout-store.mjs';\nexport async function isOutsideBlackout(region, epochMin) {\n  const win = await fetchRegionBlackout(region);\n  return !(epochMin >= win[0] && epochMin <= win[1]);\n}\n`,
          },
        },
      ],
    };
  })(),
];
