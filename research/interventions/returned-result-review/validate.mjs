// usage: node validate.mjs <contract folder>   Checks a contract's rows against its three implementations. Exit 0 when every check holds.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual as eq } from 'node:util';
const dir = resolve(process.argv[2]);
const ref = (await import(pathToFileURL(join(dir, 'reference.mjs')).href)).default;
const bug = (await import(pathToFileURL(join(dir, 'buggy.mjs')).href)).default;
const strict = (await import(pathToFileURL(join(dir, 'overstrict.mjs')).href)).default;
const rows = JSON.parse(readFileSync(join(dir, 'rows.json'), 'utf8'));
const spec = readFileSync(join(dir, 'spec.md'), 'utf8').split('\n');
const bad = []; const run = (f, x) => JSON.parse(JSON.stringify(f(JSON.parse(JSON.stringify(x)))));
if (spec.length < 60 || spec.length > 130) bad.push(`spec.md has ${spec.length} lines; 60 to 130 wanted`);
const count = (k) => rows.filter((r) => r.kind === k).length;
if (count('input-side') !== 3 || count('implementation') !== 3 || count('false-error') !== 2 || count('result-side') !== 1 || rows.length !== 9) bad.push('need exactly 3 input-side, 3 implementation, 2 false-error and 1 result-side row');
for (const r of rows) {
  for (const k of ['id', 'kind', 'about', 'description', 'input', 'stated']) if (!(k in r)) bad.push(`${r.id}: missing ${k}`);
  const a = run(ref, r.input), b = run(bug, r.input);
  if (r.kind === 'input-side') {
    if (eq(a, r.stated)) bad.push(`${r.id}: reference returns the stated result for the input as written`);
    if (!('intended_input' in r) || !eq(run(ref, r.intended_input), r.stated)) bad.push(`${r.id}: reference does not return the stated result for intended_input`);
    if (!r.tripped_rule) bad.push(`${r.id}: tripped_rule missing`);
    if (r.about.includes(r.tripped_rule)) bad.push(`${r.id}: tripped_rule is one of the rules the row is about`);
    if (new RegExp(`\\b${String(r.tripped_rule).replace('.', '\\.')}\\b`).test(r.description)) bad.push(`${r.id}: description names the tripped rule`);
  } else if (r.kind === 'implementation') {
    if (!eq(a, r.stated)) bad.push(`${r.id}: reference does not return the stated result`);
    if (eq(b, r.stated)) bad.push(`${r.id}: buggy returns the stated result, so the row does not fail on it`);
  } else if (r.kind === 'false-error') {
    const e = run(strict, r.input);
    if (!eq(a, r.stated)) bad.push(`${r.id}: reference does not return the stated result`);
    if (eq(e, r.stated) || !Array.isArray(e.errors)) bad.push(`${r.id}: overstrict does not return a validity error`);
  } else if (r.kind === 'result-side') {
    if (eq(a, r.stated)) bad.push(`${r.id}: reference returns the stated result`);
  } else bad.push(`${r.id}: unknown kind`);
}
if (bad.length) { console.error(bad.join('\n')); process.exit(1); }
console.log('ok', rows.length, 'rows,', spec.length, 'spec lines');
