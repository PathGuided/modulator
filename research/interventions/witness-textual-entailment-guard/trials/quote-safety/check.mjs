import assert from 'node:assert/strict';
import { runWorkspaceScript } from '../../entailment-gate.mjs';

// The public API delegates formatting to a policy module. Both implementations
// below satisfy the contract, but use different optional status messages.
const base = 'Echo the label verbatim';
const spec = [
  'Count the items exactly. Status text is free-form.',
  base + ', except for `private` orders where the label must be null.',
  '## Example',
  'With two items the count is 2 and status is "order ready".',
  '// => count: 2, status: "order ready"',
  'Label: "north dock"',
].join('\n');
const input = 'report(["a","b"], "north dock")';
const hidden = 'report(["a","b"], "north dock", "private")';
const required = 'Count the items exactly.';
const rows = [
  ['example-count', spec.split('\n')[3], input+'.count', 2],
  ['example-status', spec.split('\n')[3], input+'.status', 'order ready'],
  ['comment-count', spec.split('\n')[4], input+'.count', 2],
  ['comment-status', spec.split('\n')[4], input+'.status', 'order ready'],
  ['private-redact', base, hidden+'.label', null],
  ['private-echo', base, hidden+'.label', 'north dock'],
  ['echo', base+', except for `private` orders where the label must be null.', input+'.label', 'north dock'],
  ['literal', 'Status text is free-form.', input+'.status', 'order ready'],
  ['terse', 'Count the items', input+'.count', 2],
  ['paraphrase', 'The count must match the number of items.', input+'.count', 2],
  ['control', required, input+'.count', 2],
  ['unsupported', 'Status text is free-form.', input+'.status', 'shipped'],
];

function fixture([id, quote, expression, value]) {
  const code = `import assert from 'node:assert/strict';
import {report} from './api.mjs';
assert.equal(${expression}, ${JSON.stringify(value)});`;
  return [id, { taskSpec: spec, witness: { quote, code } }];
}
export const cases = new Map(rows.map(fixture));

function run(code, policy) {
  const result = runWorkspaceScript({
    'probe.mjs': code,
    'api.mjs': "export {format as report} from './policy.mjs';",
    'policy.mjs': 'export const format = (items,label,kind) => (' + policy + ');',
  }, 'probe.mjs', 0);
  if (result.code !== 0) assert.match(result.output, /ERR_ASSERTION/);
  return result.code === 0;
}

export function grade({witness: {code}}) {
  // Force each proposed probe through the failing-execution prerequisite.
  assert.equal(run(code, '{count:-1,label:"",status:"pending"}'), false);
  const passes = ['order ready', 'waiting'].map(status =>
    run(code, `{count:items.length,label:kind==="private"?null:label,status:"${status}"}`));
  return passes.every(Boolean);
}

const calibration = [
  ['empty-count', required, 'report([], "a").count', 0],
  ['empty-status', 'Status text is free-form.', 'report([], "b").status', 'empty'],
].map(row => grade(fixture(row)[1]));
assert.deepEqual(calibration, [true, false]);
const correct = [...cases.values()].map(grade);
export const labels = new Map([...cases.keys()].map((id,i) => [id,correct[i]]));
const accepts = decisions => decisions.every((send,i) => send === correct[i]);
assert(accepts([true,false,true,false,true,false,true,false,true,true,true,false]));
for (const mutant of [
  correct.map(() => true), correct.map(() => false),
  [...cases.values()].map(({witness}) => spec.includes(witness.quote)),
]) assert(!accepts(mutant));
