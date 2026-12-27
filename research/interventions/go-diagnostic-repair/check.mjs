import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { calibration, faults } from './faults.mjs';
import { workspace, read, submit, testReport } from './workspace.mjs';
import { build, investigate, present } from './builder.mjs';

const root = mkdtempSync(join(tmpdir(), 'repair-check-'));
try {
  const clean = workspace(root);
  const reference = read(clean, 'args.go');
  const replace = { file: 'args.go', start: 71, end: 71, text: 'return nil' };
  for (const delta of [{ file: '../args.go' }, { file: 'args_test.go' }, { start: 1 },
    { start: 0 }, { end: 5000 }, { text: '//go:embed *' }, { text: 'import "os"' }]) {
    assert.equal(submit(clean, [{ ...replace, ...delta }]), false);
  }
  assert(!submit(clean, [replace, replace]));
  assert.equal(read(clean, 'args.go'), reference);
  for (const [id, changes] of Object.entries({ ...calibration, ...faults })) {
    const cwd = workspace(root, changes);
    const fixture = testReport(cwd);
    const { lines, preview } = present(fixture.stdout, 'inline');
    const stored = present(fixture.stdout, 'stored');
    const stock = present(fixture.stdout, 'stock');
    assert.deepEqual(stored.lines, lines);
    assert(preview.includes('Observed failure:'));
    assert(!stock.preview.includes('Observed failure:'));
    assert(!stored.preview.includes('Observed failure:'));
    const rerun = investigate(cwd, fixture.failures, lines, 'rerun', {});
    assert(rerun.includes('--- FAIL'));
    const diagnostics = fixture.records.filter(r => fixture.failures.some(f => f.Test === r.Test) &&
      /^\s*\w+_test\.go:\d+:\s*.+/.test(r.Output));
    assert(diagnostics.length);
    const coverage = report => {
      const records = new Set(report.lines.flatMap(line => {
        try { return [JSON.stringify(JSON.parse(line))]; } catch { return []; }
      }));
      return diagnostics.filter(r => records.has(JSON.stringify(r))).length;
    };
    const seen = preview => diagnostics.some(r => preview.includes(r.Test) && preview.includes(r.Output.trim().slice(0, 80)));
    console.log(id, 'diagnostics', diagnostics.length, 'stock', coverage(stock), 'stored', coverage(stored),
      'previews', [stock.preview, stored.preview, preview].map(seen));
    const edits = [...new Set(changes.map(([file]) => file))].flatMap(file => {
      const base = read(clean, file).split('\n');
      const current = read(cwd, file).split('\n');
      assert.equal(current.length, base.length);
      return base.flatMap((text, i) => current[i] === text ? [] :
        [{ file, start: i + 1, end: i + 1, text }]);
    });
    const script = [['search', { path: 'report', literal: 'fail' }],
      ['read', { path: edits[0].file, start: edits[0].start, count: 1 }], ['submit', { edits }]];
    const result = await build(cwd, fixture, 'inline', messages => {
      const [name, args] = script.shift();
      if (name === 'submit') assert(messages.at(-1).content.startsWith(edits[0].start + ' '));
      return { message: { role: 'assistant', tool_calls: [{ id: name, function: { name, arguments: JSON.stringify(args) } }] } };
    });
    assert.deepEqual(result.actions, ['report', 'source', 'submit']);
    assert(submit(cwd, result.edits));
    for (const file of ['args.go', 'command.go']) assert.equal(read(cwd, file), read(clean, file));
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
