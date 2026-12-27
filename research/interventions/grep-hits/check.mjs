import assert from 'node:assert/strict';
import { grade, compare, search } from './grade.mjs';
import { arms, present } from './preview.mjs';

const rows = Array.from({ length: 160 }, (_, i) => 'lib/a.mjs-' + (i + 1) + '-context');
rows[90] = 'lib/a.mjs:91:   return value;';
rows[120] = 'lib/a.mjs:121:   return value;';
const source = { command: 'grep -n -C 2 value lib/a.mjs', raw: rows.join('\n'), hits: [rows[90], rows[120]] };
const visible = '[compacted]\n' + rows[120];
const delivery = { route: 'compact', visible };
const packet = present(source, delivery, 'layered');
const mark = value => {
  try { return grade(source, delivery, value).mark; } catch { return 'F'; }
};
assert.equal(mark(packet), 'P');
assert.equal(grade(source, delivery, packet).intact.length, 1);
for (const mutant of [
  visible, packet.replace('[L91]', '[L90]'), packet.replace('91:', '92:'),
  packet.replace(rows[120], ''), packet.replace(rows[90], rows[90] + 'altered'),
  packet + '\n[L150] ' + 'ø'.repeat(4200),
]) assert.equal(mark(mutant), 'F');

for (const arm of arms) {
  for (const control of [
    { failed: true }, { command: 'cat sample' }, { raw: source.raw + '\nstatus: failed' },
    { raw: source.raw.replace('context', 'note\u2028fake') },
  ]) assert.equal(present({ ...source, ...control }, delivery, arm), visible);
  for (const route of ['raw','stored']) assert.equal(present(source, { visible, route }, arm), visible);
  const full = { route: 'compact', visible: 'z'.repeat(8192) };
  assert.equal(present(source, full, arm), full.visible);
}
for (const probe of [['core', 'create', 4], ['core', 'model', 2]]) {
  const result = await compare(search(probe));
  console.log(probe, result.route, Object.values(result.scores).map(row => row.count + '/' + result.hits));
}
