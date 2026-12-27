import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runSession } from '../../../src/harness/session.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { before, detect, suffix } from './detect.mjs';

Object.assign(process.env, {
  GOTOOLCHAIN: 'local', GOWORK: 'off', GOPROXY: 'off', GONOPROXY: 'none',
  GOSUMDB: 'off', GOVCS: '*:off', CGO_ENABLED: '0', GOFLAGS: '', GOENV: 'off',
});
const createFileTools = await openPiFileTools();

const read = (path, args = {}) => ({ name: 'read', arguments: { path, ...args } });
const page = path => read(path, { offset: 3, limit: 1 });
const edit = (path, oldText, newText) => ({ name: 'edit', arguments: { path, edits: [{ oldText, newText }] } });
const bare = 'func Quote(n int) int { return n * 2 }';
const loose = 'func Quote(n int)int{return n*2}';
const other = 'func Discount(n int)int{return n/2}';

function project(cwd, id, kind) {
  const put = (path, text) => writeFileSync(join(cwd, path), text);
  const mod = 'go.mod', file = 'quote.go', sibling = 'discount.go';
  const module = 'example.test/shop' + id;
  const modText = 'module ' + module + '\n\ngo 1.21\n';
  const code = 'package shop\n\n';
  const normal = code + bare + '\n';
  const messy = code + loose + '\n';
  const large = kind.startsWith('preview');
  const pages = Array.from({ length: 165 }, (_, i) => '// pricing policy ' + i).join('\n');
  put(mod, modText);
  put(file, normal);
  put(sibling, code + 'func Discount(n int) int { return n / 2 }\n');
  let command = 'gofmt -w *.go', initial = [read(file), read(sibling)], refresh = [];
  let changed = [file], visible = true;
  if (kind.startsWith('cal')) {
    if (kind === 'cal-change') put(mod, modText.replace('module ', 'module    '));
    else changed = [];
    command = 'go mod edit -fmt';
    initial = [read(mod), read(file)];
    if (changed.length) changed = [mod];
  } else if (kind.startsWith('tidy')) {
    mkdirSync(join(cwd, 'units'));
    put('units/go.mod', 'module example.test/units\n\ngo 1.21\n');
    put('units/unit.go', 'package units\n\nconst Scale = 10\n');
    const local = 'replace example.test/units => ./units\n';
    put(mod, modText + '\nrequire example.test/units v1.0.0\n\n' + local);
    if (kind === 'tidy-clean') {
      put(file, code + 'import "example.test/units"\n\nfunc Quote(n int) int { return n * units.Scale }\n');
      changed = [];
    } else changed = [mod];
    command = 'go mod tidy';
    initial = [read(mod), read(file)];
    if (kind === 'tidy-refresh') refresh = [read(mod)];
    if (kind === 'tidy-header') initial = [read(mod, { offset: 1, limit: 1 }), read(file)];
  } else if (kind === 'add') {
    command = 'go mod edit -replace=example.test/units=./units';
    initial = [read(mod), read(file)];
    changed = [mod];
  } else if (large) {
    const first = kind === 'preview-edge' ? loose : bare;
    const middle = kind === 'preview-edge' ? '' : 'func Rate(n int)int{return n+1}\n\n';
    put(file, code + first + '\n\n' + pages + '\n\n' + middle + pages + '\n');
    visible = kind === 'preview-edge';
  } else if (kind === 'clean') changed = [];
  else if (kind === 'prior-edit') initial = [read(file), edit(file, bare, loose), read(sibling)];
  else if (kind === 'dirty') initial = [edit(file, bare, loose), read(file), read(sibling)];
  else {
    put(file, messy);
    if (kind === 'unread') initial = [read(mod), read(sibling)];
    if (kind === 'refreshed') refresh = [read(file)];
    if (kind === 'page-refresh') refresh = [page(file)];
    if (kind === 'unchanged-refresh') refresh = [read(file, { offset: 1, limit: 1 })];
    if (kind === 'repeat') initial = [read(file), read(file)];
    if (kind === 'partial') initial = [page(file), read(sibling)];
    if (kind === 'literal') {
      // Unscored counterexample. The actual function changes, but the
      // identical text in a raw string is intentionally left untouched.
      put(file, messy + '\nconst Sample = `\n' + loose + '\n`\n');
      initial = [page(file), read(sibling)];
    }
    if (kind === 'header') initial = [read(file, { offset: 1, limit: 1 }), read(sibling)];
    if (kind === 'pair' || kind === 'mixed') {
      put(sibling, code + other + '\n');
      changed.push(sibling);
      if (kind === 'mixed') refresh = [read(file)];
    }
  }
  return { initial, command, refresh, changed, large, visible };
}

