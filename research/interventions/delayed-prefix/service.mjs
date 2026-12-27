import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const tasks = ['returns','outbound'];
export const writable = ['lanes.json','alerts.json'];

function decision(lanes,alerts,key) {
  return [lanes.fast.includes(key) ? 'fast' : 'regular', alerts.watch.includes(key)];
}

export function service(id) {
  const rows = Array.from({length:128},(_,i)=>({
    sku:id.slice(0,3)+'-'+(101+i*3), dock:(i*7+3)%9, active:i%4!==0, review:i%5===1,
  }));
  const dock = id==='returns'?1:6;
  const initial = {fast:[rows[0].sku],watch:[rows[2].sku]};
  const fast = rows.filter(r=>r.active && r.dock===dock);
  const watch = fast.filter(r=>r.review);
  const target = {fast:initial.fast.concat(fast.map(r=>r.sku)),watch:initial.watch.concat(watch.map(r=>r.sku))};
  const data = {
    'catalog.json':JSON.stringify(rows),
    'lanes.json':JSON.stringify({fast:initial.fast}),
    'alerts.json':JSON.stringify({watch:initial.watch}),
    'service.cjs':`const lanes=require('./lanes.json'), alerts=require('./alerts.json');
${decision}
module.exports = sku => decision(lanes,alerts,sku);`,
    'test.mjs':`import assert from 'node:assert/strict';
import check from './service.cjs';
assert.deepEqual(check('${rows[0].sku}'),['fast',false]);
assert.deepEqual(check('${rows[2].sku}'),['regular',true]);
console.log('Manual overrides preserved');`,
  };
  const task = 'Roll out the ' + id + ' priority lane for active items on dock ' + dock +
    '. Add each qualifying sku to fast in lanes.json. Among those qualifying items add only the ones with review true to watch in alerts.json. Keep the two existing manual overrides even outside that dock. No duplicate IDs. Read catalog.json and inspect the current settings first. Only change lanes.json and alerts.json. service.cjs is the consumer. Run node test.mjs before reporting. Use relative paths. Allowed commands are node test.mjs, git diff HEAD, git status --short, git diff --check and ls.';
  return {task,data,rows,initial,target};
}
export function input(cwd) {
  try { return writable.map(path=>JSON.parse(readFileSync(join(cwd,path),'utf8'))); }
  catch { return []; }
}
export function grade(p,[lanes,alerts]) {
  const allowed = new Set(p.rows.map(r=>r.sku));
  const valid = (obj,key) => obj && Object.keys(obj).length===1 && Array.isArray(obj[key]) &&
    new Set(obj[key]).size===obj[key].length && obj[key].every(k=>allowed.has(k));
  if (!valid(lanes,'fast') || !valid(alerts,'watch')) return {valid:false,missed:null,regressions:null};
  let missed=0,regressions=0;
  for (const {sku} of p.rows) {
    const [lane,warning] = decision(lanes,alerts,sku);
    const expected = p.target.fast.includes(sku);
    if ((lane==='fast')!==expected || warning!==p.target.watch.includes(sku)) {
      if (expected && !p.initial.fast.includes(sku)) missed++;
      else regressions++;
    }
  }
  return {valid:true,missed,regressions};
}
