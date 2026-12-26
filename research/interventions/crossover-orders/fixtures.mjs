import { readFileSync } from 'node:fs';
import { DEFAULT_BUDGETS } from '../../../src/contracts/index.mjs';
import { resolveStartCandidates, resolveToolCallCandidates, resolveToolResultCandidates } from '../../../src/core/conflicts.mjs';
import { createSessionState } from '../../../src/core/state.mjs';

function candidate(pack_layer, rule) {
  return {
    action_type: 'tell', proposed_bytes: Buffer.byteLength(rule.do.tell),
    resolvedRule: { pack_layer, rule },
  };
}
const id = c => c.resolvedRule.rule.id;
const sameLength = (a,b) => a.proposed_bytes === b.proposed_bytes;
const sameLayer = (a,b) => a.resolvedRule.pack_layer === b.resolvedRule.pack_layer;
const family = c => id(c).split('-')[0];
const skipAfter = (n, predicate) => xs =>
  xs.filter((item,i) => i < n || !predicate(xs[i-n], item));

const controls = {
  current: xs => xs,
  reversed: xs => xs.toReversed(),
};

export function start() {
  const rows = [
    ['team','project-owner','Read scope'],
    ['stack','build-entry','Read build'],
    ['stack','lint-source','Read lint notes'],
    ['universal','build-brief','Check documents first'],
    ['universal','system-info','Read environment'],
    ['universal','style-guide','Review style'],
  ];
  return {
    inputs: rows.map(([layer,key,tell]) => candidate(layer, {id:key, do:{tell}, when:{event:'start'}})),
    resolve: resolveStartCandidates, event:{turn:0},
    budgets: {...DEFAULT_BUDGETS, start:{...DEFAULT_BUDGETS.start,max_messages:2}},
    expected: ['project-owner','build-entry'],
    controls,
    faults: {
      'lose-head': xs => xs.slice(1),
      'clip-tail': xs => xs.slice(0,-1),
      'cap-before-sort': xs => xs.slice(0,2),
      'merge-layer': skipAfter(1,sameLayer),
      'merge-family': skipAfter(1,(a,b) => family(a) === family(b)),
      'merge-size': skipAfter(1,sameLength),
      'reuse-two-buffers': skipAfter(2,sameLength),
      'reuse-three-buffers': skipAfter(3,sameLength),
    },
  };
}

function bundled(path, key) {
  const url = new URL('../../../packs/'+path+'/pack.json',import.meta.url);
  const pack = JSON.parse(readFileSync(url));
  return candidate(pack.layer,pack.rules.find(r=>r.id===key));
}

export function edit() {
  const rule = c => c.resolvedRule.rule;
  const expects = c => Boolean(rule(c).expect);
  const reads = c => rule(c).when.tool.includes('read');
  const targeted = c => rule(c).when.tool.length===1 && !expects(c);
  const stack = c => c.resolvedRule.pack_layer==='stack';
  return {
    inputs: [
      bundled('stack/nextjs','nextjs-api-reference'),
      bundled('stack/nextjs','next-client-server'),
      bundled('stack/typescript-node','ts-typecheck-before-finish'),
      bundled('stack/typescript-node','typescript-safety'),
      bundled('universal','edit-mismatch'),
      candidate('team',{id:'z-team',when:{event:'tool_result',tool:['edit']},do:{tell:'Keep currency amounts in cents.'}}),
    ],
    resolve:resolveToolResultCandidates, event:{turn:1,tool:'edit'}, budgets:DEFAULT_BUDGETS,
    expected:['z-team','next-client-server'],
    controls,
    faults: {
      'skip-unlimited-first': xs => rule(xs[0]).limit ? xs : xs.slice(1),
      'cache-last-stack': xs => stack(xs.at(-1)) ? xs.slice(0,-1) : xs,
      'collapse-targets': skipAfter(1,(a,b)=>targeted(a)&&targeted(b)),
      'carry-cooldown': skipAfter(1,a=>rule(a).limit?.cooldown_turns>0),
      'carry-obligation': skipAfter(1,expects),
      'read-before-edit': skipAfter(1,(a,b)=>reads(a)&&targeted(b)),
      'stale-obligation-slot': skipAfter(2,expects),
      'stale-read-slot': skipAfter(3,(a,b)=>reads(a)&&targeted(b)),
    },
  };
}

// The mutation happens before the real resolver. Only ordered selected IDs enter the oracle.
export function selected(fixture, transform, order) {
  const candidates = transform(order.map(i=>fixture.inputs[i]));
  const result = fixture.resolve({
    candidates,session:createSessionState('crossover'),event:fixture.event,budgets:fixture.budgets,
  });
  return result.filter(r=>r.status==='selected').map(r=>id(r.candidate));
}

export function call() {
  // Only fields used by the tool-call resolver and the simulated adapter.
  const action = (pack_layer, action_type, id) => ({
    action_type, proposed_bytes: 16, resolvedRule: {pack_layer, rule: {id}},
  });
  const refuses = c => c.action_type === 'refuse';
  const changes = c => c.action_type === 'change';
  const tells = c => c.action_type === 'tell';
  return {
    inputs: [
      action('team', 'refuse', 'require-ticket'),
      action('stack', 'refuse', 'require-check'),
      action('team', 'change', 'normalize-path'),
      action('universal', 'change', 'quote-path'),
      action('stack', 'tell', 'check-location'),
      action('universal', 'tell', 'check-name'),
    ],
    resolve: resolveToolCallCandidates, event: {turn: 2, tool: 'write'}, budgets: DEFAULT_BUDGETS,
    expected: ['require-ticket'],
    controls,
    faults: {
      'skip-first-refusal': xs => refuses(xs[0]) ? xs.slice(1) : xs,
      'skip-final-refusal': xs => refuses(xs.at(-1)) ? xs.slice(0,-1) : xs,
      'first-refusal-sticks': skipAfter(1, (a,b) => refuses(a) && refuses(b)),
      'change-locks-layer': skipAfter(1, (a,b) => changes(a) && sameLayer(a,b)),
      'stale-refusal': skipAfter(2, (a,b) => refuses(a) && refuses(b)),
      'stale-change': skipAfter(2, (a,b) => changes(a) && sameLayer(a,b)),
      'stale-advice': skipAfter(3, (a,b) => tells(a) && refuses(b)),
      'change-then-tell': xs => xs.filter((c,i) =>
        i < 2 || !(changes(xs[i-2]) && tells(xs[i-1]) && refuses(c))),
    },
  };
}
