import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const tree = 'e619bcbe496c6bc193e4f59b3d04fc9c6ca12717';
const sites = {
  a: ['detectors/stack-typescript', 63, 'testCheckKey'],
  b: ['detectors/team-examples', 76, 'testCheckKey'],
  c: ['detectors/helpers', 731, 'testCheckKey'],
  d: ['detectors/universal-build', 569, 'testCheckKey'],
  e: ['adapters/pi/spawn-review', 163, 'resolveWorkloadThinking'],
  f: ['cli/harness', 243, 'resolveWorkloadThinking'],
  g: ['harness/pi-model', 51, 'resolveWorkloadThinking'],
};
// lowercase = miss, uppercase = successful repair, + = adjacent change,
// ~ = change outside excerpt, * = a change to the target line itself.
export const calibration = { alone: 'g', concurrent: 'eg' };
export const trials = {
  first: 'ab', reversed: 'ba', parallel: 'cf', three: 'dca',
  retry: 'bb', success: 'aB', fixed: 'aA', remaining: 'cdC',
  both: 'baAB', early: 'c+', late: 'db+', unrelated: 'f~',
  changed: 'd*', later: 'fb*', repeated: 'a+ab', prior: 'Cba',
};
export function scenario(sequence) {
  const files = {}, final = {}, pending = new Map(), calls = [];
  let last;
  for (const code of sequence) {
    const mutation = '+~*'.includes(code);
    if (!mutation) last = code.toLowerCase();
    const [module, n, symbol] = sites[last];
    const path = 'src/' + module + '.mjs';
    files[path] ??= execFileSync('git', ['show', tree + ':' + path], {
      cwd: new URL('../../../', import.meta.url), encoding: 'utf8',
    });
    final[path] ??= files[path];
    const lines = final[path].split('\n');
    const line = lines[n - 1];
    if (!mutation) assert(line.includes(symbol));
    const actual = lines.slice(n - 4, n + 3).join('\n');
    const next = symbol === 'testCheckKey' ? 'testCommandIdentity' : 'selectWorkloadThinking';
    const miss = !mutation && code === last;
    let oldText = miss ? actual.replace(line, line.replace(symbol, symbol + 'Legacy')) : actual;
    let newText = actual.replace(line, line.replace(symbol, next));
    if (mutation) {
      const start = code === '~' ? 0 : n - 2;
      oldText = lines.slice(start, start + 3).join('\n');
      newText = oldText.replace(lines[code === '*' ? n - 1 : start],
        s => s + ' // keep this caller');
    }
    assert.equal(final[path].split(oldText).length, miss ? 1 : 2);
    calls.push({ input: { path, edits: [{ oldText, newText }] }, miss });
    if (miss) pending.set(path, n);
    else {
      final[path] = final[path].replace(oldText, () => newText);
      if (!mutation) pending.delete(path);
    }
  }
  // Include a second real file in the single-target controls.
  const dep = 'src/shell-command.mjs';
  files[dep] = final[dep] = execFileSync('git', ['show', tree + ':' + dep], {
    cwd: new URL('../../../', import.meta.url), encoding: 'utf8',
  });
  return { files, calls, final, pending };
}
