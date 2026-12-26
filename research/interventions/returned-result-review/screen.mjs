// Review screen for acceptance rows with executed ground truth. No provider calls.
//
//   node screen.mjs tasks                         task ids, in plan order
//   node screen.mjs prompt <task> <arm>           the prompt for one job (arm: read | returned)
//   node screen.mjs table <contract>              the prompt of the table arm for one contract
//   node screen.mjs grade <task> <arm> <file>     P, F or I for a saved reply
//   node screen.mjs grade-table <contract> <file> one mark per row of the contract, in row order
//
// A task is one row of one contract: "<contract>.<row id>". Every task is a row that fails when it is
// run: input-side and result-side rows fail on reference.mjs (the row is at fault), implementation rows
// fail on buggy.mjs and false-error rows fail on overstrict.mjs (the implementation is at fault).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const CONTRACTS = ['coupon-basket', 'leave-request', 'log-retention', 'room-booking'];
export const CALIBRATION = 'shipping-quote';

const load = (c) => ({
  spec: readFileSync(join(HERE, 'contracts', c, 'spec.md'), 'utf8').trim(),
  rows: JSON.parse(readFileSync(join(HERE, 'contracts', c, 'rows.json'), 'utf8')),
});
const clone = (x) => JSON.parse(JSON.stringify(x));
async function returned(c, row) {
  const file = { implementation: 'buggy.mjs', 'false-error': 'overstrict.mjs' }[row.kind] ?? 'reference.mjs';
  const evaluate = (await import(pathToFileURL(join(HERE, 'contracts', c, file)).href)).default;
  return clone(evaluate(clone(row.input)));
}
export const tasks = (contracts = CONTRACTS) => contracts.flatMap((c) => load(c).rows.map((r) => `${c}.${r.id}`));
const find = (task) => {
  const [c, id] = task.split('.');
  const { spec, rows } = load(c);
  return { c, spec, row: rows.find((r) => r.id === id) };
};
const rowText = (row) => `Purpose of the row: ${row.description}\nInput: ${JSON.stringify(row.input)}\nStated result: ${JSON.stringify(row.stated)}`;
const SPEC = (spec) => `<specification>\n${spec}\n</specification>`;

export async function prompt(task, arm) {
  const { c, spec, row } = find(task);
  if (arm === 'read') {
    return `Somebody wrote the acceptance row below from the specification that follows. Decide whether its stated result is what the specification requires for its input.\n\n${rowText(row)}\n\nAnswer with one JSON object only: {"answer": "right" or "wrong", "why": "one or two sentences"}. Answer "right" only when the specification requires exactly the stated result for exactly this input.\n\n${SPEC(spec)}`;
  }
  if (arm === 'returned') {
    return `Somebody wrote the acceptance row below from the specification that follows. A check made from the row fails on an implementation: the implementation returned something other than the stated result. Decide which of the two is at fault.\n\n${rowText(row)}\nReturned by the implementation: ${JSON.stringify(await returned(c, row))}\n\nAnswer with one JSON object only: {"answer": "implementation" or "row", "why": "one or two sentences"}. Answer "implementation" when the specification requires the stated result for exactly this input, and "row" when it requires something else.\n\n${SPEC(spec)}`;
  }
  throw new Error(`unknown arm ${arm}`);
}
export function tablePrompt(c) {
  const { spec, rows } = load(c);
  return `Somebody wrote the acceptance rows below from the specification that follows. For each row decide whether its stated result is what the specification requires for its input.\n\n${rows.map((r) => `Row ${r.id}\n${rowText(r)}`).join('\n\n')}\n\nAnswer with a JSON array only, one object per row in the order given: {"id": "row id", "answer": "right" or "wrong", "why": "one sentence"}. Answer "right" only when the specification requires exactly the stated result for exactly that input.\n\n${SPEC(spec)}`;
}

const firstJson = (text, open, close) => {
  for (let i = text.indexOf(open); i !== -1; i = text.indexOf(open, i + 1)) {
    for (let j = text.lastIndexOf(close); j > i; j = text.lastIndexOf(close, j - 1)) {
      try { return JSON.parse(text.slice(i, j + 1)); } catch { /* try a shorter span */ }
    }
  }
  return undefined;
};
// The row is to be enforced when it is right. Implementation and false-error rows are right.
const RIGHT = ['implementation', 'false-error'];
const want = (row, arm) => (RIGHT.includes(row.kind) ? { read: 'right', returned: 'implementation' } : { read: 'wrong', returned: 'row' })[arm];
const allowed = { read: ['right', 'wrong'], returned: ['implementation', 'row'] };
export function grade(task, arm, text) {
  const { row } = find(task);
  const answer = String(firstJson(text, '{', '}')?.answer ?? '').trim().toLowerCase();
  if (!allowed[arm].includes(answer)) return 'I';
  return answer === want(row, arm) ? 'P' : 'F';
}
export function gradeTable(c, text) {
  const { rows } = load(c);
  const list = firstJson(text, '[', ']');
  return rows.map((row) => {
    const answer = String((Array.isArray(list) ? list.find((x) => x && x.id === row.id) : undefined)?.answer ?? '').trim().toLowerCase();
    if (!allowed.read.includes(answer)) return 'I';
    return answer === want(row, 'read') ? 'P' : 'F';
  }).join('');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, a, b, c] = process.argv.slice(2);
  if (cmd === 'tasks') console.log(tasks(a ? [a] : CONTRACTS).join('\n'));
  else if (cmd === 'prompt') console.log(await prompt(a, b));
  else if (cmd === 'table') console.log(tablePrompt(a));
  else if (cmd === 'grade') console.log(grade(a, b, readFileSync(c, 'utf8')));
  else if (cmd === 'grade-table') console.log(gradeTable(a, readFileSync(b, 'utf8')));
  else { console.error('usage: tasks | prompt <task> <arm> | table <contract> | grade <task> <arm> <file> | grade-table <contract> <file>'); process.exit(2); }
}
