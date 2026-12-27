import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { reviewDiff } from '../../../src/adapters/pi/spawn-review.mjs';

const native = await openPiFileTools();
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
const source = (...args) => git(import.meta.dirname, ...args);
export const arms = ['stock', 'double', 'quad', 'paged'];

// Import the actual harness under distinct module URLs. The larger buffers
// affect just the isolated shell module used for this single fixed command.
async function load(arm) {
  const url = file => new URL('../../../src/harness/' + file + '.mjs?' + arm, import.meta.url).href;
  const replacements = new Map();
  function patch(file, from, to) {
    const id = url(file);
    const code = readFileSync(new URL(id), 'utf8');
    assert.equal(code.split(from).length, 2);
    replacements.set(id, code.replace(from, to));
  }
  if (arm === 'paged') {
    patch('session', "tool.declaration.name === 'read'", "['read','modulator_review_diff'].includes(tool.declaration.name)");
  } else if (arm !== 'stock') {
    patch('session', "from './bash.mjs'", "from './bash.mjs?" + arm + "'");
    patch('bash', 'const KEEP_CHARS = 32 * 1024;', 'const KEEP_CHARS = ' + (arm === 'double' ? 64 : 128) + ' * 1024;');
  }
  const hook = registerHooks({
    load(id, context, next) {
      if (!replacements.has(id)) return next(id, context);
      const code = replacements.get(id);
      replacements.delete(id);
      return { format: 'module', source: code, shortCircuit: true };
    },
  });
  try {
    const { runSession } = await import(url('session'));
    assert.equal(replacements.size, 0);
    return runSession;
  } finally { hook.deregister(); }
}
const sessions = {};
for (const arm of arms) sessions[arm] = await load(arm);

function stage(cwd, [base, head]) {
  for (const revision of [base, head]) assert.match(revision, /^[a-f0-9]{8}$/);
  const changes = source('diff', '--no-renames', '--name-status', '--diff-filter=ADM', base, head,
    '--', ':(top)src', ':(top)test').trim().split('\n').map(row => row.split('\t'))
    .filter(([, file]) => file.endsWith('.mjs'));
  assert(changes.length >= 2);
  git(cwd, 'init', '-q');
  for (const ref of [base, head]) {
    for (const [status, file] of changes) {
      assert.match(file, /^(src|test)\/[a-zA-Z0-9_./-]+\.mjs$/);
      assert(!file.includes('..'));
      if (ref === base && status === 'A') continue;
      const target = join(cwd, file);
      if (ref === head && status === 'D') rmSync(target);
      else {
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, source('show', ref + ':' + file));
      }
    }
    git(cwd, 'add', '-A');
    if (ref === base) git(cwd, '-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Base');
  }
  return changes;
}

function pageTool(cwd) {
  return {
    declaration: {
      name: 'modulator_review_diff', description: 'Show status and changes against HEAD in the isolated copy.',
      parameters: { type: 'object', properties: { offset: { type: 'integer', minimum: 0 } } },
    },
    parse({ arguments: input }) {
      assert(Number.isSafeInteger(input.offset) && input.offset >= 0);
      return input;
    },
    async execute(_id, { offset }) {
      return { content: [{ type: 'text', text: await reviewDiff(cwd, offset) }], details: {} };
    },
  };
}

const call = (name, args) => ({ type: 'toolCall', name, arguments: args });
const diff = offset => call('modulator_review_diff', { offset });
export function grade(actual, expected) {
  return actual === expected ? 'P' : 'F';
}

