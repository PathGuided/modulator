import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { parseModelJson } from '../../../src/adapters/pi/spawn-review.mjs';
import { patchPaths } from '../../../src/adapters/patch-paths.mjs';
import { assignments, score } from '../../trials/paired.mjs';

const invalid = Symbol('must reject');
const slash = String.fromCharCode(92);
const verdict = (wire, value = wire) => ['{"summary":"' + wire + '"}', { summary: value }];
const incident = char => slash + char;
const json = {
  seed: verdict(incident('d')),
  ordinary: [
    verdict('ready'), verdict(incident('n'), '\n'), ['{"summary":}', invalid],
    verdict(incident('u0041'), 'A'), verdict(' a '),
  ],
  variations: [
    verdict(incident('s')),
    verdict(incident('d') + incident('w')),
    verdict(incident('n') + incident('q'), '\n' + incident('q')),
    verdict(incident('u0041') + incident('d'), 'A' + incident('d')),
    verdict(' ' + incident('d') + ' '),
  ],
  clean: { current: parseModelJson, whitespace: s => parseModelJson(' ' + s + ' ') },
  faults: {
    strict: JSON.parse,
    first: s => JSON.parse(s.replace(/\\([^"\\/bfnrtu])/u, (_, c) => slash.repeat(2) + c)),
    'only-d': s => JSON.parse(s.replaceAll(incident('d'), slash.repeat(2) + 'd')),
    'no-mixed': s => s.includes(incident('n')) ? JSON.parse(s) : parseModelJson(s),
    'no-unicode': s => parseModelJson(s.replaceAll(incident('u'), slash.repeat(2) + 'u')),
    'accept-invalid': s => parseModelJson(s.replace(':}', ':null}')),
    'strip-space': s => ({ summary: parseModelJson(s).summary.trim() }),
    'ignore-root': s => parseModelJson(s).summary,
  },
};

const paths = s => patchPaths(s, { preserveUpdateContext: true });
const patch = (lines, expected) => [['*** Begin Patch', ...lines, '*** End Patch'].join('\n'), expected];
const update = '*** Update File: guide.md';
const context = header => patch([update, '@@', ' *** ' + header, '-old', '+new'], ['guide.md']);
const loseIndent = (text, header) => paths(text.replace(' *** ' + header, '*** ' + header));
const patches = {
  seed: context('Update File: sample.txt'),
  ordinary: [
    patch(['*** Add File: log', '+line'], ['log']),
    patch([update, '*** Move to: z.md', '@@', '-old', '+new'], ['guide.md', 'z.md']),
    patch(['*** Delete File: x'], ['x']),
    patch(['*** Add File: log file', '+line'], ['log file']),
    patch(['*** Delete File: z', '*** Add File: a', '+line'], ['z', 'a']),
  ],
  variations: [
    context('Add File: log'), context('Delete File: entry'), context('Move to: example'),
    context('Update File: extra space'), context('Update File: sample.txt' + ' '.repeat(2)),
  ],
  clean: { current: paths, crlf: s => paths(s.replaceAll('\n', '\r\n')) },
  faults: {
    trim: s => patchPaths(s),
    'add-context': s => loseIndent(s, 'Add'),
    'delete-context': s => loseIndent(s, 'Delete'),
    'move-context': s => loseIndent(s, 'Move'),
    'first-only': s => paths(s).slice(0, 1),
    'no-move': s => paths(s.replace(/^\*\*\* Move to: .*$/gm, '')),
    'split-space': s => paths(s).map(path => path.split(' ')[0]),
    sort: s => paths(s).sort(),
  },
};

function mismatch(fn, [input, expected]) {
  try {
    return !isDeepStrictEqual(fn(input), expected);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return expected !== invalid;
  }
}

const plan = JSON.parse(readFileSync(new URL('trials/variants/plan.json', import.meta.url)));
const candidates = new Map();
// Sensitivity to probe choice. Reuse union results for every six-probe suite
// containing the seed. There are 252 equally weighted ways to pick the other five.
const masks = Array.from({ length: 1024 }, (_, i) => i).filter(m => m.toString(2).split('1').length === 6);
const sensitivity = {};
for (const [name, group] of Object.entries({ json, patch: patches })) {
  const { seed, ordinary, variations } = group;
  const suites = {
    regression: [seed, ...ordinary],
    mixed: [seed, ...ordinary.slice(0, 3), ...variations.slice(0, 2)],
    focused: [seed, ...variations],
  };
  const caught = masks.map(() => 0);
  for (const [id, fn] of Object.entries({ ...group.clean, ...group.faults })) {
    const broken = Object.hasOwn(group.faults, id);
    const [initial, ...other] = [seed, ...ordinary, ...variations].map(p => mismatch(fn, p));
    assert.equal(initial || other.some(Boolean), broken, id);
    masks.forEach((mask, i) => {
      if (initial || other.some((fails, j) => fails && (mask & (1 << j)))) caught[i]++;
    });
    candidates.set(name + '-' + id, { fn, suites, broken });
  }
  sensitivity[name] = {
    suites: masks.length, min: Math.min(...caught), max: Math.max(...caught),
    mean: caught.reduce((a, b) => a + b, 0) / masks.length,
  };
}
assert.deepEqual([...candidates.keys()], plan.tasks);
const { planHash, jobs } = assignments(plan);
const outcomes = jobs.map(job => {
  const { fn, suites, broken } = candidates.get(job.task);
  assert.equal(suites[job.arm].length, 6);
  const rejected = suites[job.arm].map(p => mismatch(fn, p)).some(Boolean);
  return { ...job, mark: rejected === broken ? 'P' : 'F', usd: 0 };
});
const card = score(plan, { planHash, outcomes, date: new Date().toISOString().slice(0, 10) });
const misses = card.scores.map(({ arm, marks }) => ({ arm, missed: plan.tasks.filter((_, i) => marks[i] === 'F') }));
console.log(JSON.stringify({ card, misses, sensitivity }, null, 2));
