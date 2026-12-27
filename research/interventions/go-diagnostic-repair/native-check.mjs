import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { calibration } from './faults.mjs';
import { workspace, testReport, read } from './workspace.mjs';
import { createReader, nativeBuild } from './native-read.mjs';
import { present, investigate } from './builder.mjs';

const root = mkdtempSync(join(tmpdir(), 'pi-contract-'));
const call = (path, offset = 5, limit = 2) => ({
  id: 'read', type: 'function', function: { name: 'read', arguments: JSON.stringify({ path, offset, limit }) },
});
try {
  for (const [task, changes] of Object.entries(calibration)) {
    const cwd = workspace(root, changes);
    const fixture = testReport(cwd);
    for (const arm of ['stock', 'inline']) {
      const { artifact, preview, inspect } = createReader(cwd, fixture, arm);
      const { lines } = present(fixture.stdout, arm);
      assert(preview.includes('read(path, offset, limit)'));
      assert.equal(investigate(cwd, fixture.failures, lines, 'read', { path: artifact, offset: 5, limit: 2 }), null);
      for (const path of [artifact, 'report', 'args.go']) {
        const raw = path === 'args.go' ? read(cwd, path).split('\n') : lines;
        const { content } = await inspect(call(path));
        assert.deepEqual(content.split('\n').slice(0, 2), ['5 ' + raw[4], '6 ' + raw[5]]);
      }
      for (const path of ['../args.go', '/etc/hosts', artifact + '/..', 'go.mod', null]) {
        assert.equal((await inspect(call(path))).error, 'path');
      }
      assert.equal((await inspect(call(artifact, 0))).error, 'range');
      assert.equal((await inspect(call(artifact, lines.length + 20))).error, 'execution');
      const ignored = call(artifact);
      ignored.function.arguments = JSON.stringify({ path: artifact, start: 5, count: 2 });
      const first = await inspect(ignored);
      assert(first.ignored && first.content.startsWith('1 ' + lines[0]));
      const bad = { message: { role: 'assistant', tool_calls: [call('x'), call('y'), call('z')] } };
      const good = { message: { role: 'assistant', tool_calls: [call(artifact)] } };
      const mixed = { message: { role: 'assistant', tool_calls: [call('x'), call(artifact)] } };
      const script = [bad, bad, mixed, good, bad, bad, bad];
      const result = await nativeBuild(cwd, fixture, arm, () => script.shift());
      assert.equal(result.mark, 'I');
      assert.equal(script.length, 0);
      assert.equal(result.telemetry.rejected.path, 16);
      assert.equal(result.telemetry.invalidBatches, 5);
      assert.equal(result.telemetry.triple, 5);
      console.log(task, arm, 'advertised read and retry controls passed');
    }
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
