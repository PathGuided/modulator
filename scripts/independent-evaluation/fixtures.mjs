// Public development tasks. Only the starting code, local test and prompt go to Pi.
export const guidance = 'Read the existing code and tests before editing. Check each requested behavior, including edge cases. Run the project tests after the last edit and fix any regressions before finishing.';
export const arms = ['p0-stock', 'dev-static', 'p1-rules-only', 'p2-default-pack'];
export const checkIds = ['local', 'acceptance'];

export const fixtures = [
  {
    name: 'delivery',
    prompt: 'Extend select(rows, limit) to return the IDs of pending deliveries, at most once per ID. Rows arrive in arbitrary order. The row with the greatest numeric revision wins for each ID, with later input breaking ties. Emit winners in the input order of the winning rows. Apply limit last, defaulting to all and allowing zero. Preserve the input.',
    base: "export function select(rows) { return rows.filter(r => r.pending).map(r => r.id); }",
    local: "assert.deepEqual(select([{id:'a', revision:1, pending:true}, {id:'b', revision:1, pending:false}]), ['a']);",
    inputs: [
      [[{id:'a',revision:2,pending:true},{id:'b',revision:1,pending:true},{id:'a',revision:3,pending:true}]],
      [[{id:'a',revision:5,pending:false},{id:'a',revision:2,pending:true},{id:'b',revision:1,pending:true}], 1],
      [[{id:'a',revision:1,pending:true},{id:'a',revision:1,pending:false}]],
      [[{id:'a',revision:1,pending:true}], 0],
      [[{id:'b',revision:1,pending:true},{id:'a',revision:1,pending:true}], 1],
    ],
    expected: [['b','a'], ['b'], [], [], ['b']],
    reference: `export function select(rows, limit = rows.length) {
  const latest = new Map();
  for (const r of rows) {
    if (!latest.has(r.id) || latest.get(r.id).revision <= r.revision) latest.set(r.id, r);
  }
  return rows.filter(r => latest.get(r.id) === r && r.pending).slice(0, limit).map(r => r.id);
}`,
    defect: ['<= r.revision', '< r.revision'],
  },
  {
    name: 'balances',
    prompt: 'Extend select(rows, minimum) to aggregate integer amounts by the exact pair of account and currency strings, which may be empty or contain punctuation. Return {account, currency, amount} totals in first appearance order. Omit groups whose absolute total is below the optional nonnegative minimum (default zero). Keep zero totals at zero minimum. Preserve the input.',
    base: 'export function select(rows) { return rows; }',
    local: "const row = {account:'a',currency:'USD',amount:9}; assert.deepEqual(select([row]), [row]);",
    inputs: [
      [[{account:'a:b',currency:'c',amount:1},{account:'a',currency:'b:c',amount:2}]],
      [[{account:'',currency:'',amount:3},{account:'b',currency:'x',amount:-2},{account:'',currency:'',amount:-3}]],
      [[{account:'b',currency:'y',amount:-1},{account:'b',currency:'y',amount:-1},{account:'b',currency:'x',amount:1}], 2],
      [[], 0],
    ],
    expected: [
      [{account:'a:b',currency:'c',amount:1},{account:'a',currency:'b:c',amount:2}],
      [{account:'',currency:'',amount:0},{account:'b',currency:'x',amount:-2}],
      [{account:'b',currency:'y',amount:-2}], [],
    ],
    reference: `export function select(rows, minimum = 0) {
  const groups = new Map();
  for (const {account, currency, amount} of rows) {
    const key = JSON.stringify([account, currency]);
    if (!groups.has(key)) groups.set(key, {account, currency, amount: 0});
    groups.get(key).amount += amount;
  }
  return [...groups.values()].filter(r => Math.abs(r.amount) >= minimum);
}`,
    defect: ['JSON.stringify([account, currency])', "account + ':' + currency"],
  },
];

export function files(task) {
  return {
    'index.mjs': task.base + '\n',
    'local.test.mjs': `import assert from 'node:assert/strict';
import {select} from './index.mjs';
${task.local}
`,
  };
}

export function buildPrompt(task) {
  return task.prompt + ' Edit only index.mjs. Keep this a synchronous, dependency-free ES module with the same named export. Use node --test to run the project tests.';
}
