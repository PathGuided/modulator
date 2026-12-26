// Offline checks of the study interfaces. Each JSON Lines request comes from Casework.
import { createInterface } from 'node:readline';
import { isDeepStrictEqual as equal } from 'node:util';
import { compile } from '../interventions/batch-edits/screen.mjs';
import { fixture } from '../interventions/batch-edits/pilot.mjs';
import { apply } from '../interventions/reference-edits/editor.mjs';
import { histogram } from '../interventions/failure-groups/screen.mjs';
import { normalize } from '../interventions/unit-normalization/screen.mjs';

function batch({ exclude, video, photo, reverse, duplicate }) {
  const first = { where: { service: ['photo', 'video'] } };
  if (exclude) first.except = { pool: ['amber'] };
  const select = [first];
  if (video) select.push({ where: { service: ['video'], zone: ['b'] } });
  if (photo) select.push({ where: { service: ['photo'], region: ['sjc'] } });
  if (duplicate) select.push(first);
  if (reverse) select.reverse();
  const expected = fixture('render-workers').rows.map(row => {
    if (row.service === 'preview') return row;
    const restore = row.service === 'video' ? video && row.zone === 'b' : photo && row.region === 'sjc';
    return exclude && row.pool === 'amber' && !restore ? row : { ...row, replicas: '6' };
  });
  return equal(compile('render-workers', JSON.stringify({ select, value: '6' }), 'tool'), expected);
}

function reference({ reverse, duplicate, unknown }) {
  const files = { config: { a: 'red', b: 'blue', keep: 'green' } };
  const edits = [[1, 2], [2, unknown ? 4 : 1]];
  if (duplicate) edits.push([1, 'other']);
  if (reverse) edits.reverse();
  const expected = duplicate || unknown ? null : { config: { a: 'blue', b: 'red', keep: 'green' } };
  const original = structuredClone(files);
  return equal(apply(files, JSON.stringify(edits), true), expected) && equal(files, original);
}

function groups({ reverse, repeat, split }) {
  const a = ['ship', 'linux', 'test', 'E'];
  const b = [split ? 'canary' : 'ship', 'linux', 'test', 'E'];
  const rows = repeat ? [a, b, a] : [a, b];
  if (reverse) rows.reverse();
  const expected = split ? [[...a, 1 + repeat], [...b, 1]] : [[...a, 2 + repeat]];
  if (reverse && !repeat) expected.reverse();
  return equal(histogram(rows), expected);
}

function units({ seconds, bytes, decrease }) {
  const t = seconds ? '1s' : '1000ms';
  const m = bytes ? '1048576B' : '1MiB';
  const row = ['api', t, decrease ? '750000us' : '1250ms', m, decrease ? '768KiB' : '1280KiB'];
  return equal(normalize([row]), [decrease
    ? ['api', '1000', '750', '-250', '-25%', '1024', '768', '-256', '-25%']
    : ['api', '1000', '1250', '250', '25%', '1024', '1280', '256', '25%']]);
}

// Count how often a missing request is invisible to the scheduled-work grader.
async function schedules() {
  for (const study of ['build-closure', 'product-catalog']) {
    const { compile, grade } = await import('../interventions/' + study + '/screen.mjs');
    for (const phase of ['pilot', 'replication']) {
      const { taskIds, fixture } = await import('../interventions/' + study + '/' + phase + '.mjs');
      let omissions = 0, invisible = 0, cachedRoots = 0, affected = 0;
      for (const id of taskIds) {
        const { roots, cached } = fixture(id);
        const passes = names => grade(id, compile(id, JSON.stringify(names), 'tool')) === 'P';
        if (!passes(roots) || !passes([...roots].reverse())) throw new Error('Bad control for ' + id);
        const before = invisible;
        for (const root of roots) {
          omissions++;
          if (passes(roots.filter(name => name !== root))) {
            invisible++;
            if (cached.includes(root)) cachedRoots++;
          }
        }
        if (invisible > before) affected++;
      }
      console.log(JSON.stringify({ study, phase, tasks: taskIds.length, affected, omissions, invisible, cachedRoots }));
    }
  }
}

const probe = process.argv[2];
if (probe === 'schedules') {
  await schedules();
} else {
  const checks = {
    batch: [batch, 'exclude video photo reverse duplicate'],
    reference: [reference, 'reverse duplicate unknown'],
    groups: [groups, 'reverse repeat split'],
    units: [units, 'seconds bytes decrease'],
  };
  if (!Object.hasOwn(checks, probe)) throw new Error('Expected batch, reference, groups, units or schedules');
  const [check, axes] = checks[probe];
  const keys = axes.split(' ').sort();
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, input } = JSON.parse(line);
    if (!equal(Object.keys(input).sort(), keys) || !keys.every(key => [0, 1].includes(input[key]))) {
      throw new Error('Expected binary axes ' + axes);
    }
    const ok = check(input);
    console.log(JSON.stringify(ok ? { id, ok } : { id, ok, reason: 'Unexpected ' + probe + ' result' }));
  }
}
