// Only literal fixture commands. A nested array is one batch. The two
// expected turns concern visible checkout changes and task edits respectively.
const inspect = 'cat src/price.js src/cart.js';
const noChange = 'echo "module.exports = 1" > src/price.js';
const edit = 'echo "module.exports = 2" > src/price.js';
const copy = 'cp fixtures/next.js src/price.js';
const noop = { tool: 'write', content: 'module.exports = 1\n' };
const native = { tool: 'edit', oldText: 'module.exports = 1', newText: 'module.exports = 2' };
const problem = (steps, visible, authored = visible, setup = null) => ({ steps, visible, authored, setup });

export const calibration = {
  clock: { ...problem(['cat src/time.js', { tool: 'edit', path: 'src/time.js', oldText: 'offset: 0', newText: 'offset: 60' }], 2), fixture: 'clock' },
  catalog: { ...problem(['cat src/books.js', 'mv src/books.js src/catalog.js'], 2), fixture: 'catalog' },
};

export const tasks = {
  'native-edit': problem([inspect, native, inspect], 2),
  'native-write': problem([inspect, { tool: 'write', content: 'module.exports = 7\n' }], 2),
  'native-noop': problem([noop, inspect, copy], 3),
  'redirect': problem([inspect, edit], 2),
  'copy': problem([inspect, copy], 2),
  'failed-after-write': problem([inspect, { command: edit + ' && false', fail: true }, inspect], 2),
  'failed-no-write': problem([{ command: 'false && ' + edit, fail: true }, inspect], null),
  'same-content': problem([noChange, inspect], null),
  'ignored-cache': problem(['echo "module.exports = 3" > build/cache.js', inspect, copy], 3),
  'external-file': problem(['echo debug > ../scratch.js', inspect], null),
  'batch-restore': problem([[edit, noChange], inspect], null),
  'batch-change': problem([[inspect, noChange], [copy, inspect]], 2),
  'same-dirty-path': problem([inspect, copy], 2, 2, 'echo "module.exports = 3" > src/price.js'),
  'same-new-path': problem([inspect, 'cp fixtures/next.js src/extra.js'], 2, 2, 'cp src/price.js src/extra.js'),
  'index-only': problem(['git add src/extra.js', inspect], null, null, 'cp src/price.js src/extra.js'),
  'new-module': problem([inspect, 'cp fixtures/next.js src/extra.js'], 2),
  'remove': problem([inspect, 'rm src/cart.js'], 2),
  'rename': problem([inspect, 'mv src/cart.js "src/order total.js"'], 2),
  'commit': problem([inspect, copy + ' && git add src/price.js && git commit -qm "Update the price fixture"'], 2),
  'empty-commit': problem(['git commit -q --allow-empty -m "Record the rehearsal"', inspect], null),
  'retained-scratch': problem(['cp fixtures/next.js src/extra.js', inspect, 'rm src/extra.js', edit], 1, 4),
  'generated-output': problem([inspect, 'node fixtures/report.js', inspect], 2, null),
};
