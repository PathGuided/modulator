import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { analyze, needsReview } from '../conservation-checks/analyze.mjs';
import { alarms, fixture as migration, target, tasks } from '../conservation-checks/shards.mjs';
import { report } from '../selection-menu/report.mjs';
import { assess, fixture as inventory, taskIds } from '../selection-menu/screen.mjs';
import { sumUsd } from '../../trials/registry.mjs';

const read = path => JSON.parse(readFileSync(new URL(path+'.json',import.meta.url)));
const shardPath = '../conservation-checks/trials/shards/';
const menuPath = '../selection-menu/trials/pilot/';
const shardLog = read(shardPath+'observations');
const menuLog = read(menuPath+'charges');
const shards = analyze(shardLog);
const menu = report(menuLog);
for (const [path,card] of [[shardPath,shards.card],[menuPath,menu.card]]) {
  const saved = read(path+'result');
  for (const key of Object.keys(card)) assert.deepEqual(card[key],saved[key]);
}

function* shardFaults(task) {
  const example = migration(task);
  const groups = example.rows.map(r => r.jobs);
  const base = target(example);
  const service = id => groups.findIndex(g => g.includes(id));
  const flagged = lists => needsReview('conserve',task,alarms(groups,lists));
  assert.ok(!flagged(base));
  // Delete each job once and transpose each unordered cross-shard pair once.
  for (const [i,list] of base.entries()) {
    for (const [p,id] of list.entries()) {
      const deletion = structuredClone(base);
      deletion[i].splice(p,1);
      yield ['deletion',flagged(deletion)];
      for (let j=i+1; j<base.length; j++) {
        for (const [q,other] of base[j].entries()) {
          const moved = structuredClone(base);
          moved[i][p] = other;
          moved[j][q] = id;
          const kind = service(id) === service(other) ? 'sameService' : 'differentServices';
          yield [kind,flagged(moved)];
        }
      }
    }
  }
}

function* menuFaults(task) {
  const {rows,expected} = inventory(task);
  for (const {id,hold} of rows) {
    const remove = expected.includes(id);
    const ids = remove ? expected.filter(n => n !== id) : [...expected,id];
    const verdict = assess(task,'control',JSON.stringify(ids));
    assert.equal(verdict.mark,'F');
    yield [remove ? 'deletion' : hold ? 'protectedAddition' : 'writableAddition', verdict.blocked];
  }
}

function inject(ids, faults) {
  const byKind = {};
  let total = 0, flagged = 0;
  for (const task of ids) {
    for (const [kind,hit] of faults(task)) {
      const row = byKind[kind] ??= {total:0, flagged:0};
      row.total++;
      total++;
      if (hit) { row.flagged++; flagged++; }
    }
  }
  return {tickets:ids.length,total,flagged,byKind};
}

function compare(ids, rows, faults) {
  const observed = {};
  const affected = new Set();
  for (const {model,task,arm,mark,flagged} of rows) {
    const r = observed[model] ??= {correct:0,falseAlarms:0,wrong:[],detected:0,cutoffs:0};
    if (mark === 'C') { r.cutoffs++; continue; }
    assert.ok(['P','F'].includes(mark));
    assert.equal(typeof flagged,'boolean');
    if (mark === 'P') {
      r.correct++;
      if (flagged) r.falseAlarms++;
    } else {
      r.wrong.push({task,arm});
      affected.add(task);
      if (flagged) r.detected++;
    }
  }
  // A ticket contributes one mutation set even when several models missed it.
  return {observed,all:inject(ids,faults),affected:inject([...affected],faults)};
}

const result = {
  migrations: {
    sourceCalls:shards.calls, sourceUsd:shards.usd,
    ...compare(tasks,shardLog.rows.map(({model,task,initial}) =>
      ({model,task,arm:'initial',mark:initial.mark,flagged:needsReview('conserve',task,initial)})),shardFaults),
  },
  selections: {
    sourceCalls:menuLog.outcomes.length, sourceUsd:sumUsd(menuLog.outcomes),
    ...compare(taskIds,menuLog.outcomes.map(r => ({...r,flagged:r.blocked})),menuFaults),
  },
};
if (process.argv.includes('--check')) assert.deepEqual(result,read('./trials/fault-mix/evidence'));
console.log(JSON.stringify(result,null,2));