async function collect(base, cwd, arm, prefix, intervene) {
  const paged = arm === 'paged';
  let turns = 0, body = '', path, stored = false, previewWarned = false;
  const complete = async context => {
    let next;
    if (turns === 0) {
      if (paged) assert(context.tools.some(t => t.name === 'modulator_review_diff'));
      next = paged ? diff(0) : call('bash', { command: 'git diff HEAD' });
    } else {
      const result = context.messages.findLast(m => m.role === 'toolResult');
      assert(!result.isError, 'Unexpected ' + result.toolName + ' failure');
      const text = result.content[0].text;
      if (turns === 1) intervene?.();
      if (paged) {
        const more = /\n\[Characters (\d+)-(\d+) of (\d+)\..*offset=(\d+) to see it\.\]$/.exec(text);
        body += more ? text.slice(0, more.index) : text;
        if (more) {
          assert.equal(body.length, +more[4]);
          assert(+more[4] > +more[1]);
          next = diff(+more[4]);
        }
      } else if (turns === 1 && text.startsWith('[output stored outside checkout at ')) {
        path = text.match(/^\[output stored outside checkout at (.+?) \(lines=/)[1];
        assert(path.startsWith(join(base, 'run', 'scratch') + '/'));
        stored = true;
        previewWarned = text.includes('characters omitted. Redirect output');
        next = call('read', { path });
      } else {
        const more = /\n\n\[Showing lines .*Use offset=(\d+) to continue\.\]$/.exec(text);
        body += more ? text.slice(0, more.index) + '\n' : text;
        if (more) next = call('read', { path, offset: +more[1] });
      }
    }
    turns++;
    const verdict = { type: 'text', text: JSON.stringify({ verdict: 'pass', summary: 'Scripted stop.', findings: [] }) };
    return {
      role: 'assistant', content: next ? [{ ...next, id: 'tool-' + turns }] : [verdict],
      stopReason: next ? 'toolUse' : 'stop', timestamp: 1, usage: { input: 1, output: 1, cost: { total: 0 } },
    };
  };
  const result = await sessions[arm]({
    role: 'review', mode: 'active', reviewDepth: 1, cwd, task: 'Inspect the current patch.', model: 'offline/scripted',
    stateDir: join(base, 'state'), runDir: join(base, 'run'), signal: new AbortController().signal,
    spend: { usd: 0, limit: 1 }, minutes: Infinity, maxTurns: 30, complete,
    createFileTools: dir => paged ? [...native(dir), pageTool(dir)] : native(dir),
  });
  assert.equal(result.outcome, 'pass', arm + ': ' + result.reason);
  if (paged) {
    assert(body.startsWith(prefix));
    body = body.slice(prefix.length);
  }
  return { body, calls: turns - 1, stored, previewWarned };
}

export async function trial(range, selected = arms, change = false) {
  const root = mkdtempSync(join(tmpdir(), 'review-patch-'));
  try {
    const cwd = join(root, 'repo');
    mkdirSync(cwd);
    const files = stage(cwd, range);
    const prefix = git(cwd, 'status', '--short', '-uall') + '\n';
    const expected = git(cwd, 'diff', 'HEAD');
    const observations = {};
    // Same-sized changes to both ends on the calibration reversal. Keep
    // status and page length stable, as if another writer staged an edit.
    const added = files.filter(([status]) => status === 'A');
    const edits = change ? [added.at(0), added.at(-1)].map(([, file]) => {
      const path = join(cwd, file);
      const before = readFileSync(path, 'utf8');
      const after = before.replace(/[a-z]/, ch => ch.toUpperCase());
      assert.notEqual(after, before);
      return { path, before, after };
    }) : [];
    function stageEdits(key) {
      for (const edit of edits) writeFileSync(edit.path, edit[key]);
      git(cwd, 'add', '-A');
      assert.equal(git(cwd, 'status', '--short', '-uall') + '\n', prefix);
    }
    for (const arm of selected) {
      const mutate = change ? () => stageEdits('after') : null;
      const { body, ...stats } = await collect(join(root, arm), cwd, arm, prefix, mutate);
      if (change) {
        const latest = git(cwd, 'diff', 'HEAD');
        assert.equal(latest.length, expected.length);
        assert.equal(grade(latest, expected), 'F');
        stats.latest = grade(body, latest);
        stageEdits('before');
      }
      assert.equal(grade(git(cwd, 'diff', 'HEAD'), expected), 'P');
      observations[arm] = { ...stats, mark: grade(body, expected), headers: body.match(/^diff --git /gm)?.length ?? 0 };
    }
    return { chars: expected.length, files: files.length, observations };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
