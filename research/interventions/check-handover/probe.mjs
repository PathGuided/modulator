import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { tasks } from '../typecheck-repairs/projects.mjs';
import { parseSession } from '../../../src/harness/saved-session.mjs';
import { command, handover } from './policy.mjs';

// A read-only tap at the first resumed provider boundary. Capture just
// the previously saved events and the current run's opening observation.
let tap;
const session = new URL('../../../src/harness/session.mjs', import.meta.url);
const hooks = registerHooks({
  load(url, context, next) {
    const mod = next(url, context);
    if (url !== session.href) return mod;
    const line = 'const reply = await send(messages);';
    assert.equal(String(mod.source).split(line).length, 2);
    return { ...mod, source: String(mod.source).replace(line,
      'if (saved) globalThis.captureOpening(saved, events[0]);\n    ' + line) };
  },
});
const { runSession } = await import(session);
hooks.deregister();
globalThis.captureOpening = (saved, opening) => {
  if (!tap) {
    assert.equal(opening.type, 'start');
    tap = handover(saved, opening);
  }
};

const binary = process.env.TS_FIVE;
assert(binary && isAbsolute(binary));
assert.equal(execFileSync(binary, ['--version'], { encoding: 'utf8' }).trim(), 'Version 5.9.3');
const text = value => ({ type: 'text', text: value });
const bash = (id, command) => ({ type: 'toolCall', name: 'bash', id, arguments: { command } });
function reply(...content) {
  return { role: 'assistant', content, timestamp: 0,
    stopReason: content.some(b => b.type === 'toolCall') ? 'toolUse' : 'stop',
    usage: { cost: { total: 0 } } };
}

export async function pair(id, prepare) {
  const project = tasks.find(t => t.id === id);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'ts-resume-')));
  const cwd = join(root, 'repo');
  const git = (...args) => execFileSync('git', args, { cwd });
  const write = (file, value) => writeFileSync(join(cwd, file), value);
  try {
    mkdirSync(join(cwd, 'src'), { recursive: true });
    mkdirSync(join(cwd, 'node_modules/.bin'), { recursive: true });
    symlinkSync(binary, join(cwd, 'node_modules/.bin/tsc'));
    write('.gitignore', 'node_modules/\nsrc/generated.ts\n');
    const path = project.input.path;
    for (const [name, contents] of Object.entries(project.files)) write(name, contents);
    write(path, project.input.oldText + '\n');
    git('init', '-q', '-b', 'main');
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-qm', 'initial');
    const base = {
      role: 'build', task: project.request, cwd, mode: 'active', stacks: ['typescript-node'],
      model: 'mock/workhorse', stateDir: join(root, 'state'), minutes: Infinity,
      spend: { usd: 0, limit: Infinity },
    };
    const reference = { ...project.files, ...project.reference };
    const api = reference[path];
    assert(api.endsWith('\n') && !api.includes('END_API'));
    const prior = [
      reply(bash('edit', "cat > src/api.ts <<'END_API'\n" + api + 'END_API')),
      reply(bash('verify', command)),
      reply(text('Typecheck passed. Ready to report after checking status.'), bash('status', 'git status --short')),
    ];
    const pause = new AbortController();
    const first = await runSession({ ...base, runDir: join(root, 'before'), signal: pause.signal,
      complete: async () => {
        if (prior.length) return prior.shift();
        pause.abort();
        return reply(text(''));
      } });
    assert.equal(first.outcome, 'cancelled', first.reason);
    assert(!/auth failed/i.test(readFileSync(join(root, 'before/events.jsonl'), 'utf8')));
    const raw = JSON.parse(readFileSync(join(root, 'before/session.json')));
    const pass = raw.events.find(e => e.type === 'tool_result' && e.command === command);
    assert.equal(pass?.observations.facts?.ts_typecheck_verified, true);
    assert.equal(pass.exit_code, 0);
    assert.equal(raw.messages.at(-1).toolCallId, 'status');
    let initial, promptChanged = false;
    const measure = async (data, name) => {
      const saved = parseSession(data, ['bash']);
      tap = null;
      const stop = new AbortController();
      let replies = 0, reviewed = false;
      const result = await runSession({ ...base, saved, runDir: join(root, name), signal: stop.signal,
        reviewer: { model: 'mock/review', complete: async () => {
          reviewed = true;
          return reply(text(JSON.stringify({ verdict: 'pass', summary: 'Control.', findings: [] })));
        } },
        complete: async ctx => {
          if (replies++ === 0) {
            const visible = {
              prompt: ctx.systemPrompt.replace(join(root, name, 'transcript.json'), '<transcript>'),
              messages: ctx.messages,
            };
            if (initial) {
              assert.deepEqual(visible.messages, initial.messages);
              promptChanged = visible.prompt !== initial.prompt;
            } else initial = structuredClone(visible);
            return reply(text('Updated the declaration. Typecheck passed before the pause.'));
          }
          stop.abort();
          return reply(text(''));
        } });
      const events = readFileSync(join(root, name, 'events.jsonl'), 'utf8');
      assert(!/auth failed/i.test(events));
      assert(tap);
      const refused = result.outcome !== 'finished';
      assert.notEqual(result.outcome, 'error', result.reason);
      if (refused) {
        assert.match(events, /TypeScript source or tsconfig files changed since the last passing typecheck/);
        assert.equal(reviewed, false);
      } else assert(reviewed);
      const check = spawnSync(binary, ['--noEmit'], { cwd, encoding: 'utf8' });
      if (check.status !== 0) {
        assert([1, 2].includes(check.status), check.stderr);
        assert.match(check.stdout, /error TS\d+/);
      }
      if (promptChanged) console.error(id, "changed system prompt");
      return { refused, broken: check.status !== 0, cues: tap };
    };
    const clean = await measure(structuredClone(raw), 'control');
    assert(!clean.refused && !clean.broken);
    prepare({ raw, write, reference, project });
    const shifted = await measure(raw, 'shifted');
    return [clean, shifted];
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
