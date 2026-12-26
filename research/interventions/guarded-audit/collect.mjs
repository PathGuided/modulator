// Provider-independent reconstruction of the collection protocol. Supply one
// isolated directory per worker. The caller owns scheduling and the spend cap.
import assert from 'node:assert/strict';
import { assignments } from '../../trials/paired.mjs';
import { design } from './analyze.mjs';
import * as config from './config.mjs';
import * as graph from './graph.mjs';

export function schedule(id) {
  const {plan,injected} = design(id);
  const {jobs,planHash} = assignments(plan);
  const full = jobs.filter(j=>j.arm==='full');
  return {
    planHash,
    jobs:[...full,...full.filter(j=>injected.includes(j.task)).map(j=>({...j,probe:true}))],
  };
}

// reply receives one fresh user message and returns text, cutoff and call.
// call contains the verified model, provider, input/output counts, ms and USD.
export async function collect(id, {task,model,probe=false}, dir, reply) {
  const api = id === 'config' ? config : graph;
  const example = api.fixture(task);
  const row = {model,task,probe,calls:[]};
  async function ask(candidate) {
    const response = await reply(model,api.prompt(example,candidate));
    row.calls.push(response.call);
    const result = config.parse(response,candidate !== undefined);
    if (result.ids?.some(n=>n>example.before.length)) return {mark:'I'};
    return result;
  }
  let proposal;
  if (probe) {
    assert.equal(id,'config');
    proposal = {ids:example.target.filter(r=>r.enabled).map(r=>r.id).slice(1)};
  } else proposal = await ask();
  if (!Array.isArray(proposal.ids)) return {...row,initial:{mark:proposal.mark}};
  if (!probe) row.confidence = proposal.confidence;
  if (id==='graph') {
    const {current,seeds,reverse} = example;
    row.mismatch = graph.mismatch({current,seeds,reverse},proposal.ids);
  }
  row.initial = config.execute(dir,example,example.before,proposal.ids);
  const revised = await ask(proposal.ids);
  row.review = Array.isArray(revised.ids)
    ? config.execute(dir,example,example.current,revised.ids)
    : {mark:revised.mark};
  return row;
}
