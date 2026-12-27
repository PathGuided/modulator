import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { certify } from './guard.mjs';

const { piAgent, piAi } = await loadHostPi();
assert.equal(piAgent.VERSION, '1.10.0');

// Native tools validate and propose the complete write. All I/O operations
// are replaced, including access. Only the in-memory coordinator commits.
async function propose(path, before, edits) {
  let proposed;
  const check = file => assert.equal(file, resolve(path));
  const tool = piAgent.createEditTool(process.cwd(), { operations: {
    access: check,
    readFile(file) { check(file); return before; },
    writeFile(file, text) {
      check(file);
      assert.equal(proposed, undefined);
      proposed = Buffer.from(text);
    },
  } });
  const args = tool.prepareArguments({ path, edits });
  const input = piAi.validateToolArguments(tool, { name: 'edit', arguments: args });
  let reply;
  try {
    reply = await tool.execute('request', input);
  } catch (e) {
    if (!/^(?:Could not find |Found \d+ occurrences |edits\[\d+\] and edits\[\d+\] overlap )/.test(e.message)) throw e;
    assert.equal(proposed, undefined);
    return null;
  }
  assert(!reply.isError && proposed && reply.details.diff);
  return proposed;
}

export async function edit(files, { path, edits }, arm, beforeCommit = () => {}) {
  const before = files.get(path);
  let proposed = await propose(path, before, edits);
  if (!proposed) return 'native-refusal';
  let status = 'accepted';
  if (arm !== 'stock') {
    const proof = certify(before, edits, arm === 'strict');
    if (!proof) return 'unverified';
    if (!proposed.equals(proof.expected)) {
      if (arm !== 'retry') return 'veto';
      proposed = await propose(path, before, proof.exact);
      if (!proposed?.equals(proof.expected)) return 'unverified';
      status = 'retried';
    }
  }
  beforeCommit();
  if (!files.get(path).equals(before)) return 'changed';
  files.set(path, proposed);
  return status;
}
