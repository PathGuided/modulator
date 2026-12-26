// A model supplies data only. The harness owns paths, handles and execution.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { fixture } from './build-fixtures.mjs';
import { fixture as catalogFixture } from './catalog-fixtures.mjs';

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

function run(dir, args, command = 'edit') {
  const result = spawnSync(process.env.CASEWORK_BIN || 'casework',
    ['--json', command, 'rows.json', ...args],
    { cwd: dir, timeout: 5000, encoding: 'utf8' });
  if (result.error) throw result.error;
  const data = JSON.parse(result.stdout);
  if (result.status !== 0 && !(result.status === 2 && data.status === 'error')) {
    throw new Error('Casework execution failed');
  }
  return data;
}

export const catalogArms = {
  control: 'Start with all rows.',
  tool: 'Start with a column summary. Values may be omitted. It does not show which values occur together.',
};

export const build = (job, reply) => session(job, reply, false);
export const catalogBuild = (job, reply) => session(job, reply, true);

async function session({ task, arm }, reply, catalog) {
  const source = catalog ? catalogFixture : fixture;
  const { request, rows } = source(task);
  const turns = catalog ? 4 : 3;
  const editor = catalog ? 'tool' : arm;
  const table = rows.map((r, i) => JSON.stringify([i + 1, ...Object.values(r)]));
  table.unshift(JSON.stringify(['row', ...Object.keys(rows[0])]));
  const dir = mkdtempSync(join(tmpdir(), 'inventory-'));
  const events = [];
  try {
    writeFileSync(join(dir, 'rows.json'), JSON.stringify(rows));
    let initial = table.join('\n');
    if (catalog && arm === 'tool') {
      const view = run(dir, [], 'columns');
      if (view.status !== 'columns') throw new Error('Cannot summarize inventory');
      initial = JSON.stringify({ rows: view.rows, columns: view.columns, omittedColumns: view.omittedColumns });
    }
    const messages = [{ role: 'user', content: [
      request, 'Preserve all unrelated settings and row order. Return one JSON action only.',
      arms[editor],
      'The example is syntax only. Use a string value. After the preview, send {"apply":true} to export the inventory, or submit a replacement preview. You have ' +
        (catalog ? 'four' : 'three') + ' turns total. Apply even if no rows change.',
      ...(catalog ? [catalogArms[arm], 'Use {"read":true} for all numbered rows if needed, especially for relationships between fields. Reading clears any preview.'] : []),
      initial,
    ].join('\n') }];
    let snapshot;
    for (let turn = 1; turn <= turns; turn++) {
      const { text, cutoff } = await reply(messages);
      if (cutoff) return { mark: 'C', events };
      if (catalog && /^\s*\{\s*"read"\s*:\s*true\s*\}\s*$/.test(text)) {
        snapshot = undefined;
        events.push('read');
        messages.push({ role: 'assistant', content: text }, { role: 'user', content:
          table.join('\n') + '\nTurns left: ' + (turns - turn) });
        continue;
      }
      const action = parse(text, editor, rows);
      if (action?.apply && snapshot) {
        const exported = run(dir, ['--plan', 'plan.json', '--snapshot', snapshot, '--output', 'output.json']);
        if (exported.status !== 'exported') throw new Error('Export failed');
        const final = JSON.parse(readFileSync(join(dir, 'output.json'), 'utf8'));
        return { mark: grade(task, final, source), events: [...events, 'apply'] };
      }
      snapshot = undefined;
      let feedback = 'Invalid action. Submit a preview before applying.';
      if (action?.select) {
        const byRow = Object.hasOwn(JSON.parse(text), 'rows');
        writeFileSync(join(dir, 'plan.json'), JSON.stringify(action));
        const result = run(dir, ['--plan', 'plan.json']);
        if (result.status === 'preview') {
          const { matched, changed, rows: sample, omitted } = result;
          snapshot = result.snapshot;
          events.push(byRow ? 'rows' : 'select');
          feedback = JSON.stringify({ matched, changed, changedRows: sample, omitted });
        } else feedback = result.error;
      }
      if (!snapshot) events.push('invalid');
      messages.push({ role: 'assistant', content: text }, { role: 'user', content:
        feedback + ' Turns left: ' + (turns - turn) + (snapshot ? '. Apply if correct or preview again.' : '') });
    }
    return { mark: 'I', events };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function grade(task, final, source = fixture) {
  return equal(final, source(task).expected) ? 'P' : 'F';
}
