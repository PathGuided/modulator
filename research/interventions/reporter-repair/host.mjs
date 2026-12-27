import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { registerHooks } from 'node:module';
import { fixture, source, verify } from './services.mjs';
import { typed } from './credit.mjs';

const target = new URL('../../../src/adapters/pi/pi-hooks.mjs', import.meta.url);
let installed = false;
const hooks = registerHooks({
  load(url, context, next) {
    const mod = next(url, context);
    if (url !== target.href) return mod;
    const before = 'const cls = classifyVerifiedTestsFromCommand(commandVal);';
    assert.equal(String(mod.source).split(before).length, 2);
    installed = true;
    return { ...mod, source: String(mod.source).replace(before,
      'const cls = globalThis.pilotCredit(commandVal, classifyVerifiedTestsFromCommand(commandVal));') };
  },
});
const { runSession } = await import('../../../src/harness/session.mjs');
hooks.deregister();
assert(installed);
const { openPiFileTools } = await import('../../../src/harness/pi-model.mjs');
const native = await openPiFileTools();
const { script, tool, text } = await import('../review-repair-effort/host.mjs');
export { script, tool, text };
const bash = (id, command) => tool(id, 'bash', { command });

export function limit(block, f) {
  if (block.type !== 'toolCall' || block.name !== 'bash') return block;
  // Dispatch only a constant from the project definition, never provider text.
  return bash(block.id, f.commands.find(cmd => cmd === block.arguments?.command) ?? '');
}

export function restrict(input, f, name, seed) {
  const path = input.path.replace(/^\/workspace\//, '').replace(/^\.\//, '');
  if (!Object.hasOwn(f.files, path) || (name !== 'read' && path !== (seed ? source : f.file))) {
    throw Error('Read only listed files. Change only ' + f.file + '.');
  }
  return { ...input, path };
}

export async function build(id, arm, model, ask) {
  assert(['stock', 'typed'].includes(arm) && !globalThis.pilotCredit);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'scope-build-')));
  const cwd = join(root, 'project');
  const git = (...args) => execFileSync('git', args, { cwd });
  const f = fixture(id);
  const initial = [
    tool('release', 'edit', { path: source, edits: [{ oldText: f.oldText, newText: f.newText }] }),
    ...f.seed.map((cmd, i) => bash('green' + i, cmd)),
  ];
  let turns = 0, start, prompt = 0, checks = 0, edits = 0, after = 0, rejected = 0, credits = 0;
  globalThis.pilotCredit = (cmd, stock) => {
    assert(f.commands.includes(cmd));
    if (stock.isTestRun) credits++;
    return arm === 'typed' ? typed(cmd, stock) : stock;
  };
  try {
    for (const [name, content] of Object.entries(f.files)) {
      mkdirSync(dirname(join(cwd, name)), { recursive: true });
      writeFileSync(join(cwd, name), content);
    }
    git('init', '-q', '-b', 'main');
    git('add', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', 'commit', '-qm', 'Service release');
    const result = await runSession({
      role: 'build', task: f.request, model, mode: 'active', cwd, runDir: join(root, 'run'),
      stateDir: join(root, 'state'), contextWindow: 1048576, minutes: Infinity,
      spend: { usd: 0, limit: 0.20 }, signal: new AbortController().signal,
      reviewer: { model: 'mock/review', complete: async () =>
        script([text(JSON.stringify({ verdict: 'pass', summary: 'Control.', findings: [] }))]) },
      createFileTools: path => native(path).filter(t => ['read', 'edit'].includes(t.declaration.name))
        .map(t => ({ ...t, parse(call) { return restrict(t.parse(call), f, call.name, turns === 0); } })),
      complete: async context => {
        if (initial.length) return script([initial.shift()]);
        if (!turns) {
          const seen = context.messages.filter(m => m.role === 'toolResult');
          assert.deepEqual(seen.map(m => m.toolCallId), ['release', 'green0', 'green1']);
          assert(seen.every(m => !m.isError));
          assert.equal(credits, 2);
          assert.equal(readFileSync(join(cwd, source), 'utf8'), f.newText + '\n');
          start = Date.now();
        }
        turns++;
        if (JSON.stringify(context.messages.at(-1)).includes('[Rothermel post-edit verification]')) {
          assert.equal(prompt, 0);
          prompt = turns;
        }
        const reply = await ask(context, root);
        const content = reply.content.map(block => limit(block, f));
        for (const block of content.filter(b => b.type === 'toolCall')) {
          if (block.name === 'edit') edits++;
          if (block.name === 'bash') {
            const cmd = block.arguments.command;
            if (!cmd) rejected++;
            if (cmd.startsWith('node --test')) {
              checks++;
              if (prompt) after++;
            }
          }
        }
        return { ...reply, content };
      },
    });
    assert(!/auth failed/i.test(readFileSync(join(root, 'run/events.jsonl'), 'utf8')));
    assert(turns && ['finished', 'blocked'].includes(result.outcome), result.outcome);
    const finished = result.outcome === 'finished' && result.reviewed === true;
    return { turns, prompt, checks, after, edits, rejected, elapsedMs: Date.now() - start,
      finished, ...verify(cwd, f, finished) };
  } finally {
    delete globalThis.pilotCredit;
    rmSync(root, { recursive: true, force: true });
  }
}
