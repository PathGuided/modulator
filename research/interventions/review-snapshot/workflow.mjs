import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { prepareReview } from '../../../src/cli/harness.mjs';
import { snapshot } from './snapshot.mjs';
import { reviewDiff } from '../../../src/adapters/pi/spawn-review.mjs';

const native = await openPiFileTools();
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
const source = (...args) => git(import.meta.dirname, ...args);
export const arms = ['stock', 'bulk', 'paged', 'bound'];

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
  if (arm === 'paged' || arm === 'bound') {
    patch('session', "tool.declaration.name === 'read'", "['read','modulator_review_diff'].includes(tool.declaration.name)");
  } else if (arm !== 'stock') {
    patch('session', "from './bash.mjs'", "from './bash.mjs?" + arm + "'");
    patch('bash', 'const KEEP_CHARS = 32 * 1024;', 'const KEEP_CHARS = 256 * 1024;');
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

// Materialize only public .mjs text. No source from the fixture is executed.
function prepareRange(origin, [base, head]) {
  for (const revision of [base, head]) assert.match(revision, /^[a-f0-9]{8}$/);
  const changes = source('diff', '--no-renames', '--name-status', '--diff-filter=ADM', base, head,
    '--', ':(top)src', ':(top)test').trim().split('\n').map(row => row.split('\t'))
    .filter(([, file]) => file.endsWith('.mjs'));
  assert(changes.length >= 2);
  git(origin, 'init', '-q');
  for (const ref of [base, head]) {
    for (const [status, file] of changes) {
      assert.match(file, /^(src|test)\/[a-zA-Z0-9_./-]+\.mjs$/);
      assert(!file.includes('..'));
      if (ref === base && status === 'A') continue;
      const target = join(origin, file);
      if (ref === head && status === 'D') rmSync(target);
      else {
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, source('show', ref + ':' + file));
      }
    }
    git(origin, 'add', '-A');
    git(origin, '-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', ref);
  }
  return changes.filter(([status]) => status !== 'D').map(([, path]) => path);
}

// Apply controlled edits between tool calls, then restore the identical checkout.
function mutate(cwd, files, action) {
  const first = join(cwd, files.at(0));
  const last = join(cwd, files.at(-1));
  const originals = [first, last].map(path => [path, readFileSync(path, 'utf8')]);
  if (action === 'same') {
    for (const [path, text] of originals) {
      const changed = text.replace(/[a-z]/, ch => ch.toUpperCase());
      assert.notEqual(changed, text);
      writeFileSync(path, changed);
    }
  } else if (action === 'delete') rmSync(last);
  else if (action === 'rename') renameSync(last, last + '.moved');
  else throw new Error('Unknown fixture');
  git(cwd, 'add', '-A');
  return () => {
    if (action === 'rename') rmSync(last + '.moved');
    for (const [path, text] of originals) writeFileSync(path, text);
    git(cwd, 'add', '-A');
  };
}

const toolName = 'modulator_review_diff';
function tool(cwd, capture) {
  const properties = { offset: { type: 'integer', minimum: 0 } };
  if (capture) properties.cursor = { type: 'string' };
  return {
    declaration: { name: toolName, description: 'Read a review patch page.',
      parameters: { type: 'object', properties, required: ['offset'], additionalProperties: false } },
    parse: call => call.arguments,
    async execute(_id, args, signal) {
      const text = capture ? await capture.page(args, signal) : await reviewDiff(cwd, args.offset);
      return { content: [{ type: 'text', text }], details: {} };
    },
  };
}

const call = (name, args) => ({ type: 'toolCall', name, arguments: args });
const request = args => call(toolName, args);
export function grade(body, expected) {
  return body === expected ? 'P' : 'F';
}

