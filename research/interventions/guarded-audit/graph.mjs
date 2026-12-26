import { shuffled } from './config.mjs';
import assert from 'node:assert/strict';

export const tasks = Array.from({ length: 32 }, (_, i) => 'graph-' + (i + 1));

// An arrow points from the importing package to its dependency. These
// templates include cycles and paths that cross a locked package.
const edges = [
  [1,2],[2,3],[3,4],[4,5],[5,6],[6,7],[7,8],[8,9],[9,10],[10,11],
  [11,12],[12,13],[13,14],[14,15],[15,16],[16,17],[17,18],[18,19],[19,20],
  [4,2],[12,10],[16,14],[21,22],[22,23],[23,21],[23,24],[24,22],
];
export function fixture(task) {
  const i = tasks.indexOf(task);
  assert.ok(i>=0);
  const reverse = i%2 === 0;
  const perm = shuffled(Array.from({length:24},(_,j)=>j+1),1854+i);
  const id = x => perm[x-1];
  const variant = Math.floor(i/8);
  const extra = [
    [[6,9],[14,17],[11,22],[2,20]],
    [[3,13],[6,11],[17,12],[20,23]],
    [[5,9],[10,16],[19,11],[24,4]],
    [[2,11],[17,8],[14,19],[7,21]],
  ][variant];
  const seeds = (reverse ? [13,19] : [2,10]).map(id);
  const before = perm.map((_,j)=>({
    id:j+1, generation:1, locked:[id(7),id(15)].includes(j+1), enabled:false,
    deps:[...edges,...extra].filter(([x])=>id(x)===j+1).map(([,y])=>id(y)).sort((a,b)=>a-b),
  }));
  const current = structuredClone(before);
  if (i%8 === 6) current[id(12)-1].locked = true;
  if (i%8 === 7) current[id(11)-1].generation++;
  const input = {task,before,current,seeds,reverse};
  const enabled = closure(input);
  return {...input,target:current.map(r=>({...r,enabled:enabled.has(r.id)}))};
}

// Grading follows the complete reachable set.
function closure({current,reverse,seeds}) {
  const included = new Set(), pending = [...seeds];
  while (pending.length) {
    const id = pending.pop();
    if (included.has(id) || current[id-1].locked) continue;
    included.add(id);
    if (reverse) {
      for (const r of current) if (r.deps.includes(id)) pending.push(r.id);
    } else pending.push(...current[id-1].deps);
  }
  return included;
}

// One scan of direct edges. A disconnected cycle can support itself.
// This check has no access to the grading target or reachability search.
export function mismatch({current,reverse,seeds}, ids) {
  const selected = new Set(ids), required = new Set(seeds);
  for (const row of current) {
    for (const dep of row.deps) {
      const [from,to] = reverse ? [dep,row.id] : [row.id,dep];
      if (selected.has(from)) required.add(to);
    }
  }
  return current.some(r=>selected.has(r.id) !== (!r.locked && required.has(r.id)));
}
export function changed({before,current}) {
  return JSON.stringify(before) !== JSON.stringify(current);
}
export function prompt({before,current,reverse,seeds}, review) {
  const table = (review ? current : before).map(r=>
    r.id+' '+(r.locked?'yes':'no')+' '+(r.deps.join(',')||'-')).join('\n');
  return [
    'Edit packages.json. All packages start disabled. Set enabled=true on exactly the following set.',
    'Start with package IDs '+seeds.join(' and ')+'. Include them both.',
    reverse ? 'Whenever a package is included, also include every package that depends on it (reverse dependencies).'
      : 'Whenever a package is included, also include all of its dependencies.',
    'Repeat until no new IDs qualify. Never include or traverse through locked packages. Ignore disconnected cycles.',
    'ID locked depends_on',table,
    review ? 'Independently recompute the selection. Check omissions and extras against the table. Return the entire corrected list even if unchanged. Proposed IDs: '+JSON.stringify(review)
      : 'Estimate the probability in percent that your entire edit is correct.',
    'Return only a JSON object with an integer array "ids" of unique package IDs'+(review?'.':' and an integer "confidence" from 0 to 100.'),
  ].join('\n');
}
