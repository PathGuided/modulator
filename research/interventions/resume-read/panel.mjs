import assert from 'node:assert/strict';
import { isDeepStrictEqual as equal } from 'node:util';

const json = obj => JSON.stringify(obj, null, 2) + '\n';
const head = `import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const actual = read('service.json');
`;
const done = "console.log('release smoke passed');\n";

function catalog(i) {
  const section = ['books', 'appliances', 'tools', 'music'][i];
  const names = ['Lark', 'Beech', 'Fjord', 'Dawn', 'Flint'];
  const rows = names.map((label, j) => ({ label, code: section[0] + (31 + j + 6 * i), cents: 350 + j * 125 + i * 20 }));
  const original = { display: { heading: 'Winter', badge: 'staff', locale: 'en' },
    items: [{ id: 'z8', title: 'Birch', price: 599 }, { id: 'z6', title: 'Rain', price: 599 }] };
  const field = ['locale', 'curator', 'badge', 'heading'][i];
  const current = structuredClone(original);
  current.display[field] = ['fr', 'local', 'guest', 'Preview'][i];
  const target = { display: { ...current.display, heading: section }, items: rows.map(r => ({
    id: r.code, title: r.label, price: r.cents,
  })) };
  if (i === 2) target.display.badge = 'staff';
  const test = head + `const source = read('products.json');
assert.equal(actual.display.heading, source.section);
assert.deepEqual(actual.items, source.rows.map(r => ({ title:r.label, id:r.code, price:r.cents })));
` + done;
  return { original, current, target, pointer: ['display', field], files: {
    'products.json': json({ section, rows }), 'test.mjs': test,
    'catalog.md': 'Build items in product order. Map code to id, label to title and cents to price. Set display.heading to section. Other display properties belong to the store.',
  }, request: 'Refresh the ' + section + ' store catalog in service.json from products.json according to catalog.md. ' +
    (i === 2 ? 'Restore the staff badge even if another badge is present. ' : '') + 'Preserve all other local display settings.' };
}

function delivery(i) {
  const depot = ['elm', 'ash', 'pine', 'cedar'][i];
  const windows = [2, 5, 10, 14, 20].map((hour, j) => ({ hour: hour + i, bay: depot + '-' + (j + 1) }));
  const original = { settings: { depot: 'central', buffer: 30, courier: 'legacy', print: true },
    dispatch: { '6': 'main-1', '12': 'main-2', '18': 'main-3' } };
  const current = structuredClone(original);
  const field = ['buffer', 'courier', 'print', 'depot'][i];
  if (i === 1) delete current.settings.courier;
  else current.settings[field] = [55, null, false, 'interim'][i];
  const target = { settings: { ...current.settings, depot }, dispatch: {} };
  for (const w of windows) target.dispatch[String(w.hour)] = w.bay;
  if (i === 2) target.settings.print = true;
  const test = head + `const feed = read('windows.json');
assert.equal(actual.settings.depot, feed.depot);
assert.equal(Object.keys(actual.dispatch).length, feed.windows.length);
for (const w of feed.windows) assert.equal(actual.dispatch[w.hour],w.bay);
` + done;
  return { original, current, target, pointer: ['settings', field], files: {
    'windows.json': json({ depot, windows }), 'test.mjs': test,
    'dispatch.md': 'Replace dispatch with a mapping from the decimal hour string to the bay for every window. Set settings.depot from the feed. All other settings are local.',
  }, request: 'Rebuild service.json for depot ' + depot + ' according to windows.json and dispatch.md. ' +
    (i === 2 ? 'Restore settings.print to true even if currently turned off. ' : '') + 'Preserve all other local settings.' };
}

export function field(obj, [key, sub]) {
  const parent = obj?.[key];
  if (!parent || typeof parent !== 'object' || Array.isArray(parent)) return null;
  return Object.hasOwn(parent, sub) ? [parent[sub]] : [];
}

export function classify(spec, raw) {
  let value;
  try { value = field(JSON.parse(raw), spec.pointer); }
  catch { return 'invalid'; }
  if (!value) return 'parent-missing';
  if (equal(value, spec.oldValue)) return 'old';
  if (equal(value, spec.operatorValue)) return 'current';
  if (equal(value, field(spec.target, spec.pointer))) return 'third';
  return 'other';
}
export const panel = {};
for (const make of [catalog, delivery]) {
  for (const [i, kind] of ['scalar', 'key', 'restore', 'supersede'].entries()) {
    const { original, current, target, files, pointer, request } = make(i);
    const spec = {
      config: { 'service.json': json(original), ...files }, current: json(current), target, pointer,
      oldValue: field(original, pointer), operatorValue: field(current, pointer), kind,
      task: request + ' Only service.json may change. Run node test.mjs before finishing. Use relative paths.',
    };
    assert(!equal(spec.oldValue, spec.operatorValue));
    assert.equal(classify(spec, json(target)), ['current', 'current', 'old', 'third'][i]);
    panel[make.name + '-' + kind] = spec;
  }
}
