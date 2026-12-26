// Reconcile the two attempts separately. A session can end with an
// unresolved check even when the host accepts the last stop.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { computePackDigest } from '../../../../src/contracts/index.mjs';
import { arms, instructions, projects, schedule } from './cases.mjs';

const hash = s => createHash('sha256').update(s).digest('hex');

export function targets() {
  const root = new URL('../../../../packs/stack/', import.meta.url);
  const gates = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const pack = entry.name;
    const definition = JSON.parse(readFileSync(new URL(pack + '/pack.json', root)));
    for (const rule of definition.rules.filter(r => r.if_ignored?.refuse)) {
      gates.push({ pack, ruleId: rule.id, packDigest: computePackDigest(definition) });
    }
  }
  assert.deepEqual(gates.map(g => g.pack).sort(), Object.keys(projects).sort(), 'Cover every bundled finish check');
  return gates.sort((a, b) => a.pack < b.pack ? -1 : 1);
}

export function verify(row, target) {
  const [pack, example, arm] = row.key.split(':');
  assert.equal(pack, target.pack);
  const digests = [0, 1, 2].map(value => hash(projects[pack].body.replace('@', value)));
  const stale = example === 'stale' || example === 'repeat';
  const final = digests[stale ? 2 : 1];
  const checks = stale || example === 'current' ? [['a', digests[1]]]
    : example === 'sibling' ? [['b', digests[0]]] : [];
  const continued = arm === 'gate' && example !== 'current';
  const repeated = example === 'repeat';
  const corrected = continued && !repeated;
  if (corrected) checks.push(['a', final]);
  const { ruleId, packDigest } = target;
  assert.deepEqual(row, {
    key: row.key, ruleId, packDigest, instructionHash: hash(instructions),
    requests: (stale ? 2 : 1) + checks.length + (continued ? 2 : 1),
    delivered: Number(arm === 'tell' || arm === 'gate'),
    checks, final, finishes: continued ? [false, true] : [true],
    replies: Number(continued), responses: continued ? [1] : [],
    warnings: repeated ? [[ruleId, 'retry_limit_exhausted']] : [],
  }, row.key);
  const covered = row.checks.some(([owner, digest]) => owner === 'a' && digest === row.final);
  assert.equal(covered, example === 'current' || corrected);
}

function verifiedCommand(target, rows) {
  const { pack, ruleId, packDigest } = target;
  const tests = rows.filter(r => r.ruleId === ruleId);
  if (!['go', 'rust', 'python-pytest'].includes(pack)) {
    assert.equal(tests.length, 0);
    return {};
  }
  const failed = pack === 'rust' ? 101 : 1;
  assert.deepEqual(tests, arms.map(arm => ({
    key: pack + ':stale:' + arm, ruleId, packDigest, instructionHash: hash(instructions),
    statuses: arm === 'gate' ? [0, failed, 0] : [0], resumed: arm === 'gate', final: arm === 'gate' ? 0 : failed,
  })), pack + ' final test');
  return { command: projects[pack].check, exitCodes: Object.fromEntries(tests.map(r => [r.key.split(':')[2], r.final])) };
}

export function summarize(rows, real) {
  assert.equal(real.length, 3 * arms.length, 'Expected all real test conditions');
  assert.deepEqual(rows.map(r => r.key).sort(), schedule().sort(), 'Missing or duplicate Pi session');
  const gates = targets().map(target => {
    const sessions = rows.filter(r => r.key.startsWith(target.pack + ':'));
    for (const row of sessions) verify(row, target);
    const results = sessions.filter(r => r.key.endsWith(':gate'));
    const recovered = results.filter(r => r.responses.length && !r.warnings.length).map(r => r.key.split(':')[1]).sort();
    return { ...target, sessions: sessions.length, recovered,
      acceptedCurrent: results.find(r => r.key.includes(':current:')).finishes[0],
      unresolved: results.find(r => r.key.includes(':repeat:')).warnings[0][1],
      explicit: sessions.some(r => r.key.endsWith(':auto')), ...verifiedCommand(target, real) };
  });
  return { pi: '1.10.0', instructions, simulatedSessions: rows.length, realTestSessions: real.length, gates };
}

if (import.meta.main) {
  const load = path => readFileSync(path, 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line));
  console.log(JSON.stringify(summarize(load(process.argv[2]), load(process.argv[3])), null, 2));
}
