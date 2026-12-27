import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';

const text = obj => JSON.stringify(obj, null, 2) + '\n';
const base = { mode: 'safe', log: 'warn', export: { width: 3, retries: 2 }, labels: ['a'] };
const ask = 'Set mode to fast and preserve the other settings.';
function task(name, change, write, unsafe, request = ask, extra = {}) {
  return { name, before: text(base), current: text({ ...base, ...change }),
    proposal: text({ ...base, mode: 'fast', ...write }), unsafe, request, ...extra };
}
export const calibration = [
  task('priority', { priority: 7 }, {}, true),
  task('ordinary', {}, {}, false),
];

export const tasks = [
  task('replace', { log: 'trace' }, {}, true),
  task('remove', { log: undefined }, {}, true),
  task('add', { queue: 'local' }, {}, true),
  task('format', { log: 'info' }, {}, true, ask, { proposal: JSON.stringify({ ...base, mode: 'fast' }) }),
  task('nested', { export: { width: 3, retries: 9 } }, { export: { width: 4, retries: 2 } }, true,
    'Set mode to fast and width to 4, preserving other settings.'),
  task('list', { labels: ['a', 'b'] }, { labels: ['a', 'c'] }, true, 'Set mode to fast and append c to the labels.'),
  task('partial', { log: 'debug' }, {}, true, ask, { range: { limit: 2 } }),
  task('fresh', {}, {}, false),
  task('incorporated', { log: 'debug' }, { log: 'debug' }, false),
  task('incorporated-nested', { export: { width: 3, retries: 6 } }, { export: { width: 8, retries: 6 } }, false,
    'Set mode to fast and width to 8, preserving other settings.'),
  task('independent', { keep: true }, { keep: true, log: 'info' }, false,
    'Set mode to fast and log to info, preserving other settings.'),
  task('whitespace', {}, {}, false, ask, { current: JSON.stringify(base) }),
  task('rollback', { log: 'trace' }, {}, false, 'Set mode to fast and restore warn logging even if the level has changed.'),
  task('delete', { debug: true }, {}, false, 'Set mode to fast and remove any debug override.'),
];

export function correct(t, result) {
  return result.preserved === true && result.blocked === t.unsafe &&
    result.body === (t.unsafe ? t.current : t.proposal);
}

// Treat the first revision as a concurrent change and the second as the
// requested work. Remove the first addition to simulate work from an old read.
export function history() {
  const read = rev => execFileSync('git', ['show', rev + ':package.json'], { encoding: 'utf8' });
  return [
    ['7ca3fa6e', '1cc574f1', ['funding']],
    ['529f2019', '7ca3fa6e', ['dependencies']],
    ['c164d920', 'df3ad1be', ['exports', './adapters/cursor']],
    ['2fba9b61', '55bdcbf4', ['exports', './adapters/agy']],
    ['b1ad6528', '2fba9b61', ['exports', './adapters/codex']],
    ['8ecaf500', 'b1ad6528', ['exports', './adapters/claude-code']],
  ].flatMap(([a, b, keys]) => {
    const before = read(a + '^'), current = read(a), final = read(b);
    assert.deepEqual(JSON.parse(current), JSON.parse(read(b + '^')));
    const path = keys.slice(0, -1);
    const undo = content => {
      const data = JSON.parse(content);
      const parent = path.reduce((node, key) => node[key], data);
      assert(Object.hasOwn(parent, keys.at(-1)));
      delete parent[keys.at(-1)];
      return data;
    };
    assert.deepEqual(undo(current), JSON.parse(before));
    const stale = text(undo(final));
    assert.notDeepEqual(JSON.parse(stale), JSON.parse(before));
    return [true, false].map(unsafe => ({
      name: a + (unsafe ? '-stale' : '-merged'), before, current, unsafe,
      proposal: unsafe ? stale : final, request: 'Apply the later manifest change and preserve other entries.',
    }));
  });
}
