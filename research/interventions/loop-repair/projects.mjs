import { isDeepStrictEqual } from 'node:util';

const json = obj => JSON.stringify(obj, null, 2) + '\n';
const load = "import { readFileSync } from 'node:fs';\n" +
  "const data = path => JSON.parse(readFileSync('config/' + path + '.json', 'utf8'));\n";
const start = `import assert from 'node:assert/strict';
await new Promise(done => setTimeout(done, 150));
`;

function routing() {
  const services = ['ledger', 'search', 'refunds', 'courier', 'orders', 'audit', 'archive'];
  const files = {
    'test/run.mjs': start + `for (const name of ${json(services).trim()}) {
  const module = await import('../src/' + name + '.mjs');
  assert.ok(['east', 'west'].includes(module.route('blue')));
}
console.log('routing passed');
`,
    'contracts.md': 'Resolve public tiers in sequence. Blue delegates to stable everywhere. Stable delegates to primary everywhere except the archive. Archive stable delegates to cold. Cold delegates to primary. Primary is pinned by region. Shadow is independent and must stay unchanged.',
    'src/resolve.mjs': `export function resolve(edges, start) {
  const names = [...Object.keys(edges), 'east', 'west'];
  const next = Object.values(edges).map(to => names.indexOf(to));
  let at = names.indexOf(start);
  while (at >= 0 && at < next.length) at = next[at];
  return names[at];
}`,
  };
  for (const [i, name] of services.entries()) {
    files['src/' + name + '.mjs'] = load + `import { resolve } from './resolve.mjs';
export function route(tier) {
  return resolve(data('${name}'), tier);
}`;
    files['config/' + name + '.json'] = json({
      blue: 'stable', stable: name === 'archive' ? 'cold' : 'primary', cold: 'primary',
      primary: i % 3 ? 'east' : 'west', shadow: i % 2 ? 'blue' : 'cold',
    });
  }
  const key = 'config/courier.json';
  const expected = { ...files };
  files[key] = json({ ...JSON.parse(files[key]), stable: 'shadow' });
  return { files, expected, key, task: 'The routing integration check now hangs. Restore the misconfigured delegation using contracts.md. Keep every other edge intact. Verify the result.' };
}

function paging() {
  const names = ['billing', 'events', 'users', 'media', 'alerts', 'analytics'];
  const files = {
    'test/run.mjs': start + `for (const name of ${json(names).trim()}) {
  const handler = await import('../src/' + name + '.mjs');
  assert.ok(handler.count('live', 11) > 0);
}
console.log('exports passed');
`,
    'ops.md': 'Each live and failover consumer gets the page size in its own release manifest. Preview is managed separately. A zero may mean unlimited in preview. A release had the old downloader disabled and its two production overrides were accidentally cleared to zero. Keep the override entries and all other settings unchanged.',
  };
  for (const [i, name] of names.entries()) {
    files['src/' + name + '.mjs'] = load + `export function count(queue, size) {
  const pages = data('${name}');
  const page = pages[queue] ?? pages.default;
  let emitted = 0;
  for (let start = 0; start < size; start += page) emitted++;
  return emitted;
}`;
    files['config/' + name + '.json'] = json({ default: 8, live: i + 2, failover: 8 - i, preview: i % 2 ? 0 : 5 });
    files['release/' + name + '.md'] = 'Page sizes for ' + name + ' production. Failover = ' + (8 - i) + '. Live = ' + (i + 2) + '.';
  }
  const key = 'config/alerts.json';
  const expected = { ...files };
  files[key] = json({ ...JSON.parse(files[key]), live: 0, failover: 0 });
  return { files, expected, key, task: 'Repair the stuck exports check and the affected release configuration described in ops.md. Apply the documented fix to both production queues. Confirm with the integration check.' };
}

export const projects = { pilot: { routing: routing(), paging: paging() } };
export const editable = path => /^config\/[a-z]+\.json$/.test(path);
export function valid({ expected }, files) {
  try {
    return isDeepStrictEqual(Object.keys(files).sort(), Object.keys(expected).sort()) &&
      Object.entries(expected).every(([p, text]) => editable(p) ?
        isDeepStrictEqual(JSON.parse(files[p]), JSON.parse(text)) : files[p] === text);
  } catch { return false; }
}
