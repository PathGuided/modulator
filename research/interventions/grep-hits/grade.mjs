import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { estimateTokens } from '../../../src/harness/compaction.mjs';
import { deliver } from '../compiler-source/adapter.mjs';
import { arms, present } from './preview.mjs';

const revision = '60e9fc929fabc3dd6ee3d6fb8c089dcc0fab0a1f';
const tokens = content => estimateTokens([{ content }]);

export function search([dir, term, context]) {
  const scope = 'src/' + dir + '/*.mjs';
  const grep = args => execFileSync('git', [
    'grep', '--no-color', '-n', '-F', ...args, '-e', term, revision, '--', scope,
  ], { encoding: 'utf8', timeout: 10000 }).replaceAll('\n' + revision + ':', '\n').slice(revision.length + 1);
  const raw = grep(['-C', String(context)]);
  // A separate literal search with context disabled supplies the reference rows.
  const hits = grep([]).replace(/\n$/, '').split('\n');
  const rows = raw.replace(/\n$/, '').split('\n');
  assert.ok(hits.every(hit => rows.includes(hit)));
  assert.ok(new Set(hits.map(hit => hit.split(':')[0])).size >= 2);
  return { raw, hits, command: 'git grep -n -F -C ' + context + ' -e ' + term + ' -- ' + scope };
}

export function grade({ raw, hits }, { route, visible }, packet) {
  const rows = raw.replace(/\n$/, '').split('\n');
  if (packet !== visible) {
    const prefix = visible + '\n[Additional rows by output line]\n';
    assert.equal(route, 'compact');
    assert.ok(packet.startsWith(prefix));
    assert.ok(Buffer.byteLength(packet) <= 8192 && packet.split('\n').length <= 120);
    assert.ok(Buffer.byteLength(packet.slice(visible.length)) <= 1536);
    const additions = packet.slice(prefix.length).split('\n');
    const initial = new Set(visible.split('\n').map(s => s.replace(/^\[L\d+\] /, '')));
    const omitted = hits.filter(hit => !initial.has(hit));
    assert.ok(additions.length <= Math.min(16, 3 * omitted.length));
    let previous = 0;
    for (const row of additions) {
      const [, number, source] = /^\[L(\d+)\] (.+)$/.exec(row);
      assert.ok(+number > previous);
      assert.equal(source, rows[number - 1]);
      assert.ok(!initial.has(source));
      previous = +number;
    }
  }
  const shown = new Set(packet.split('\n').map(s => s.replace(/^\[L\d+\] /, '')));
  const count = hits.filter(hit => shown.has(hit)).length;
  // Restrict neighborhood scoring to matches with both adjacent rows in the same file.
  const pairs = [];
  for (const hit of hits) {
    const i = rows.indexOf(hit);
    const [file, number] = hit.split(':');
    const adjacent = delta => [':','-'].some(sep =>
      rows[i + delta]?.startsWith(file + sep + (+number + delta) + sep));
    if (adjacent(-1) && adjacent(1)) pairs.push(rows.slice(i - 1, i + 2));
  }
  return {
    mark: count === hits.length ? 'P' : 'F',
    count, completeHits: hits.filter(s => shown.has(s)),
    intact: pairs.filter(group => group.every(s => shown.has(s))).map(group => group[1]),
    possible: pairs.length, added: tokens(packet) - tokens(visible),
    files: new Set(hits.filter(s => shown.has(s)).map(s => s.split(':')[0])).size,
  };
}

export async function compare(source) {
  const delivery = await deliver(source.raw, false, source.command);
  const scores = {};
  for (const arm of arms) scores[arm] = grade(source, delivery, present(source, delivery, arm));
  for (const row of Object.values(scores)) {
    assert.ok(scores.stock.completeHits.every(hit => row.completeHits.includes(hit)));
    assert.ok(scores.stock.intact.every(hit => row.intact.includes(hit)));
    row.triples = row.intact.length;
    row.lost = scores.windows.intact.filter(hit => !row.intact.includes(hit)).length;
    row.gained = row.intact.filter(hit => !scores.windows.intact.includes(hit)).length;
  }
  return { route: delivery.route, hits: source.hits.length, scores };
}