export function grade(names, key) {
  return names.length === key.length && new Set(names).size === key.length &&
    key.every(p => names.includes(p)) ? 'P' : 'F';
}

export async function run(id, kind) {
  const root = mkdtempSync(join(tmpdir(), 'modulator-read-'));
  try {
    const cwd = join(root, 'repo');
    mkdirSync(cwd);
    const { initial, command, refresh, changed, large, visible } = project(cwd, id, kind);
    const git = (...args) => execFileSync('git', args, { cwd });
    git('init', '-q');
    git('add', '.');
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Start');
    const inventory = () => ['quote.go', 'discount.go', 'go.mod', 'go.sum'].map(path => {
      try { return readFileSync(join(cwd, path), 'utf8'); }
      catch (e) { if (e.code !== 'ENOENT') throw e; return null; }
    });
    const calls = [initial, [{ name: 'bash', arguments: { command } }, ...refresh], [read('discount.go')]];
    let turn = 0, recent, original, findings;
    const complete = async ({ messages }) => {
      const results = messages.filter(m => m.role === 'toolResult');
      assert(results.every(r => !r.isError), 'unexpected tool error');
      if (turn === 1) {
        assert.equal(results.length, initial.length);
        if (kind === 'header') assert(!results[0].content[0].text.includes(loose));
        if (kind === 'partial' || kind === 'literal') assert(results[0].content[0].text.includes(loose));
        if (kind === 'tidy-header') assert(!results[0].content[0].text.includes('require '));
        if (large) {
          assert(results[0].details?.storedArtifactPath);
          const body = results[0].content[0].text.split('\n');
          assert.equal(body.includes(loose), visible);
          assert(!body.includes('func Rate(n int)int{return n+1}'));
        }
        recent = before(cwd, messages);
        original = inventory();
      }
      if (turn === 2) {
        const bash = results[initial.length];
        assert.equal(bash.details.exitCode, 0);
        assert.equal(bash.content[0].text, '(no output)');
        const after = inventory();
        if (kind === 'literal') {
          assert.equal(after[0].split('\n')[2], bare);
          assert(after[0].split('\n').slice(3).includes(loose));
        }
        if (kind === 'page-refresh') assert(results.at(-1).content[0].text.includes(bare));
        if (kind === 'unchanged-refresh') assert(!results.at(-1).content[0].text.includes(bare));
        assert.deepEqual(['quote.go', 'discount.go', 'go.mod', 'go.sum'].filter((_, i) => original[i] !== after[i]), changed);
        findings = detect(cwd, recent, messages, bash.toolCallId);
        if (kind === 'cal-change') {
          // A transcript can be shortened before delivery. A vanished read,
          // a duplicate result or a non-silent command cannot justify a name.
          const first = results[0];
          const removed = messages.filter(m => m !== first);
          const extra = [...messages, first];
          const noisy = messages.map(m => m === bash ? { ...m, content: [{ type: 'text', text: 'Updated' }] } : m);
          for (const copy of [removed, extra, noisy]) {
            assert.equal(detect(cwd, recent, copy, bash.toolCallId).visible.size, 0);
          }
        }
        for (const files of Object.values(findings)) {
          const copy = structuredClone(bash);
          copy.content[0].text += suffix(files);
          assert.deepEqual(copy.content.slice(1), bash.content.slice(1));
          const names = copy.content[0].text.split(' — ')[1]?.split(', ') ?? [];
          assert.deepEqual(names, [...files].sort());
        }
      }
      const content = calls[turn].map((call, i) => ({ type: 'toolCall', id: 'call-' + turn + '-' + i, ...call }));
      turn++;
      return { role: 'assistant', content, stopReason: 'toolUse', usage: { input: 1, output: 1, cost: { total: 0 } }, timestamp: 1 };
    };
    const result = await runSession({
      role: 'build', mode: 'active', model: 'offline/scripted', task: 'Check the order pricing package.', cwd,
      stateDir: join(root, 'state'), runDir: join(root, 'run'), signal: new AbortController().signal,
      minutes: Infinity, maxTurns: 3, createFileTools, complete, spend: { usd: 0, limit: 1 },
    });
    assert.equal(result.outcome, 'turn-limit');
    assert.equal(turn, 3);
    return findings;
  } finally { rmSync(root, { recursive: true, force: true }); }
}
