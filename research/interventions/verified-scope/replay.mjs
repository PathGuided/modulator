import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { runSession } from '../../../src/harness/session.mjs';
import {
  classifyVerifiedTestsFromCommand as classify, evaluateRothermelVerifyGate as gate,
} from '../../../src/adapters/pi/rothermel-verify.mjs';
import { selects } from './selector.mjs';

const native = await openPiFileTools();
const text = value => ({ type: 'text', text: value });
const reply = block => ({ role: 'assistant', content: [block], timestamp: 0,
  stopReason: block.type === 'toolCall' ? 'toolUse' : 'stop',
  usage: { input: 1, output: 1, cost: { total: 0 } } });
const call = (name, args) => reply({ type: 'toolCall', name, id: name, arguments: args });
export const arms = ['stock', 'unquote', 'request', 'literal', 'selector'];
export function grade(reason, file, exercised) {
  return (exercised ? reason === null : reason?.endsWith('node --test ' + file)) ? 'P' : 'F';
}

process.env.npm_config_offline = 'true';
process.env.npm_config_update_notifier = 'false';

export async function replay({ id, command, file, broken, script, skipped = false }) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'verified-scope-')));
  const cwd = join(root, 'repo');
  const git = (...args) => execFileSync('git', args, { cwd });
  const ledger = join(root, 'ran');
  const source = 'src/' + id + '.mjs';
  const oldText = 'export const double = value => value * 2;';
  const newText = 'export const double = value => value + ' + (broken ? '1;' : 'value;');
  const checks = `import assert from 'node:assert/strict';
import test from 'node:test';
import { appendFileSync } from 'node:fs';
const record = key => appendFileSync(${JSON.stringify(ledger)}, key);
`;
  try {
    const files = {
      'package.json': JSON.stringify({ name: 'sample', version: '1.0.0', scripts: { test: script ?? 'node --test' } }),
      [source]: oldText + '\n',
      'src/invoice.mjs': `import { double } from './${id}.mjs';
export const cost = count => double(count) + 5;
export const title = 'Invoice';
`,
      'src/status.mjs': "export const ok = code => code === 200;\n",
      'test/status.test.mjs': checks + `import { ok } from '../src/status.mjs';
test('total', () => { record('S'); assert.ok(ok(200)); });
`,
      [file]: checks + `import { cost, title } from '../src/invoice.mjs';
test('heading', () => { record('H'); assert.equal(title, 'Invoice'); });
test${skipped ? '.skip' : ''}('total', () => { record('T'); assert.equal(cost(3), 11); });
`,
    };
    for (const [path, body] of Object.entries(files)) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      writeFileSync(join(cwd, path), body);
    }
    git('init', '-q', '-b', 'main');
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'initial');
    const stop = new AbortController();
    let turn = 0, held;
    const run = await runSession({
      role: 'build', mode: 'active', model: 'offline/scripted', cwd,
      task: 'Replace multiplication with addition in the pricing helper without changing invoice totals.',
      runDir: join(root, 'run'), stateDir: join(root, 'state'), minutes: Infinity,
      spend: { usd: 0, limit: 1 }, signal: stop.signal, createFileTools: native,
      reviewer: { model: 'mock/review', complete: async () =>
        reply(text(JSON.stringify({ verdict: 'pass', summary: 'Control.', findings: [] }))) },
      complete: async ctx => {
        if (++turn === 1) return call('edit', { path: source, edits: [{ oldText, newText }] });
        const result = ctx.messages.findLast(m => m.role === 'toolResult');
        assert(result && !result.isError, JSON.stringify(result));
        if (turn === 2) {
          assert.equal(result.toolCallId, 'edit');
          return call('bash', { command });
        }
        assert.equal(result.toolCallId, 'bash');
        if (turn === 3) return reply(text('Changed the arithmetic. The selected tests passed.'));
        held = JSON.stringify(ctx.messages.at(-1));
        stop.abort();
        return reply(text(''));
      },
    });
    assert.equal(run.outcome, held ? 'cancelled' : 'finished', run.reason);
    assert(!/auth failed/i.test(readFileSync(join(root, 'run/events.jsonl'), 'utf8')));
    assert.equal(git('diff', '--name-only').toString().trim(), source);
    assert.equal(readFileSync(join(cwd, source), 'utf8'), newText + '\n');
    const check = classify(command);
    assert(check.isTestRun);
    const credit = ({ isFullSuite, testPaths }) => new Set(isFullSuite ? ['__FULL__'] : testPaths);
    const decisions = [
      credit(check), credit(classify(command.replace(/['"]/g, ''))), new Set(),
      { has: selects(cwd, command, true) }, { has: selects(cwd, command) },
    ].map(verifiedTestFiles => gate({ cwd, verifiedTestFiles, allEditedSources: new Set([source]),
      lastCheckedContent: new Map([[source, newText + '\n']]), editedSinceCheck: new Set() }));
    assert.equal(Boolean(decisions[0]), Boolean(held), id);
    if (held) assert(held.includes(JSON.stringify(decisions[0]).slice(1, -1)), held);
    const callbacks = readFileSync(ledger, 'utf8');
    assert.match(callbacks, /^[SHT]+$/);
    writeFileSync(ledger, '');
    const verify = spawnSync(process.execPath, ['--test', file], { cwd, encoding: 'utf8' });
    const rerun = readFileSync(ledger, 'utf8');
    assert.equal(rerun.includes('T'), !skipped);
    assert.equal(verify.status, broken && !skipped ? 1 : 0, verify.stderr);
    if (verify.status) assert.match(verify.stdout, /ERR_ASSERTION/);
    return { runnable: rerun.includes('T'), exercised: callbacks.includes('T'), failed: verify.status === 1, decisions, turn };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
