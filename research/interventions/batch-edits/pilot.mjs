// The predicates here describe the requested final state independently of either
// edit grammar. The stride interleaves deployments in a fixed inventory order.
const tasks = {
  'render-workers': {
    request: 'Scale the photo and video renderers to 6 replicas. Keep the preview renderers unchanged.',
    dimensions: {
      service: ['photo', 'video', 'preview'], region: ['sjc', 'lhr', 'hkg', 'fra'],
      pool: ['green', 'blue', 'amber'], zone: ['a', 'b'],
    },
    stride: 1, field: 'replicas', prior: ['2', '3', '4'], value: '6',
    target: row => row.service !== 'preview',
  },
  'feed-refresh': {
    request: 'Set interval to 15m for the news, events and weather feeds across both sites, except for the shadow ring. Leave the newswire feed alone.',
    dimensions: {
      feed: ['news', 'newswire', 'events', 'weather'], site: ['mobile', 'web'],
      ring: ['live', 'warm', 'shadow'], language: ['en', 'es', 'de', 'fr'],
    },
    stride: 31, field: 'interval', prior: ['30m', '45m', '60m'], value: '15m',
    target: row => row.feed !== 'newswire' && row.ring !== 'shadow',
  },
  'catalog-cache': {
    request: 'Increase ttl to 8h for all eu and apac catalogs, plus every public catalog in any region. Exclude public catalogs in the edge zone from both groups. Keep private catalogs in edge eligible under the regional rule.',
    dimensions: {
      region: ['eu', 'apac', 'us'], visibility: ['public', 'private'],
      zone: ['core', 'edge', 'backup'], store: ['gear', 'food', 'home', 'games', 'travel'],
    },
    stride: 29, field: 'ttl', prior: ['1h', '2h', '4h'], value: '8h',
    target: row => row.visibility === 'public' ? row.zone !== 'edge' : row.region !== 'us',
  },
  'runner-images': {
    request: 'Set image to build-v7 on linux runners with arm architecture and on windows runners with x64 architecture. Leave the other OS and architecture combinations as they are.',
    dimensions: {
      os: ['windows', 'linux'], arch: ['arm', 'x64'],
      team: ['ads', 'shop', 'docs', 'media', 'metrics'], pool: ['east', 'west', 'north', 'south'],
    },
    stride: 43, field: 'image', prior: ['build-v5', 'build-v6'], value: 'build-v7',
    target: row => (row.os === 'linux') === (row.arch === 'arm'),
  },
  'index-rebuild': {
    request: 'For prod and staging indexes still using codec v1 or v2, change codec to v4. Preserve all v3 and custom codecs and leave dev alone.',
    dimensions: {
      env: ['prod', 'staging', 'dev'], index: ['docs', 'images', 'jobs', 'products'],
      shard: ['aa', 'ab', 'ba', 'bb'], replica: ['main', 'mirror'],
    },
    stride: 53, field: 'codec', prior: ['v2', 'custom', 'v1', 'v3', 'v1'], value: 'v4',
    target: row => row.env !== 'dev' && (row.codec === 'v1' || row.codec === 'v2'),
  },
  'export-retention': {
    request: 'Set retention to 28d for csv exports in any region, except those on the starter plan. Also include every export in the central region regardless of format or plan, even starter csv exports.',
    dimensions: {
      format: ['csv', 'xlsx', 'json'], region: ['north', 'central', 'south'],
      plan: ['starter', 'team', 'business'], cadence: ['daily', 'weekly', 'monthly', 'hourly'],
    },
    stride: 47, field: 'retention', prior: ['3d', '7d', '14d'], value: '28d',
    target: row => row.region === 'central' || (row.format === 'csv' && row.plan !== 'starter'),
  },
  'queue-timeout': {
    request: 'Set timeout to 180s for all queues except the urgent lane and the billing service. Also exclude the specific combination of region west and mode replay, including every lane and service there.',
    dimensions: {
      lane: ['urgent', 'bulk', 'normal'], service: ['billing', 'profiles', 'uploads', 'returns'],
      region: ['west', 'east', 'central'], mode: ['replay', 'live'],
    },
    stride: 17, field: 'timeout', prior: ['60s', '90s', '120s'], value: '180s',
    target: row => row.lane !== 'urgent' && row.service !== 'billing' && (row.region !== 'west' || row.mode !== 'replay'),
  },
  'tracing-rollout': {
    request: 'Change sampling to full on every pilot instance, every instance of the search service, and all web instances in the eu region. For all three groups preserve the existing setting on instances that are both pilot and eu. Some rows are already at full.',
    dimensions: {
      ring: ['pilot', 'stable'], service: ['search', 'search-api', 'checkout', 'auth'],
      client: ['web', 'native'], region: ['eu', 'us', 'ca'], zone: ['a', 'b'],
    },
    stride: 59, field: 'sampling', prior: ['low', 'medium', 'full', 'off', 'low'], value: 'full',
    target: row => row.ring === 'pilot' ? row.region !== 'eu'
      : row.service === 'search' || (row.client === 'web' && row.region === 'eu'),
  },
};

export const taskIds = Object.freeze(Object.keys(tasks));

export function fixture(id) {
  if (!Object.hasOwn(tasks, id)) throw new Error('Unknown pilot task');
  const { request, dimensions, stride, field, prior, value, target } = tasks[id];
  let inventory = [{}];
  for (const [key, choices] of Object.entries(dimensions)) {
    inventory = inventory.flatMap(row => choices.map(choice => ({ ...row, [key]: choice })));
  }
  const rows = inventory.map((_, i) => ({
    ...inventory[(i * stride) % inventory.length],
    [field]: prior[i % prior.length],
  }));
  const targets = rows.flatMap((row, i) => target(row) ? [i + 1] : []);
  return { request, rows, field, value, targets };
}
