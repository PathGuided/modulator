import assert from 'node:assert/strict';
import { edit } from './native.mjs';

// Each independent target is declared in original source spelling, before
// transcription mistakes. Use replace on strings, with no Pi or guard helpers.
export function history(source, steps) {
  const files = new Map(Object.entries(source).map(([key, s]) => [key, Buffer.from(s)]));
  const pending = new Map(files);
  const calls = steps.map(([path, changes, refuse = false]) => {
    const before = pending.get(path).toString();
    let desired = before;
    if (!refuse) {
      for (const [was, now] of changes) {
        assert.equal(before.split(was).length, 2, was);
        assert.equal(desired.split(was).length, 2, was);
        desired = desired.replace(was, () => now);
      }
      assert.notEqual(desired, before);
      pending.set(path, Buffer.from(desired));
    }
    const edits = changes.map(([was, newText, oldText = was]) => ({ oldText, newText }));
    return { call: { path, edits }, expected: new Map(pending), refuse };
  });
  return { files, calls };
}

export function grade(files, { expected, refuse }, applied) {
  if (files.size !== expected.size) return 'wrong-write';
  for (const [key, value] of expected) {
    if (!files.get(key)?.equals(value)) return applied ? 'wrong-write' : 'refused';
  }
  return applied === refuse ? 'wrong-status' : 'pass';
}

export async function replay({ files, calls }, arm) {
  const statuses = [];
  const workspace = new Map(files);
  for (const step of calls) {
    const status = await edit(workspace, step.call, arm);
    statuses.push(status);
    const outcome = grade(workspace, step, ['accepted', 'retried'].includes(status));
    if (outcome !== 'pass') return { mark: 'F', outcome, statuses };
  }
  return { mark: 'P', outcome: 'pass', statuses };
}
