import { existsSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import * as pilot from './pilot.mjs';

const replicationUrl = new URL('./replication.mjs', import.meta.url);
const replication = existsSync(replicationUrl) ? await import(replicationUrl) : null;

function fixture(id) {
  if (pilot.taskIds.includes(id)) return pilot.fixture(id);
  if (replication?.taskIds.includes(id)) return replication.fixture(id);
  throw new Error('Unknown batch task');
}

export const arms = Object.freeze({
  control: 'Return {"rows":[2,5],"value":"new setting"} with all selected row numbers as integers, in any order. A row number refers to the first column. The same value applies to every selected row.',
  tool: 'Return {"select":[{"where":{"env":["stage","test"]},"except":{"ring":["gold"]}}],"value":"new setting"}. Each clause has a required where map and an optional except map. Map keys are inventory field names (row numbers cannot be used) and values are nonempty arrays of exact strings. Match ALL keys and ANY listed value per key. An empty map matches all rows. Each clause selects matching where rows minus matching except rows. Take the union of all clauses, so exclusions are local to a clause. The same value applies to every selected row.',
});

function armName(arm) {
  const name = Object.keys(arms).find(key => arm === key || arm === arms[key]);
  if (!name) throw new Error('Unknown batch arm');
  return name;
}

export function messages(taskId, arm) {
  const { request, rows, field } = fixture(taskId);
  const keys = Object.keys(rows[0]);
  const table = rows.map((row, i) => JSON.stringify([i + 1, ...keys.map(key => row[key])]));
  const content = [
    request,
    'Apply one batch update to the "' + field + '" column only. Preserve all unrelated settings and rows. Return one JSON object only. Use a string for value. The example below illustrates syntax only.',
    arms[armName(arm)],
    'Columns in order (row number followed by inventory fields)',
    JSON.stringify(['#', ...keys]),
    ...table,
  ].join('\n');
  const chat = [{ role: 'user', content }];
  if (Buffer.byteLength(JSON.stringify(chat)) > 16000) throw new Error('Oversize batch prompt');
  return chat;
}

const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const exact = (obj, keys) => record(obj) && Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj, k));

function validMap(map, row) {
  return record(map) && Object.entries(map).every(([key, options]) =>
    Object.hasOwn(row, key) && Array.isArray(options) && options.length &&
    options.every(value => typeof value === 'string'));
}

function validClause(clause, row) {
  return (exact(clause, ['where']) ||
    (exact(clause, ['where', 'except']) && validMap(clause.except, row))) &&
    validMap(clause.where, row);
}

const matches = (row, map) => Object.entries(map).every(([key, options]) => options.includes(row[key]));

// Parse data only. Expand both representations against the same original snapshot.
export function compile(taskId, rawText, arm) {
  const { rows, field } = fixture(taskId);
  const control = armName(arm) === 'control';
  if (typeof rawText !== 'string') return null;
  let edit;
  try {
    edit = JSON.parse(rawText);
  } catch {
    return null;
  }
  if (!exact(edit, [control ? 'rows' : 'select', 'value']) || typeof edit.value !== 'string') return null;
  let selected;
  if (control) {
    if (!Array.isArray(edit.rows) || !edit.rows.every(n => Number.isInteger(n) && n >= 1 && n <= rows.length)) return null;
    const numbers = new Set(edit.rows);
    selected = (_, i) => numbers.has(i + 1);
  } else {
    if (!Array.isArray(edit.select) || !edit.select.every(clause => validClause(clause, rows[0]))) return null;
    selected = row => edit.select.some(({ where, except }) =>
      matches(row, where) && (!except || !matches(row, except)));
  }
  return rows.map((row, i) => selected(row, i) ? { ...row, [field]: edit.value } : row);
}

export function grade(taskId, compiled) {
  if (compiled === null) return 'I';
  const { rows, targets, field, value } = fixture(taskId);
  const expected = structuredClone(rows);
  for (const n of targets) expected[n - 1][field] = value;
  return isDeepStrictEqual(compiled, expected) ? 'P' : 'F';
}
