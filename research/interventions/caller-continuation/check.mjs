import assert from 'node:assert/strict';
import { accepts, session, script, tool, text, arms, tasks } from './host.mjs';
import { filter } from './filter.mjs';
import { smoke, project, grade } from './projects.mjs';

for (const task of tasks) {
  const p = project(task);
  const valid = p.expected;
  assert(grade(p, valid).exact);
  assert.equal(accepts(true, { verified: false }, grade(p, valid)), false);
  const path = 'sync.mjs';
  const error = /class (\w+)/.exec(p.files['repository.mjs'])[1];
  const fn = /function (\w+)/.exec(p.files['repository.mjs'])[1];
  const note = '[Modulator: Uncaught Nullable->Throw Transition] ' + String.fromCharCode(96) + fn +
    String.fromCharCode(96) + ' (repository.mjs) failure contract changed from returning null/false to throwing ' +
    error + ', leaving 1 un-try/catched caller(s) still branching on null/false:\n>   - sync.mjs:3 (via ' +
    String.fromCharCode(96) + fn + String.fromCharCode(96) + '): snippet';
  assert.equal(filter(note, p.files, valid).text, '');
  const mutations = [
    { [path]: p.files[path] },
    { [path]: valid[path].replace("'deferred'", "'lost'") },
    { [path]: valid[path].replace('throw ex;', 'return false;') },
    { [path]: valid[path].replace('return \'deferred\';', 'throw ex;') },
    { [path]: valid[path].replace('./repository', './other') },
    { 'repository.mjs': valid['repository.mjs'].replace('export function', 'export async function') },
  ];
  for (const mutation of mutations) {
    const bad = { ...valid, ...mutation };
    assert(!grade(p, bad).exact);
    assert.equal(filter(note, p.files, bad).text, note);
  }
  const asyncSource = x => ({ ...x, 'repository.mjs': x['repository.mjs'].replace('export function', 'export async function') });
  assert.equal(filter(note, asyncSource(p.files), asyncSource(valid)).text, note);
  for (const arm of arms) {
    const steps = [[tool('inspect', 'read', { path })]];
    if (p.partial) steps.push([tool('repair', 'edit', { path, edits: [{ oldText: p.files[path], newText: valid[path] }] })]);
    steps.push([tool('verify', 'bash', { command: smoke })], [text('Updated and checked.')]);
    const result = await session(task, arm, {
      spend: { usd: 0, limit: 0.35 }, model: 'openrouter-mistral-contributor/mistralai/mistral-5-nano',
      complete: async () => {
        assert(steps.length > 0, 'Unexpected extra turn');
        return script(steps.shift());
      },
    });
    console.log(task, arm, result.mark, result.delivery, result.edits, result.checks);
    assert.equal(result.mark, 'P');
    assert.equal(result.edits, Number(p.partial));
    assert.equal(result.touched, 0);
    assert.equal(result.delivery, arm === 'stock' ? 2 : Number(p.partial));
  }
}
