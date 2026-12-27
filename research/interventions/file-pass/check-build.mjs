import assert from 'node:assert/strict';
import { setup, projects, valid, verify, session } from './build.mjs';

for (const group of Object.values(projects)) for (const [name, spec] of Object.entries(group)) {
  const s = setup(spec);
  assert(valid(s, s.expected));
  const expected = s.expected['policy.json'];
  for (const mutant of [
    { 'policy.json': s.original },
    { 'policy.json': expected.replace(String(spec[4]), '999') },
    { 'policy.json': expected.replace(String(spec[3] + 2), '999') },
    { 'test/service.test.mjs': '' },
  ]) assert(!valid(s, { ...s.expected, ...mutant }));
  for (const cmd of s.commands.keys()) {
    const r = verify(s, s.expected, cmd, 'guarded');
    assert.equal(r.named, cmd !== s.stale);
    assert.equal(r.note, cmd === s.stale);
    assert(!r.error);
    assert.doesNotMatch(r.content, /\/Users\/|\/private\/|\/var\/folders\//);
  }
  for (const rerun of [true, false]) {
    const calls = [];
    if (!spec[5]) calls.push({ name: 'edit', args: { path: 'policy.json', edits: [
      { oldText: s.files['policy.json'], newText: expected },
    ] } });
    if (rerun) calls.push({ name: 'bash', args: { command: [...s.commands.keys()][0] } });
    const outcome = await session(spec, 'guarded', 'fixture', async () => {
      const item = calls.shift();
      return { message: item ? { tool_calls: [{ function: { name: item.name, arguments: JSON.stringify(item.args) } }] } :
        { content: 'finished' } };
    });
    assert(outcome.correct);
    assert.equal(outcome.mark, rerun ? 'P' : 'F');
  }
  console.log(name, 'reference, four mutations, verified and unverified outcomes checked.');
}
