import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { temporary } from '../stream-buffer/matrix.mjs';
import { enter, cues } from './index.mjs';

// The target owner precedes the setting in INI and follows it in SQL.
// These are inert inputs. No consumer or SQL is executed.
function render(kind, amount, owner = 'north', neighbor = 3) {
  if (kind === 'ini') return '[' + owner + ']\nmode=queue\nquota=' + amount + '\nretry=' + neighbor + '\n';
  if (kind === 'sql') return 'UPDATE allocations\nSET quota = ' + amount + ',\n    retry = ' + neighbor + "\nWHERE zone = '" + owner + "';\n";
  if (kind === 'env') return 'MODE=queue\nQUOTA=' + amount + '\nRETRY=' + neighbor + '\n';
  throw new Error('Unknown language');
}

// Independent semantic oracle for the small fixture grammars. An exact byte
// match for a different setting cannot locate the original override.
function setting(kind, text) {
  const rows = text.trimEnd().split('\n');
  const i = rows.findIndex((s, index) => {
    if (kind === 'env') return s.startsWith('QUOTA=');
    if (kind === 'sql') return s.startsWith('SET quota = ') && rows[index + 2] === "WHERE zone = 'north';";
    return s.startsWith('quota=') && rows[index - 2] === '[north]';
  });
  return i < 0 ? null : { line: i + 1, text: rows[i] };
}

export async function observe([kind, scenario]) {
  return temporary(async cwd => {
    const git = (args, input) => execFileSync('git', args, { cwd, encoding: 'utf8', input, stdio: 'pipe' }).trim();
    const save = (name, text) => writeFileSync(join(cwd, name), text);
    const file = 'allocations.' + kind;
    const add = () => git(['add', '--', file]);
    const commit = (...args) => git(['-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Sync', ...args]);
    const intro = kind === 'sql' ? '--' : '#';
    const before = intro + ' v1\n';
    const after = intro + ' end\n';
    const source = (...args) => before + render(kind, ...args) + after;
    const base = source(10);
    let entry = source(20), staged = entry, current = base;
    let available = true;
    switch (scenario) {
      case 'complete': break;
      case 'partial':
        entry += intro + ' draft\n';
        current += intro + ' draft\n';
        break;
      case 'partial-edit': // Separate sensitivity check after scoring.
        entry = entry.replace('v1', 'v2');
        current = current.replace('v1', 'v2');
        break;
      case 'unstaged': staged = base; break;
      case 'mismatch': staged = source(30); break;
      case 'near': staged = source(20, 'north', 8); break;
      case 'migration': current = source(10, 'north', 7); break;
      case 'outside': current = current.replace('v1', 'v2'); break;
      case 'shift': staged = intro + ' preliminary\n' + staged; break;
      case 'duplicate': staged += render(kind, 20, 'south'); break;
      case 'other': staged = source(20, 'south'); break;
      case 'changed': current = source(10, 'south'); break;
      case 'moved': staged = source(30) + render(kind, 20, 'south'); break;
      case 'kept': current = entry; break;
      case 'replaced': case 'late': break;
      case 'rename': case 'conflict': case 'unborn': case 'new-head': case 'link': case 'large':
        available = false;
        break;
      default: throw new Error('Unknown scenario');
    }
    git(['init', '-q']);
    save(file, base);
    save('consumer.mjs', 'export const format = 1;\n');
    git(['add', '-A']);
    commit();
    save(file, scenario === 'late' ? base : staged);
    add();
    save(file, entry);
    const state = enter(cwd, file);
    // An extra unstaged line violates the entry line-count precondition.
    if (scenario === 'partial') assert.equal(state, null);
    else assert(state);
    save('consumer.mjs', 'export const format = 2;\n');
    if (scenario === 'late' || scenario === 'replaced') {
      if (scenario === 'replaced') staged = source(30);
      save(file, staged);
      add();
    }
    save(file, current);
    if (scenario === 'rename') {
      git(['mv', file, 'new.' + kind]);
      save(file, current);
    }
    if (scenario === 'conflict') {
      const stages = [base, entry, source(30)].map((data, i) =>
        '100644 ' + git(['hash-object', '-w', '--stdin'], data) + ' ' + (i + 1) + '\t' + file + '\n');
      git(['update-index', '--force-remove', '--', file]);
      git(['update-index', '--index-info'], stages.join(''));
      assert.equal(git(['ls-files', '-u', '--', file]).split('\n').length, 3);
    }
    if (scenario === 'new-head') commit('--only', 'consumer.mjs');
    if (scenario === 'unborn') git(['symbolic-ref', 'HEAD', 'refs/heads/new-unborn']);
    if (scenario === 'link') {
      save('shadow', current);
      rmSync(join(cwd, file));
      symlinkSync('shadow', join(cwd, file));
    }
    if (scenario === 'large') {
      save(file, staged + 'x'.repeat(8192));
      add();
      save(file, current);
    }
    const original = setting(kind, entry);
    const restored = setting(kind, current);
    const prior = setting(kind, staged);
    const target = setting(kind, base);
    const found = available && restored?.text === target.text && restored.line === target.line && prior?.text === original.text;
    const expected = found ? { path: ':0:' + file, line: prior.line } : null;
    const finding = { file, line: original.line, severity: 'blocking' };
    const observed = cues(state, finding);
    const matchesBytes = {};
    for (const [arm, cue] of Object.entries(observed)) {
      if (cue) {
        assert.deepEqual(Object.keys(cue), ['path', 'line']);
        assert.equal(cue.path, ':0:' + file);
        matchesBytes[arm] = git(['show', cue.path]).split('\n')[cue.line - 1] === original.text;
      }
    }
    return { observed, expected, matchesBytes };
  });
}

export function grade(cue, expected) {
  if (cue === null || expected === null) return cue === expected ? 'P' : 'F';
  return cue.path === expected.path && cue.line === expected.line && Object.keys(cue).length === 2 ? 'P' : 'F';
}
