// A model supplies data only. The harness owns paths, handles and execution.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { fixture } from './build-fixtures.mjs';

export const arms = {
  control: 'Use {"rows":[1,3],"field":"setting","value":"new"} to preview a change by 1-based row number. List every selected number, or [] for none.',
  tool: 'Use {"rows":[1,3],"field":"setting","value":"new"} by 1-based row number ([] for none), OR {"select":[{"where":{"env":["test","dev"]},"except":{"ring":["gold"]}}],"field":"setting","value":"new"}. Select unions clauses. Match all keys and any listed exact string per key. Empty where matches all. Optional except excludes matches from its own clause only.',
};

function parse(text, arm, rows) {
  let action;
  try { action = JSON.parse(text); } catch { return null; }
  if (!action || Array.isArray(action) || typeof action !== 'object') return null;
  const keys = Object.keys(action).sort().join(',');
  if (keys === 'apply' && action.apply === true) return action;
  if (keys === 'field,select,value' && arm === 'tool') return action;
  if (keys !== 'field,rows,value' || !Array.isArray(action.rows) ||
      !action.rows.every(n => Number.isInteger(n) && n >= 1 && n <= rows.length)) return null;
  const ids = action.rows.map(n => rows[n - 1].id);
  const clause = ids.length ? { where: { id: ids } } : { where: {}, except: {} };
  return { select: [clause], field: action.field, value: action.value };
}

function run(dir, args) {
  const result = spawnSync(process.env.CASEWORK_BIN || 'casework',
    ['--json', 'edit', 'rows.json', '--plan', 'plan.json', ...args],
    { cwd: dir, timeout: 5000, encoding: 'utf8' });
  if (result.error) throw result.error;
  const data = JSON.parse(result.stdout);
  if (result.status !== 0 && !(result.status === 2 && data.status === 'error')) {
    throw new Error('Casework execution failed');
  }
  return data;
}

export async function build({ task, arm }, reply) {
  const { request, rows } = fixture(task);
  const table = rows.map((r, i) => JSON.stringify([i + 1, ...Object.values(r)]));
  const messages = [{ role: 'user', content: [
    request, 'Preserve all unrelated settings and row order. Return one JSON action only.',
    arms[arm], 'The example is syntax only. Use a string value. After the preview, send {"apply":true} to export the inventory, or submit a replacement preview. You have three turns total. Apply even if no rows change.',
    JSON.stringify(['row', ...Object.keys(rows[0])]), ...table,
  ].join('\n') }];
  const dir = mkdtempSync(join(tmpdir(), 'inventory-'));
  const events = [];
  try {
    writeFileSync(join(dir, 'rows.json'), JSON.stringify(rows));
    let snapshot;
    for (let turn = 1; turn <= 3; turn++) {
      const { text, cutoff } = await reply(messages);
      if (cutoff) return { mark: 'C', events };
      const action = parse(text, arm, rows);
      if (action?.apply && snapshot) {
        const exported = run(dir, ['--snapshot', snapshot, '--output', 'output.json']);
        if (exported.status !== 'exported') throw new Error('Export failed');
        const final = JSON.parse(readFileSync(join(dir, 'output.json'), 'utf8'));
        return { mark: grade(task, final), events: [...events, 'apply'] };
      }
      snapshot = undefined;
      let feedback = 'Invalid action. Submit a preview before applying.';
      if (action?.select) {
        const byRow = Object.hasOwn(JSON.parse(text), 'rows');
        writeFileSync(join(dir, 'plan.json'), JSON.stringify(action));
        const result = run(dir, []);
        if (result.status === 'preview') {
          const { matched, changed, rows: sample, omitted } = result;
          snapshot = result.snapshot;
          events.push(byRow ? 'rows' : 'select');
          feedback = JSON.stringify({ matched, changed, changedRows: sample, omitted });
        } else feedback = result.error;
      }
      if (!snapshot) events.push('invalid');
      messages.push({ role: 'assistant', content: text }, { role: 'user', content:
        feedback + ' Turns left: ' + (3 - turn) + (snapshot ? '. Apply if correct or preview again.' : '') });
    }
    return { mark: 'I', events };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function grade(task, final) {
  return equal(final, fixture(task).expected) ? 'P' : 'F';
}
