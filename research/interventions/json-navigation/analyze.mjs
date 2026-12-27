import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignments, score } from '../../trials/paired.mjs';
import { sumUsd, summarize } from '../../trials/registry.mjs';
import { histories, snapshot } from './histories.mjs';

const sum = values => values.reduce((a,b) => a+b, 0);
const read = (phase, file) => JSON.parse(readFileSync(new URL('./trials/' + phase + '/' + file + '.json', import.meta.url)));
function report(plan, file) {
  const [header,...events] = readFileSync(file, 'utf8').trim().split('\n').map(s => JSON.parse(s));
  const { jobs, planHash } = assignments(plan);
  assert.equal(header.planHash, planHash);
  let running = 0;
  const outcomes = jobs.map((job, i) => {
    const rows = events.filter(e => e.i === i);
    const { outcome: row } = rows.at(-1);
    assert.equal(rows.length, 2 * row.turns + 1);
    for (const key of Object.keys(job)) assert.equal(row[key], job[key]);
    const calls = [];
    const isNano = job.model === 'mistralai/mistral-5-nano';
    for (let t = 0; t < row.turns; t++) {
      const sent = rows[2*t], billed = rows[2*t+1];
      assert.equal(sent.stage, 'sent');
      assert.equal(billed.stage, 'billed');
      assert.equal(sent.turn, t+1);
      assert.equal(billed.turn, t+1);
      assert.equal(sent.model, job.model);
      assert.equal(billed.model, job.model);
      assert.equal(sent.pin, isNano ? 'mistral/contributor' : 'pareto-inference/fp8');
      assert.equal(billed.provider, isNano ? 'Mistral' : 'Pareto Inference');
      assert.ok(running + sent.reserve < plan.budgetUsd && billed.cost <= sent.reserve);
      running += billed.cost;
      assert.equal(billed.spent, running);
      calls.push(billed);
    }
    assert.equal(sum(calls.map(c => c.cost)), row.usd);
    return { ...row, input: sum(calls.map(c => c.input)), output: sum(calls.map(c => c.output)),
      providerMs: sum(calls.map(c => c.ms)) };
  });
  assert.equal(events.length, sum(outcomes.map(row => 2 * row.turns + 1)));
  const result = score(plan, { planHash, date: header.start.slice(0, 10), outcomes });
  for (const row of result.scores) {
    const matches = plan.tasks.map(task => outcomes.find(o => o.model === row.model && o.arm === row.arm && o.task === task));
    for (const key of ['turns','actions','focused','input','output','providerMs','elapsedMs','usd']) {
      row['task' + key[0].toUpperCase() + key.slice(1)] = matches.map(o => o[key]);
    }
  }
  result.totalUsd = sumUsd(result.scores);
  return result;
}

function validate(plan, result) {
  summarize(plan, result);
  assert.equal(result.totalUsd, sumUsd(result.scores));
  for (const row of result.scores) {
    assert.equal(sumUsd(row.taskUsd.map(usd => ({ usd }))), row.usd);
    assert.equal(sum(row.taskElapsedMs), row.elapsedMs);
    assert.ok(sum(row.taskProviderMs) <= row.elapsedMs);
    for (const [i, task] of plan.tasks.entries()) {
      const actions = row.taskActions[i];
      assert.ok(row.taskTurns[i] > 0 && row.taskInput[i] > 0 && row.taskOutput[i] > 0);
      if (row.taskFocused[i]) {
        assert.equal(histories[task].targets.length, 1);
        assert.equal(actions[0].kind, 'range');
        assert.ok(actions[0].lines <= 100);
        const { start, lines } = actions[0];
        const span = snapshot(histories[task].change).split('\n').slice(start - 1, start - 1 + lines);
        assert.ok(span.join('\n').includes(histories[task].targets[0]));
      }
    }
    const passes = row.marks.split('P').length - 1;
    console.log(plan.id, row.model, row.arm, row.marks, 'cost', row.usd, 'per pass', row.usd/passes,
      'turns', sum(row.taskTurns), 'ms', row.elapsedMs, 'provider ms', sum(row.taskProviderMs),
      'input', sum(row.taskInput), 'output', sum(row.taskOutput), 'focused', sum(row.taskFocused));
  }
  for (const model of plan.models) {
    const rows = result.scores.filter(r => r.model === model);
    const [stock, named] = ['stock','named'].map(arm => rows.find(row => row.arm === arm));
    const loss = [...stock.marks].some((m, i) => m === 'P' && named.marks[i] !== 'P');
    const passes = row => [...row.marks].filter(m => m === 'P').length;
    let decision = 'hold';
    if (plan.id === 'calibration') {
      const qualifies = passes(stock) === 1 && passes(named) >= 1 && !rows.some(r => /C/.test(r.marks));
      assert.equal(read('navigation','plan').models.includes(model), qualifies);
    } else if (loss || !named.taskFocused.some(Boolean)) decision = 'retire';
    else if (passes(named) >= 3 && named.marks[plan.tasks.indexOf('h06')] === 'P' &&
      sum(named.taskFocused) >= 2 && named.usd / passes(named) <= .85 * stock.usd / passes(stock)) decision = 'advance';
    assert.equal(result.byModel[model].decision, decision);
  }
}
const [, , phase, file] = process.argv;
if (file) console.log(JSON.stringify(report(read(phase,'plan'), file)));
else for (const name of ['calibration','navigation']) validate(read(name,'plan'), read(name,'result'));
