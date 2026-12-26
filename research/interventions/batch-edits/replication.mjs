// Independent customer inventories. The answer key comes from the request
// predicate, before the rows are shuffled. Fields never encode the target set.
const cases = {
  'replica-retention': ['For paid EU and US workspaces, set retention to 90 except trial subscriptions. Keep other settings.',
    { plan: 'paid free', region: 'eu us jp', term: 'year month trial', app: 'docs chat', shard: 'a b c' },
    'retention', '30', '90', r => r.plan === 'paid' && r.region !== 'jp' && r.term !== 'trial'],
  'replica-release': ['Switch the image to r14 for every preview and staging node outside zone c. Also switch all production nodes in pool pilot.',
    { stage: 'prod stage preview', pool: 'main pilot', zone: 'a b c', role: 'web api job search' },
    'image', 'r12', 'r14', r => r.stage === 'prod' ? r.pool === 'pilot' : r.zone !== 'c'],
  'replica-delivery': ['Set the delivery mode to daily for inactive accounts and for individual active accounts. Exclude the sms channel throughout.',
    { channel: 'sms mail push', status: 'active inactive', account: 'team individual', lang: 'fr de en it', product: 'qa live' },
    'mode', 'live', 'daily', r => r.channel !== 'sms' && (r.status === 'inactive' || r.account === 'individual')],
  'replica-replicas': ['Raise replicas to 5 for all write nodes and also for read nodes in primary clusters. Exclude sandbox projects.',
    { io: 'read write', cluster: 'primary backup mirror', project: 'core staff sandbox', platform: 'x86 arm', cloud: 'east west' },
    'replicas', '3', '5', r => r.project !== 'sandbox' && (r.io === 'write' || r.cluster === 'primary')],
  'replica-search': ['Change index to catalog2 for all English or French tenants, excluding only those that are both legacy and in region west.',
    { language: 'en fr es', region: 'east west', schema: 'modern legacy', plan: 'free paid', slot: 'one two three' },
    'index', 'catalog1', 'catalog2', r => r.language !== 'es' && !(r.schema === 'legacy' && r.region === 'west')],
  'replica-reports': ['Set format to parquet for all weekly jobs, plus monthly jobs owned by finance. Leave the external source alone.',
    { cycle: 'daily weekly monthly', owner: 'finance sales audit', source: 'external app ledger', currency: 'eur usd cad' },
    'format', 'csv', 'parquet', r => r.source !== 'external' && (r.cycle === 'weekly' || (r.cycle === 'monthly' && r.owner === 'finance'))],
  'replica-fallback': ['Configure fallback as local for mobile sessions on wifi or lte and desktop sessions on wifi. Preserve guest sessions.',
    { device: 'mobile desktop', tier: 'staff guest member', network: 'wifi lte wired', zone: 'east west north south' },
    'fallback', 'cloud', 'local', r => r.tier !== 'guest' && (r.network === 'wifi' || (r.device === 'mobile' && r.network === 'lte'))],
  'replica-tasks': ['Set timeout to 180 for high and medium priority jobs on shared runners, plus all jobs on private runners in the build queue.',
    { priority: 'high medium low', runner: 'shared private', queue: 'build test lint', system: 'linux mac', size: 'm l' },
    'timeout', '120', '180', r => r.runner === 'private' ? r.queue === 'build' : r.priority !== 'low'],
  'replica-logging': ['Set level to debug for workers outside prod and all canary gateways. Skip every archived tenant.',
    { tenant: 'new old archived', kind: 'worker gateway', stage: 'prod test qa', rollout: 'canary main', platform: 'alpha beta' },
    'level', 'info', 'debug', r => r.tenant !== 'archived' && (r.kind === 'worker' ? r.stage !== 'prod' : r.rollout === 'canary')],
  'replica-routing': ['Use route fast for all express shipments except international returns. Also use fast for domestic standard shipments.',
    { speed: 'standard express', type: 'sale return', range: 'domestic international', store: 'a b c', vendor: 'north west east' },
    'route', 'old', 'fast', r => r.range === 'domestic' || (r.speed === 'express' && r.type === 'sale')],
  'replica-assets': ['Change codec to avif for every thumbnail and also every wide banner. Do not change any email assets.',
    { type: 'thumbnail banner card', shape: 'wide square tall', surface: 'web app email', density: 'one two three' },
    'codec', 'png', 'avif', r => r.surface !== 'email' && (r.type === 'thumbnail' || (r.type === 'banner' && r.shape === 'wide'))],
  'replica-cache': ['Use ttl 600 for edge and local caches in the hot tier, except the pair of scope public and region south. Keep every cold cache unchanged.',
    { placement: 'edge local hub', tier: 'hot cold', scope: 'public private', region: 'south north west', store: 'blue red green' },
    'ttl', '300', '600', r => r.tier === 'hot' && r.placement !== 'hub' && !(r.scope === 'public' && r.region === 'south')],
};
export const taskIds = Object.keys(cases);
export function fixture(id) {
  const [request, axes, field, old, value, matches] = cases[id];
  const inventory = Object.entries(axes).reduce((rows, [key, values]) =>
    rows.flatMap(r => values.split(' ').map(v => ({ ...r, [key]: v }))), [{}]);
  const keyed = inventory.map(row => ({ row: { ...row, [field]: old }, selected: matches(row) }));
  let state = 513 + 79 * taskIds.indexOf(id);
  for (let i = keyed.length - 1; i > 0; i--) {
    state = state * 16807 % 2147483647;
    const j = state % (i + 1);
    [keyed[i], keyed[j]] = [keyed[j], keyed[i]];
  }
  const targets = keyed.flatMap(({ selected }, i) => selected ? [i + 1] : []);
  return { request, field, value, rows: keyed.map(({ row }) => row), targets };
}
