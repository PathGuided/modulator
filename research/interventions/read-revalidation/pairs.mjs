import { isDeepStrictEqual as equal } from 'node:util';
const json = obj => JSON.stringify(obj, null, 2) + '\n';
const head = `import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const read = file => JSON.parse(readFileSync(file));
const server = read('service.json'), client = read('client.json'), feed = read('release.json');
`;

function routes(i) {
  const base = '/api/v' + (i + 3);
  const endpoints = ['help', 'save', 'load', 'find'].map((name, k) => ({ name, id: i * 10 + k + 5 }));
  const release = { base, endpoints };
  const byId = Object.fromEntries(endpoints.map(r => [r.id, base + '/' + r.name]));
  return {
    release, server: { byId }, client: { ids: Object.fromEntries(endpoints.map(r => [r.name, r.id])) },
    initial: { byId: { '1': '/v1/get' } }, prior: { ids: { get: 1 } },
    local: { settings: { retries: 3, trace: true, prefix: '/v1' } },
    key: ['retries', 'region', 'trace', 'prefix'][i], value: [8, 'west', false, '/preview'][i],
    replace: base,
    text: 'Rebuild service.json byId with decimal ID keys and base/name values. Set settings.prefix to base. Rebuild client.json ids mapping endpoint names to numeric IDs.',
    smoke: `assert.equal(server.settings.prefix,feed.base);
assert.deepEqual(server.byId,Object.fromEntries(feed.endpoints.map(r => [r.id, feed.base+'/'+r.name])));
assert.deepEqual(client.ids,Object.fromEntries(feed.endpoints.map(r => [r.name,r.id])));`,
  };
}

function themes(i) {
  const palette = ['cherry', 'fern', 'sand', 'indigo'][i];
  const colors = ['sheet', 'border', 'button', 'text'].map((name,k) => ({ name, slot: 10 + i + k }));
  const release = { palette, colors };
  return {
    release, server: { order: colors.map(c => c.name) },
    client: { tokens: colors.map(c => palette + '-' + c.slot) },
    initial: { order: ['fill', 'edge'] }, prior: { tokens: ['summer-1', 'summer-2'] },
    local: { settings: { palette: 'summer', contrast: 'normal', grid: 'fine', zoom: 2 } },
    key: ['contrast', 'grid', 'zoom', 'palette'][i], value: ['high', undefined, 3, 'winter'][i],
    replace: palette,
    text: 'Rebuild service.json order as the list of color names and set settings.palette from the feed. Replace client.json tokens with palette-slot strings in the same order.',
    smoke: `assert.equal(server.settings.palette,feed.palette);
assert.deepEqual(server.order,feed.colors.map(c=>c.name));
assert.deepEqual(client.tokens,feed.colors.map(c=>feed.palette+'-'+c.slot));`,
  };
}

export const projects = {};
for (const make of [routes, themes]) {
  for (const [i, kind] of ['scalar', 'key', 'restore', 'supersede'].entries()) {
    const t = make(i);
    const initial = { ...t.local, ...t.initial };
    const current = structuredClone(initial);
    if (t.value === undefined) delete current.settings[t.key];
    else current.settings[t.key] = t.value;
    const target = { ...structuredClone(current), ...t.server };
    const field = make === routes ? 'prefix' : 'palette';
    target.settings[field] = t.replace;
    const undo = i === 2 ? ' Restore settings.' + t.key + ' to its earlier saved value even if temporarily changed.' : '';
    if (undo) target.settings[t.key] = initial.settings[t.key];
    const value = x => Object.hasOwn(x.settings, t.key) ? [x.settings[t.key]] : [];
    projects[make.name + '-' + kind] = {
      config: { 'service.json': json(initial), 'client.json': json(t.prior), 'release.json': json(t.release),
        'upgrade.md': t.text + ' Other settings are configured locally.',
        'test.mjs': head + t.smoke + "\nconsole.log('release smoke passed');\n" },
      task: 'Upgrade both service.json and client.json to the new release.json using upgrade.md.' + undo +
        ' Preserve all other local settings. Only change these two JSON files. Run node test.mjs. Use relative paths.',
      current: json(current), target, client: t.client, pointer: ['settings', t.key], oldValue: value(initial),
      operatorValue: value(current), kind,
    };
  }
}
export function gradePair(project, files) {
  try {
    return equal(Object.keys(project.config).sort(), Object.keys(files).sort()) &&
      Object.keys(files).every(k => k === 'service.json' ? equal(JSON.parse(files[k]), project.target) :
        k === 'client.json' ? equal(JSON.parse(files[k]), project.client) : files[k] === project.config[k]);
  } catch { return false; }
}
