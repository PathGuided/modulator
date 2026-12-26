import { createSeededRng } from '../../../src/eval/stats.mjs';

// Each pair specifies a latency pattern and a memory pattern in service order.
// T meets both limits exactly. A misses the absolute limit. P misses the
// percentage. U rises above both limits. D drops. F barely changes.
const cases = {
  ingest: {
    policy: [10, 5, 20, 4096],
    services: 'batch:PA queue:FF decode:TD headers:AD json:AP scrub:PD lookup:FA join:FP ' +
      'persist:AU sample:PP enrich:UF dedup:DP replay:PT archive:DA drain:FD flush:AP',
  },
  compiler: {
    policy: [20, 40, 25, 32768],
    services: 'parse:DF typecheck:UP imports:PA bundle:TP emit-css:FA emit-js:FD source-map:PA wasm:AP ' +
      'native:DA minify:FP lint:AU fixtures:TF link:AF symbols:PD manifest:PF cache:DU',
  },
  search: {
    policy: [25, 10, 10, 8192],
    services: 'aliases:FP fuzzy:PA rank:DP tokenize:AF suggest:AA cluster:DP locale:AP highlight:PF ' +
      'facets:DA browse:PF explain:FA filter:PD rerank:FF shard:AD ttl:PP merge:AP',
  },
  editor: {
    policy: [15, 6, 20, 10240],
    services: 'complete:DD hover:PT definition:UA rename:PA resolve:AP format:PF outline:AD diagnostics:DT ' +
      'preview:FP organize:TF symbols:PP references:AU snippets:DA actions:AA fixes:PD validate:FU',
  },
  media: {
    policy: [10, 125, 25, 65536],
    services: 'thumbnail:AP poster:DA ingest:PT clip:DP extract:FF transcode:DF trim:PA scale:FF ' +
      'colorspace:PF layers:FA metadata:UU subtitle:DF mux:AD watermark:PA overlay:TA resize:AP',
  },
  network: {
    policy: [12, 12, 16, 8192],
    services: 'gateway:FP origin:AP edge:AF route:PF stream:DF poll:AD worker:PF push:DU ' +
      'ack:PA sync:AP connect:DF discovery:PA fanout:FP notify:DF inbox:AP export:AF',
  },
  pipeline: {
    policy: [8, 20, 10, 16384],
    services: 'checkout:UT restore:FA preflight:AP configure:DU compile:PF assemble:DP test-unit:TP test-api:PA ' +
      'smoke:AP upload:FA sign:TT refresh:AF publish:DP deploy:PU canary:FD rollback:TA',
  },
  storage: {
    policy: [20, 4, 8, 2048],
    services: 'read:AP write:PD list:DT compact:AA checkpoint:DP prefetch:FP delete:PD purge:DA ' +
      'recover:DF gc:FP snapshot:PA clone:TP truncate:UU tier:AD copy:DP verify:FP',
  },
};

export const taskIds = Object.keys(cases);

// Construct whole microseconds or KiB. Budgets are chosen to admit exact ties.
function pair(pattern, pct, delta, random) {
  const pivot = delta * 100 / pct;
  const extra = 1 + Math.floor(random() * (pivot / 2));
  const high = pivot + extra;
  const low = pivot - extra;
  switch (pattern) {
    case 'T': return [pivot, pivot + delta];
    case 'A': return [low, low + delta - 1];
    case 'P': return [high, high + Math.ceil(high * pct / 100) - 1];
    case 'U': return [high, high + Math.ceil(high * pct / 100) + extra];
    case 'D': return [high, high - Math.ceil(extra / 2)];
    case 'F': return [low, low + 1];
    default: throw new Error('Unknown measurement pattern');
  }
}

function render(value, units, random) {
  // Only display units for which at most three decimal places are needed.
  const options = units.filter(([, scale]) => (value * 1000) % scale === 0);
  const [unit, scale] = options[Math.floor(random() * options.length)];
  return String(value / scale) + unit;
}

export function fixture(id) {
  if (!taskIds.includes(id)) throw new Error('Unknown pilot task ' + id);
  const { policy, services } = cases[id];
  const [latencyPct, latencyDeltaMs, memoryPct, memoryDeltaKiB] = policy;
  const random = createSeededRng(7021 + taskIds.indexOf(id));
  const time = [['ns', 1], ['us', 1000], ['ms', 1000000], ['s', 1000000000]];
  const memory = [['B', 1], ['KiB', 1024], ['MiB', 1048576], ['GiB', 1073741824]];
  const records = services.split(' ').map(entry => {
    const [name, [latencyPattern, memoryPattern]] = entry.split(':');
    const elapsed = pair(latencyPattern, latencyPct, latencyDeltaMs * 1000, random);
    const rss = pair(memoryPattern, memoryPct, memoryDeltaKiB, random);
    return [name, ...elapsed.map(v => render(v * 1000, time, random)),
      ...rss.map(v => render(v * 1024, memory, random))];
  });
  return { latencyPct, latencyDeltaMs, memoryPct, memoryDeltaKiB, records };
}
