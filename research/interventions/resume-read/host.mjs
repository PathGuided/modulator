import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runSession } from '../../../src/harness/session.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { readSession } from '../../../src/harness/saved-session.mjs';
import { temporary } from '../stream-buffer/matrix.mjs';

const native = await openPiFileTools();
export const path = 'service.json';
export const call = (id, name, args) => ({ type: 'toolCall', id, name, arguments: args });
export const step = (...content) => ({
  role: 'assistant', content, stopReason: 'toolUse', timestamp: 1,
  usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } },
});
export async function checkout(task, resume) {
  return temporary(async root => {
    const cwd = join(root, 'project');
    mkdirSync(cwd);
    const git = (...args) => execFileSync('git', args, { cwd, stdio: 'pipe' });
    git('init', '-q', '-b', 'main');
    const files = { [path]: task.before, 'adapter.mjs': "import config from './service.json' with { type: 'json' };\nexport const mode = config.mode;\n",
      'backup.json': '{"mode":"safe"}\n' };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(cwd, name), text);
    git('add', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-qm', 'Save starting service settings');
    const base = { role: 'build', mode: 'active', model: 'offline/scripted', cwd, minutes: Infinity,
      task: task.request, stateDir: join(root, 'state'), signal: new AbortController().signal,
      createFileTools: native, spend: { usd: 0, limit: 1 }, maxTurns: 1 };
    const initial = join(root, 'first');
    const first = await runSession({ ...base, runDir: initial, complete: async () => step(
      call('source', 'read', { path: 'adapter.mjs' }),
      call('settings', 'read', { path, ...task.range }),
      call('backup', 'read', { path: 'backup.json' }),
    ) });
    assert.equal(first.outcome, 'turn-limit');
    const saved = readSession(join(initial, 'session.json'), ['bash', 'read', 'edit', 'write']);
    const runDir = join(root, 'continued');
    writeFileSync(join(cwd, path), task.current);
    return resume({ ...base, runDir, saved }, files, root);
  });
}

export async function apply(task, guard) {
  return checkout(task, async (base, files) => {
    const { cwd, runDir, saved } = base;
    let blocked;
    const createFileTools = dir => native(dir).map(tool => tool.declaration.name !== 'write' ? tool :
      { ...tool, execute(id, input, signal) {
        assert.equal(input.path, path);
        const current = readFileSync(join(cwd, path), 'utf8');
        blocked = guard(saved.messages, input.path, current, input.content);
        if (blocked) throw Error('File changed since the earlier read. Reread it before replacing it.');
        return tool.execute(id, input, signal);
      } });
    const result = await runSession({ ...base, createFileTools,
      complete: async () => step(call('replace', 'write', { path, content: task.proposal })) });
    assert.equal(result.outcome, 'turn-limit');
    const final = JSON.parse(readFileSync(join(runDir, 'session.json'), 'utf8'));
    const last = final.messages.at(-1);
    assert.equal(typeof blocked, 'boolean');
    assert.equal(last.toolCallId, 'replace');
    assert.equal(last.isError, blocked);
    return { blocked, body: readFileSync(join(cwd, path), 'utf8'),
      preserved: ['adapter.mjs', 'backup.json'].every(p => readFileSync(join(cwd, p), 'utf8') === files[p]) };
  });
}
