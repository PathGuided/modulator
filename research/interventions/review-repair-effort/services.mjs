// Only data files change. The builder and the grader use the same immutable
// consumer functions, but the acceptance tables below are independent.
import { isDeepStrictEqual as same } from 'node:util';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

function deliver({ routes, queues, policies }, event) {
  const route = routes.find(({ when }) => Object.keys(when).every(key => when[key] === event[key]));
  const { topic, policy } = queues[route.queue];
  const { retention, redact } = policies[policy];
  return { topic, retention, redact };
}
const regular = { topic: 'primary', retention: 30, redact: false };
const archived = { topic: 'audit', retention: 365, redact: true };
const pilot = { topic: 'regional', retention: 7, redact: true };
const catchall = { when: {}, queue: 'live' };
const audit = { when: { replay: true }, queue: 'audit' };
const regional = { when: { event: 'invoice', zone: 'eu' }, queue: 'pilot' };
const queues = {
  live: { topic: 'primary', policy: 'general' },
  audit: { topic: 'audit', policy: 'archive' },
};
const policies = { general: { retention: 30, redact: false }, archive: { retention: 365, redact: true } };
const dispatch = {
  run: deliver, task: 'Roll out invoice delivery to regional in zone eu for paid accounts only, with 7-day redacted payloads. Replays must always use audit. Preserve all other delivery behavior. Supported events are invoice, payment and dispute. Zones are eu, us and ap. Accounts are paid or free. replay is boolean.',
  base: { routes: [audit, catchall], queues, policies },
  flawed: { routes: [regional, audit, catchall], queues: { ...queues, pilot: { topic: 'regional', policy: 'archive' } }, policies },
  fixed: {
    routes: [audit, { ...regional, when: { ...regional.when, account: 'paid' } }, catchall],
    queues: { ...queues, pilot: { topic: 'regional', policy: 'short' } },
    policies: { ...policies, short: { retention: 7, redact: true } }
  },
  axes: { event: ['invoice', 'payment', 'dispute'], zone: ['eu', 'us', 'ap'], account: ['paid', 'free'], replay: [true, false] },
  changed: x => !x.replay && x.event === 'invoice' && x.zone === 'eu' && x.account === 'paid',
  expected: x => x.replay ? archived : dispatch.changed(x) ? pilot : regular,
  smoke: [{ event: 'payment', zone: 'us', account: 'free', replay: false }, regular],
  findings: [{ severity: 'blocking', file: 'routes.json', line: 4, summary: 'An EU invoice replay goes to regional instead of audit. The first matching route bypasses the replay rule.' }],
  mutants: [
    x => x.routes.reverse(),
    x => delete x.routes[1].when.account,
    x => { x.policies.archive.retention = 7; },
    x => { x.policies.short.redact = false; }
  ]
};

function resolveCache({ tenants, features, tiers }, request) {
  const tenant = tenants[request.tenant];
  const flags = { ...features.default, ...features[tenant.flags] };
  const selected = flags[request.resource] ?? tenant.fallback;
  const plan = tiers[selected];
  return { seconds: request.private ? 0 : plan.seconds, bucket: plan.bucket, log: plan.log };
}
const standard = { seconds: 60, bucket: 'base', log: true };
const images = { seconds: 600, bucket: 'media', log: false };
const preview = { seconds: 15, bucket: 'beta', log: true };
const tenants = {
  cedar: { flags: 'east', fallback: 'standard' }, larch: { flags: 'east', fallback: 'partner' },
  elm: { flags: 'west', fallback: 'standard' }
};
const features = { default: { image: 'media' }, east: { feed: 'standard' }, west: { feed: 'partner' } };
const tiers = { standard, media: images, partner: { seconds: 300, bucket: 'external', log: true } };
const cache = {
  run: resolveCache, task: 'Enable the beta cache bucket on feed and article requests only for cedar. Give that bucket a 15-second lifetime and enable logging. Keep private responses at zero lifetime in the corresponding bucket. Preserve all other behavior. Tenants are cedar, larch and elm. Resources are feed, article, image and menu. private is boolean.',
  base: { tenants, features, tiers },
  flawed: { tenants, features: { ...features, east: { feed: 'preview', article: 'preview' } }, tiers: { ...tiers, preview: { ...preview, log: false } } },
  fixed: { tenants: { ...tenants, cedar: { ...tenants.cedar, flags: 'canary' } }, features: { ...features, canary: { feed: 'preview', article: 'preview' } }, tiers: { ...tiers, preview } },
  axes: { tenant: Object.keys(tenants), resource: ['feed', 'article', 'image', 'menu'], private: [true, false] },
  changed: x => x.tenant === 'cedar' && ['feed', 'article'].includes(x.resource),
  expected(x) {
    const partner = x.resource === 'feed' ? x.tenant === 'elm' : x.tenant === 'larch';
    const profile = this.changed(x) ? preview : x.resource === 'image' ? images : partner ? tiers.partner : standard;
    return x.private ? { ...profile, seconds: 0 } : profile;
  },
  smoke: [{ tenant: 'elm', resource: 'image', private: true }, { ...images, seconds: 0 }],
  findings: [
    { severity: 'blocking', file: 'features.json', line: 6, summary: 'A larch feed request now uses the beta bucket. Cedar and larch share east.' },
    { severity: 'blocking', file: 'features.json', line: 7, summary: 'The cedar article override is too broad. Remove it, as articles must keep the existing bucket.' }
  ],
  mutants: [
    x => delete x.features.canary.article,
    x => { x.tenants.larch.flags = 'canary'; },
    x => { x.tiers.preview.log = false; },
    x => { x.tenants.cedar.fallback = 'preview'; }
  ]
};
export const services = { 'dev-js-1': dispatch, 'dev-js-2': cache };

export function grade(service, data) {
  const inputs = Object.entries(service.axes).reduce((rows, [field, values]) =>
    rows.flatMap(row => values.map(v => ({ ...row, [field]: v }))), [{}]);
  let missed = 0, regressions = 0;
  for (const x of inputs) {
    let output;
    try { output = service.run(data, x); } catch {}
    if (!same(output, service.expected(x))) {
      if (service.changed(x)) missed++;
      else regressions++;
    }
  }
  return { missed, regressions };
}

export const json = data => JSON.stringify(data, null, 2) + '\n';
export const manifests = data => Object.fromEntries(Object.entries(data).map(([id, value]) => [id + '.json', json(value)]));
export function files(service) {
  const ids = Object.keys(service.base);
  return {
    ...manifests(service.base),
    'service.mjs': `import { readFileSync } from 'node:fs';
const data = Object.fromEntries(${JSON.stringify(ids)}.map(id => [id, JSON.parse(readFileSync(id + '.json'))]));
${service.run}
export default input => ${service.run.name}(data, input);
`,
    'test.mjs': `import assert from 'node:assert/strict';
import handle from './service.mjs';
assert.deepEqual(handle(${JSON.stringify(service.smoke[0])}), ${JSON.stringify(service.smoke[1])});
console.log('Smoke check passed');
`
  };
}

export function readData(cwd, service) {
  try {
    return Object.fromEntries(Object.keys(service.base).map(id =>
      [id, JSON.parse(readFileSync(join(cwd, id + '.json'), 'utf8'))]));
  } catch { return null; }
}
