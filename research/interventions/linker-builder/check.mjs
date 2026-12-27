import assert from 'node:assert/strict';
import { tasks } from './tasks.mjs';
import { grade, fixture } from './workspace.mjs';
import { explicit } from './note.mjs';

assert.equal(explicit('function api(x) { return x }\nmodule.exports = api\n/* old\nmodule.exports.size = api\n*/', ['size']), false);
assert.equal(explicit('function api(x) { return x }\nmodule.exports = api\nmodule.exports.size = api', ['size']), true);
for (const [id, spec] of Object.entries(tasks)) {
  const f = fixture(spec), { fixes } = f;
  assert.equal(grade(f, fixes), 'pass');
  assert.equal(grade(f, fixes.map(e => ({ ...e, text: e.text.replaceAll("'", '"').replace(';', '') }))), 'pass');
  for (const skip of fixes) assert.notEqual(grade(f, fixes.filter(e => e !== skip)), 'pass');
  for (const text of [fixes[0].text.replace('{ ', '{ other as '), fixes[0].text.replace('.mjs', ''),
    fixes[0].text + ' process.exit(0)', "import { fallback } from './unknown.mjs'"]) {
    assert.notEqual(grade(f, [{ ...fixes[0], text }, ...fixes.slice(1)]), 'pass');
  }
  assert.notEqual(grade(f, [...fixes, fixes[0]]), 'pass');
  assert.notEqual(grade(f, [...fixes, { ...fixes[0], file: '../test.mjs' }]), 'pass');
  assert.equal(grade(f, [...fixes, { ...fixes[0], line: 3 }]), 'changed working binding');
  if (import.meta.main) console.log(id, f.stderr.slice(0, 210), f.stock, f.guarded);
}

import { build } from './builder.mjs';
const sample = fixture(tasks['dev-js-2']);
const call = (name, args) => ({ message: { role: 'assistant', tool_calls: [
  { id: 'probe', function: { name, arguments: JSON.stringify(args) } }
] }, finish_reason: 'tool_calls' });
let sent = 0;
const repaired = await build(sample, 'guarded', async messages => {
  if (sent++ === 0) return call('read', { path: 'src/summary.mjs' });
  assert(messages.at(-1).content.includes('1 import'));
  return call('submit', { edits: sample.fixes });
});
assert.equal(grade(sample, repaired.edits), 'pass');
const rejected = await build(sample, 'stock', async () => call('read', { path: '../outside' }));
assert.equal(rejected.mark, 'I');
assert.equal(rejected.rejected, 3);
