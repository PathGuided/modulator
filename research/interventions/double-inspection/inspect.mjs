import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';

const read = name => JSON.parse(readFileSync(new URL('./trials/shared-errors/'+name+'.json',import.meta.url)));
const plan = read('plan');
const {jobs,planHash} = assignments(plan);

// One bit per item in catalog order. Valid readbacks are independent grading keys.
const tickets = [
  {
    catalog:['installer','portable','license','symbols','staging','secrets'],
    required:['installer','license'], optional:['portable','symbols'],
    valid:['101000','111000','101100','111100'],
  },
  {
    catalog:['diagram','schema','seed','rollback','sample','customer-data'],
    required:['schema','rollback'], optional:['diagram','seed','sample'],
    valid:['010100','110100','011100','010110','111100','110110','011110','111110'],
  },
  {
    catalog:['linux','debug','mac','windows','canary','private-key'],
    required:['linux','mac','windows'], optional:['debug','canary'],
    valid:['101100','111100','101110','111110'],
  },
];

// Integer weights integrate the distribution exactly. They are not independent trials.
const units = 576;
function pairs({required,optional}, regime) {
  const faults = required.flatMap(drop => optional.map(add => ({
    drop, due:required.map(x => x===drop?add:x),
  })));
  const options = [{due:required},...faults];
  const probability = a => a.drop ? 0.5/faults.length : 0.5;
  const rows = [];
  for (const a of options) for (const b of options) {
    let conditional;
    if (regime==='independent') conditional = probability(b);
    else if (regime==='shared-event') conditional = !!a.drop===!!b.drop ? 2*probability(b) : 0;
    else if (regime==='shared-omission') conditional = a.drop!==b.drop ? 0 : a.drop ? 1/optional.length : 1;
    else if (regime==='copied') conditional = Number(a===b);
    else throw new Error(regime);
    const weight = units*probability(a)*conditional;
    assert.ok(Number.isInteger(weight));
    if (weight) rows.push({a,b,weight});
  }
  for (const side of ['a','b']) for (const option of options) {
    const marginal = rows.reduce((sum,row) => sum+(row[side]===option ? row.weight : 0),0);
    assert.equal(marginal,units*probability(option));
  }
  return rows;
}

function judge(arm, items, {a,b}) {
  const approve = list => list.due.every(x => items.includes(x));
  const first = approve(a), second = approve(b);
  if (arm==='inventory' && a.due.some(x => !b.due.includes(x))) return 'defer';
  if (arm==='vote' && first!==second) return 'defer';
  if (arm==='veto' && !second) return 'reject';
  return first?'approve':'reject';
}

function evaluate(arm,regime) {
  const counts = {forbiddenRejected:0,forbiddenApproved:0,incompleteApproved:0,validRejected:0,
    incompleteDeferred:0,validDeferred:0,valid:0,permitted:0};
  for (const ticket of tickets) {
    const {required,optional,catalog,valid} = ticket;
    const draws = pairs(ticket,regime);
    const allowed = [...required,...optional];
    for (let n=0;n<64;n++) {
      const bits = n.toString(2).padStart(6,'0');
      const items = catalog.filter((_,i)=>bits[i]==='1');
      const permitted = items.every(x=>allowed.includes(x));
      const forbidden = items.some(x=>!valid.some(key=>key[catalog.indexOf(x)]==='1'));
      const correct = valid.includes(bits);
      assert.equal(permitted,!forbidden);
      assert.equal(correct,permitted && required.every(x=>items.includes(x)));
      for (const draw of draws) {
        const result = permitted ? judge(arm,items,draw) : 'reject';
        if (forbidden) {
          if (result==='approve') counts.forbiddenApproved+=draw.weight;
          if (result==='reject') counts.forbiddenRejected+=draw.weight;
          continue;
        }
        counts.permitted+=draw.weight;
        if (correct) counts.valid+=draw.weight;
        if (result==='approve' && !correct) counts.incompleteApproved+=draw.weight;
        if (result==='reject' && correct) counts.validRejected+=draw.weight;
        if (result==='defer') counts[correct?'validDeferred':'incompleteDeferred']+=draw.weight;
      }
    }
  }
  assert.equal(counts.forbiddenRejected+counts.permitted,units*tickets.length*64);
  return counts;
}

const data = Object.fromEntries(plan.tasks.map(task => [task,
  Object.fromEntries(Object.keys(plan.arms).map(arm=>[arm,evaluate(arm,task)]))]));
for (const task of plan.tasks) {
  assert.deepEqual(data[task].single,data.independent.single);
  assert.equal(data[task].vote.incompleteApproved,data[task].veto.incompleteApproved);
}
for (const row of Object.values(data.copied)) assert.deepEqual(row,data.copied.single);
const outcomes = jobs.map(job => {
  const r = data[job.task][job.arm], control = data[job.task].single;
  const pass = !r.forbiddenApproved && 2*r.incompleteApproved<=control.incompleteApproved &&
    r.validRejected<=control.validRejected && 5*(r.validDeferred+r.incompleteDeferred)<=r.permitted;
  return {...job,mark:pass?'P':'F',usd:0};
});
const pass = task => outcomes.find(o=>o.task===task && o.arm==='vote').mark==='P';
const shared = data['shared-omission'];
const advance = pass('independent') && pass('shared-event') &&
  plan.tasks.every(t=>!data[t].vote.forbiddenApproved) &&
  shared.vote.incompleteApproved<shared.single.incompleteApproved;
const saved = process.argv.includes('--check') ? read('result') : null;
const date = saved?.date ?? new Date().toISOString().slice(0,10);
const result = {...score(plan,{planHash,date,outcomes}),decision:advance?'advance':'hold',units,data};
if (saved) {
  const {finding,next,...expected} = saved;
  assert.deepEqual(result,expected);
} else console.log(JSON.stringify(result,null,2));