async function collect(root, review, arm, intervene) {
  const { cwd, task, base, head } = review;
  const bound = arm === 'bound';
  const paged = arm === 'paged';
  const capture = bound ? snapshot(review) : null;
  const dir = join(root, arm);
  let turns = 0, body = '', path, visible = 0;
  const complete = async context => {
    let next;
    if (turns === 0) {
      if (paged || bound) assert(context.tools.some(t => t.name === toolName));
      next = paged || bound ? request({ offset: 0 }) : call('bash', { command: 'git diff HEAD' });
    } else {
      const result = context.messages.findLast(m => m.role === 'toolResult');
      assert(!result.isError, 'Unexpected ' + result.toolName + ' failure');
      const text = result.content[0].text;
      if (turns === 1) intervene();
      if (bound) {
        const marker = /^\[Review patch ([a-f0-9]+)\.\.([a-f0-9]+) from=(\d+)(?: offset=(\d+) cursor=([a-f0-9-]+)| end)\]\n/.exec(text);
        assert(marker && marker[1] === base && marker[2] === head && +marker[3] === body.length);
        body += text.slice(marker[0].length);
        if (marker[4]) {
          assert.equal(+marker[4], body.length);
          next = request({ offset: +marker[4], cursor: marker[5] });
        }
      } else if (paged) {
        const more = /\n\[Characters (\d+)-(\d+) of (\d+)\..*offset=(\d+) to see it\.\]$/.exec(text);
        body += more ? text.slice(0, more.index) : text;
        if (more) {
          assert.equal(body.length, +more[4]);
          next = request({ offset: +more[4] });
        }
      } else if (turns === 1 && text.startsWith('[output stored outside checkout at ')) {
        path = text.match(/^\[output stored outside checkout at (.+?) \(lines=/)[1];
        assert(path.startsWith(join(dir, 'run', 'scratch') + '/'));
        next = call('read', { path });
      } else {
        const more = /\n\n\[Showing lines .*Use offset=(\d+) to continue\.\]$/.exec(text);
        body += more ? text.slice(0, more.index) + '\n' : text;
        if (more) next = call('read', { path, offset: +more[1] });
      }
      visible += Buffer.byteLength(turns === 1 && path ? text.replaceAll(path, '<artifact>') : text);
    }
    turns++;
    const verdict = { type: 'text', text: JSON.stringify({ verdict: 'pass', summary: 'Scripted stop.', findings: [] }) };
    return {
      role: 'assistant', content: next ? [{ ...next, id: 'tool-' + turns }] : [verdict],
      stopReason: next ? 'toolUse' : 'stop', timestamp: 1, usage: { input: 1, output: 1, cost: { total: 0 } },
    };
  };
  const result = await sessions[arm]({
    role: 'review', mode: 'active', reviewDepth: 1, cwd, task, model: 'offline/scripted',
    stateDir: join(dir, 'state'), runDir: join(dir, 'run'), signal: new AbortController().signal,
    spend: { usd: 0, limit: 1 }, minutes: Infinity, maxTurns: 30, complete,
    createFileTools: dir => paged || bound ? [...native(dir), tool(dir, capture)] : native(dir),
  });
  assert.equal(result.outcome, 'pass', arm + ': ' + result.reason);
  if (paged) {
    assert(body.startsWith(review.prefix));
    body = body.slice(review.prefix.length);
  }
  const calls = turns - 1;
  return { body, calls, visible, commands: bound ? capture.stats.commands : paged ? calls * 2 : 1 };
}

export async function trial([baseRef, headRef, action], selected = arms) {
  // The artifact pointer consumes preview bytes before its path is normalized.
  // Match the recorded fixture root length, including mkdtemp's six-byte suffix.
  const prefix = resolve(tmpdir(), 'review-snapshot-');
  const padding = 82 - Buffer.byteLength(prefix) - 6;
  assert(padding >= 0, 'Set TMPDIR to a writable path of at most 59 UTF-8 bytes.');
  const root = mkdtempSync(prefix + 'x'.repeat(padding));
  try {
    const origin = join(root, 'origin');
    const cwd = join(root, 'review');
    mkdirSync(origin);
    const files = prepareRange(origin, [baseRef, headRef]);
    const base = git(origin, 'rev-parse', 'HEAD^').trim();
    const head = git(origin, 'rev-parse', 'HEAD').trim();
    const task = await prepareReview(origin, base + '..' + head, cwd, new AbortController().signal);
    const expected = git(cwd, 'diff', 'HEAD');
    const prefix = git(cwd, 'status', '--short', '-uall') + '\n';
    const observations = {};
    for (const arm of selected) {
      let undo;
      const intervene = () => {
        if (action !== 'static') undo = mutate(cwd, files, action);
      };
      const { body, ...stats } = await collect(root, { cwd, base, head, task, prefix }, arm, intervene);
      if (undo) {
        const latest = git(cwd, 'diff', 'HEAD');
        assert.equal(grade(latest, expected), 'F');
        stats.current = grade(body, latest) === 'P';
        undo();
      }
      assert.equal(grade(git(cwd, 'diff', 'HEAD'), expected), 'P');
      observations[arm] = { ...stats, mark: grade(body, expected) };
    }
    return { bytes: Buffer.byteLength(expected), observations };
  } finally { rmSync(root, { recursive: true, force: true }); }
}
