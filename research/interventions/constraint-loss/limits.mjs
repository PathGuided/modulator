// Two post-run counterexamples. Neither enters the registered score.
import assert from 'node:assert/strict';
import {audit} from '../typecheck-repairs/consumer-audit.mjs';
import {project} from './screen.mjs';
import {compare,veto} from './guard.mjs';

const t = project('audio-gain');
const draft = t.input.newText;
const api = 'src/api.ts';

// A deliberate retirement: support only manual settings. All local code
// already uses manual mode, but the public type still accepts automatic mode.
const local = {...t.files,
  'src/client.ts':'import type {Gain} from "./api.js"\nexport const setting: Gain = {mode:"manual", db:0}',
  'src/worker.ts':'import type {Gain} from "./api.js"\nexport const run = (g: Gain) => g.db ?? 0',
};
const retirement = {...t,hidden:{'src/external.ts':[
  'import type {Gain} from "./api.js"',
  'const manual: Gain = {mode:"manual", db:2}',
  '// @ts-expect-error Automatic mode is retired.',
  'const gone: Gain = {mode:"auto"}',
].join('\n')}};
const removal = t.input.oldText;
const rejected = {typeOnly:true,project:true,consumers:false};
assert.deepEqual(audit(retirement,local),rejected);
assert.deepEqual(audit(retirement,{...local,[api]:removal}),{...rejected,consumers:true});
assert.ok(veto(compare(draft,removal),'lost'));

// With the original request unchanged, admitting explicit undefined is
// incorrect even though the property name still occurs on both branches.
const weakened = draft.replace('db?: never','db?: undefined');
assert.deepEqual(audit(t,{...t.files,[api]:weakened}),rejected);
assert.ok(!veto(compare(draft,weakened),'lost'));
console.log('Reproduced one false veto and one missed regression.');
