// These development tickets specify complete final inventories. Their predicates
// use only the original records and do not call an editor or parse its selectors.
const tickets = {
  'label-printers': {
    request: 'Set density to "14" only on printers with id lp-018 or lp-041.',
    prefix: 'lp',
    axes: { depot: 'north south west east', station: 'intake returns dispatch', lane: 'a b c d' },
    field: 'density', prior: ['10', '11', '12'], value: '14',
    target: r => r.id === 'lp-018' || r.id === 'lp-041',
  },
  'voice-packs': {
    request: 'Set voice to "hana" on existing packs with platform tv and locale ja. If none qualify, leave the inventory unchanged.',
    prefix: 'vp',
    axes: { platform: 'phone tv tablet', locale: 'ja en fr ko', tier: 'basic plus', track: 'beta stable' },
    exists: r => r.platform !== 'tv' || r.locale !== 'ja',
    field: 'voice', prior: ['standard', 'classic'], value: 'hana',
    target: r => r.platform === 'tv' && r.locale === 'ja',
  },
  'webhook-backoff': {
    request: 'Set backoff to "45s" on all webhook endpoints with channel orders, shipping or refunds.',
    prefix: 'wh',
    axes: { channel: 'orders shipping refunds invoices', region: 'uk ca au us', tenant: 'a b c d' },
    field: 'backoff', prior: ['5s', '10s', '20s'], value: '45s',
    target: r => r.channel !== 'invoices',
  },
  'tile-prefetch': {
    request: 'Set prefetch to "on" for every map tile using network wifi or ethernet. Some qualifying tiles already have this setting.',
    prefix: 'mt',
    axes: { network: 'cellular wifi ethernet', style: 'road aerial relief night', zoom: '8 10 12 14 16' },
    field: 'prefetch', prior: ['off', 'auto', 'on', 'off'], value: 'on',
    target: r => r.network !== 'cellular',
  },
  'connection-pools': {
    request: 'Set poolSize to "32" on database clients where cluster is primary or replica and workload is api, ingest or reports.',
    prefix: 'db',
    axes: { cluster: 'primary replica test', workload: 'api ingest reports admin', shard: 'a b c d e f' },
    field: 'poolSize', prior: ['8', '12', '16', '20', '24'], value: '32',
    target: r => r.cluster !== 'test' && r.workload !== 'admin',
  },
  'package-mirrors': {
    request: 'Set mirror to "fast" for clients with network internal except those with os windows. Also set mirror to "fast" for every client with ring pilot, including internal Windows clients.',
    prefix: 'pkg',
    axes: { network: 'internal public', os: 'linux mac windows', ring: 'pilot stable', office: 'nyc bos sea la' },
    field: 'mirror', prior: ['main', 'local', 'backup'], value: 'fast',
    target: r => r.ring === 'pilot' || (r.network === 'internal' && r.os !== 'windows'),
  },
  'event-redaction': {
    request: 'Set redaction to "strict" on all events with source web or mobile and also on all events with risk high. Across both groups, preserve events where schema is legacy and stream is bulk.',
    prefix: 'ev',
    axes: { source: 'web mobile kiosk server', risk: 'low medium high', schema: 'legacy current', stream: 'bulk live' },
    field: 'redaction', prior: ['basic', 'standard'], value: 'strict',
    target: r => {
      if (r.schema === 'legacy' && r.stream === 'bulk') return false;
      return r.risk === 'high' || r.source === 'web' || r.source === 'mobile';
    },
  },
  'archive-storage': {
    request: 'Set storage to "cold" for daily archives currently on "hot" storage and for weekly archives currently on "warm" storage. Keep all archives with hold "yes" unchanged.',
    prefix: 'arc',
    axes: { cadence: 'daily weekly monthly', storage: 'hot warm local', hold: 'yes no', site: 'nyc lon tok syd' },
    field: 'storage', value: 'cold',
    target: r => r.hold === 'no' && ({ daily: 'hot', weekly: 'warm' })[r.cadence] === r.storage,
  },
};

export const taskIds = Object.freeze(Object.keys(tickets));

export function fixture(id) {
  if (!Object.hasOwn(tickets, id)) throw new Error('Unknown batch build task');
  const { request, prefix, axes, exists, field, prior, value, target } = tickets[id];
  let records = [{}];
  for (const [key, choices] of Object.entries(axes)) {
    records = records.flatMap(row => choices.split(' ').map(choice => ({ ...row, [key]: choice })));
  }
  if (exists) records = records.filter(exists);
  const inventory = records.map((record, i) => {
    const row = { id: prefix + '-' + String(i + 1).padStart(3, '0'), ...record };
    if (prior) row[field] = prior[i % prior.length];
    return row;
  });
  // Interleave the records so consecutive IDs need not be adjacent in the file.
  const rows = inventory.map((_, i) => inventory[(17 * i) % inventory.length]);
  const expected = rows.map(row => target(row) ? { ...row, [field]: value } : { ...row });
  return { request, rows, expected };
}
