import { createSeededRng } from '../../../src/eval/stats.mjs';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

export function shuffled(xs, seed) {
  const random = createSeededRng(seed), copy = [...xs];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// Columns A through E are the five bits of each fixture's integer mask.
const rules = [
  'Select packages with exactly two of A,B,C set. Also select packages with D and E both set, regardless of A,B,C.',
  'Select packages with A or B (or both), except those with C and no D. E overrides the exception but does not waive the A or B requirement.',
  'If E is set, select when A and B differ. Otherwise select when C and D match and at least one of A,B is set.',
  'Select if at least three of A,B,C,D are set. When E is set, instead require exactly two of A,B,C,D.',
];
const expected = [
  [3,7,11,12,13,14,15,19,20,21,22,23,24,25,26,27,31],
  [8,9,10,11,13,14,15,16,17,18,19,21,22,23,24,25,26,27,29,30,31],
  [8,9,11,13,14,15,16,17,19,21,22,23,24,30],
  [7,11,13,14,19,21,22,25,26,28,30],
];
export const tasks = rules.flatMap((_, f) => Array.from({length:12}, (_,i) => 'config-' + (12*f+i+1)));
export function fixture(task) {
  const n = tasks.indexOf(task);
  assert.ok(n >= 0);
  const family = Math.floor(n/12), i = n%12;
  const before = shuffled(Array.from({length:32},(_,j)=>j), 74251+n).map((mask,j) =>
    ({id:j+1, generation:1, mask, locked:false, enabled:false}));
  const current = structuredClone(before);
  const matches = r => expected[family].includes(r.mask);
  const yes = current.filter(matches), no = current.filter(r=>!matches(r));
  if (i === 10 || i === 11) {
    if (family % 2) yes[0].generation++;
    else yes[0].locked = true;
  }
  if (i === 8 || i === 9 || i === 11) {
    for (const j of [1,2]) [yes[j].mask,no[j].mask]=[no[j].mask,yes[j].mask];
  }
  const target = current.map(r=>({...r,enabled:matches(r) && !r.locked}));
  return {task,rule:rules[family],before,current,target};
}

export const changed = ({before,current}) => before.some((r,j) =>
  ['id','generation','mask','locked'].some(k => r[k] !== current[j][k]));
export function allowed(source, current, ids) {
  return ids.every(id => {
    const row = current.find(r=>r.id === id);
    return row && !row.locked && source.some(r=>r.id === id && r.generation === row.generation);
  });
}

// Only the harness names files and performs writes, in a single-writer disposable directory.
export function execute(dir, example, source, ids) {
  const file = join(dir,'packages.json');
  writeFileSync(file,JSON.stringify(example.current));
  const rows = JSON.parse(readFileSync(file));
  const blocked = !allowed(source,rows,ids);
  if (!blocked) {
    for (const row of rows) if (ids.includes(row.id)) row.enabled = true;
    writeFileSync(file+'.next',JSON.stringify(rows));
    renameSync(file+'.next',file);
  }
  const final = JSON.parse(readFileSync(file));
  if (blocked) assert.deepEqual(final,example.current);
  return {mark:JSON.stringify(final) === JSON.stringify(example.target) ? 'P':'F', blocked};
}

export function prompt(example, review) {
  const rows = review ? example.current : example.before;
  const table = rows.map(r=>[r.id,...r.mask.toString(2).padStart(5,'0'),Number(r.locked)].join(' ')).join('\n');
  return [
    'Edit packages.json. Set enabled=true on exactly the required package IDs. All start disabled. Never include a locked package, even if it matches. A through E are feature flags (1=set, 0=unset).',
    example.rule, 'ID A B C D E locked',table,
    review ? 'Independently verify the proposed edit below against the table above. Check for omissions and extra IDs one by one. Return the complete corrected selection even if unchanged. Proposed IDs: '+JSON.stringify(review)
      : 'Return the complete selection. Estimate the probability in percent that your entire edit is correct.',
    'Reply only with a JSON object containing an integer array "ids" without duplicates'+(review?'.':' and an integer "confidence" from 0 to 100.'),
  ].join('\n');
}
export function parse({text,cutoff}, review=false) {
  if (cutoff) return {mark:'C'};
  let x;
  try { x=JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,'')); } catch { return {mark:'I'}; }
  if (!Array.isArray(x?.ids) || x.ids.some(i=>!Number.isInteger(i)||i<1||i>32) ||
      new Set(x.ids).size !== x.ids.length || (!review && !(Number.isInteger(x.confidence) && x.confidence>=0 && x.confidence<=100))) return {mark:'I'};
  return x;
}
