// Fresh synthetic inventories for the catalog trial. Build each expected file
// from the ticket predicates on the original snapshot, independent of tool use.
const tickets = {
  'router-peers': {
    request: 'Find router rt-037. Set mtu to "9000" on every other router with the same site and rack as rt-037. Leave rt-037 unchanged.',
    prefix: 'rt',
    axes: { site: 'dal ord dub syd hkg', rack: 'a b c d', role: 'edge core spare' },
    field: 'mtu', prior: ['1500', '2000'], value: '9000',
    target: (row, rows) => {
      const source = rows.find(r => r.id === 'rt-037');
      return row !== source && row.site === source.site && row.rack === source.rack;
    },
  },
  'banner-theme': {
    request: 'Set theme to "cobalt" only on the banner with market ca, language fr and product trail.',
    prefix: 'bn',
    axes: { market: 'ca us mx uk ie', language: 'fr en es', product: 'trail trails city' },
    field: 'theme', prior: ['mint', 'clay'], value: 'cobalt',
    target: r => r.product === 'trail' && r.market === 'ca' && r.language === 'fr',
  },
  'session-policy': {
    request: 'Ensure that idleLimit is "15m" for every session with role editor and access remote. If the setting is already correct, leave it alone.',
    prefix: 'ss',
    axes: { role: 'editor viewer owner', access: 'remote local', team: 'ops sales media legal', device: 'phone laptop' },
    field: 'idleLimit', prior: r => r.role === 'editor' && r.access === 'remote' ? '15m' : '30m', value: '15m',
    target: r => r.role === 'editor' && r.access === 'remote',
  },
  'metrics-sink': {
    request: 'Set sink to "lake" for metrics with family cpu, disk, net or mem.',
    prefix: 'mt',
    axes: { family: 'cpu disk net mem gpu', zone: 'a b c d e', host: 'a1 a2 b1 b2' },
    field: 'sink', prior: ['v1', 'v2'], value: 'lake',
    target: r => r.family !== 'gpu',
  },
  'reader-buffer': {
    request: 'Set buffer to "64KiB" for all readers with input file or pipe on every platform.',
    prefix: 'rd',
    axes: { input: 'file pipe socket', platform: 'win mac linux', mode: 'text bytes auto', pool: 'x y z' },
    field: 'buffer', prior: ['4KiB', '8KiB', '16KiB', '32KiB'], value: '64KiB',
    target: r => r.input !== 'socket',
  },
  'vendor-sync': {
    request: 'Switch cadence to "hourly" on all feeds where vendor is maple, pine or oak and status is active or testing.',
    prefix: 'vs',
    axes: { vendor: 'maple pine oak elm', status: 'active testing paused', zone: 'uk jp ca us mx de' },
    field: 'cadence', prior: ['daily', 'weekly'], value: 'hourly',
    target: r => r.vendor !== 'elm' && r.status !== 'paused',
  },
  'calendar-format': {
    request: 'Set format to "iso" on every calendar with format "short" or "long".',
    prefix: 'ca',
    axes: { owner: 'team dept staff', region: 'uk in ca us de', view: 'day week month year' },
    field: 'format', prior: ['short', 'long', 'short', 'custom', 'long'], value: 'iso',
    target: r => r.format !== 'custom',
  },
  'image-resize': {
    request: 'Set width to "640" for all shop images except icons. Also set width to "640" for every image in the featured collection, including shop icons.',
    prefix: 'im',
    axes: { app: 'shop desk mail', kind: 'icon cover hero', collection: 'regular featured', scale: '1x 2x 3x' },
    field: 'width', prior: ['320', '480'], value: '640',
    target: r => r.collection === 'featured' || (r.kind !== 'icon' && r.app === 'shop'),
  },
  'bundle-source': {
    request: 'Set source to "cdn" for all bundles in regions east or west plus every bundle with audience public. Keep the existing source across both groups when channel is beta and target is watch.',
    prefix: 'bu',
    axes: { region: 'east west north south', audience: 'public staff', channel: 'beta stable', target: 'watch phone tv tablet' },
    field: 'source', prior: ['origin', 'mirror', 'cdn'], value: 'cdn',
    target: r => {
      if (r.channel === 'beta' && r.target === 'watch') return false;
      return r.audience === 'public' || r.region === 'east' || r.region === 'west';
    },
  },
  'notify-window': {
    request: 'Set window to "5m" for push notifications with priority high or urgent and for all notifications with topic alerts. Exclude account guest from both groups. For alerts only, also exclude channel sms.',
    prefix: 'nt',
    axes: { channel: 'push sms email', priority: 'normal high urgent', topic: 'alerts chat news', account: 'guest team staff' },
    field: 'window', prior: ['10m', '15m', '30m', '1h'], value: '5m',
    target: r => r.account !== 'guest' && (r.topic === 'alerts'
      ? r.channel !== 'sms' : r.channel === 'push' && r.priority !== 'normal'),
  },
};

export const taskIds = Object.freeze(Object.keys(tickets));

export function fixture(id) {
  if (!Object.hasOwn(tickets, id)) throw new Error('Unknown batch catalog task');
  const { request, prefix, axes, field, prior, value, target } = tickets[id];
  let records = [{}];
  for (const [name, choices] of Object.entries(axes)) {
    records = records.flatMap(row => choices.split(' ').map(v => ({ ...row, [name]: v })));
  }
  // Interleave IDs and records with different strides. Both are coprime to all
  // ten inventory sizes, so each ID and each combination appears exactly once.
  const rows = records.map((_, i) => {
    const record = records[(i * 23) % records.length];
    const suffix = 1 + (i * 31) % records.length;
    const old = typeof prior === 'function' ? prior(record) : prior[i % prior.length];
    return { id: prefix + '-' + String(suffix).padStart(3, '0'), ...record, [field]: old };
  });
  const expected = rows.map(row => target(row, rows) ? { ...row, [field]: value } : { ...row });
  return { request, rows, expected };
}
