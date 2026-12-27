import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';
import { reconcile } from './guard.mjs';

const { piAgent, piAi } = await loadHostPi();
assert.equal(piAgent.VERSION, '1.10.0');

// Intercept every operation. No model, project file I/O, or execution of source.
async function stage(source, path, edit) {
  let output;
  const check = file => assert.equal(file, resolve(path));
  const tool = piAgent.createEditTool(process.cwd(), { operations: {
    access: check,
    readFile(file) { check(file); return Buffer.from(source); },
    writeFile(file, text) { check(file); assert.equal(output, undefined); output = text; },
  } });
  const args = tool.prepareArguments({ path, edits: [edit] });
  const input = piAi.validateToolArguments(tool, { name: 'edit', arguments: args });
  try {
    const reply = await tool.execute('attempt', input);
    assert(!reply.isError && typeof output === 'string');
    return output;
  } catch (e) {
    if (!/^(Could not find |Found \d+ occurrences |No changes made )/.test(e.message)) throw e;
    assert.equal(output, undefined);
    return null;
  }
}

export async function attempt({ before, path }, edit, arm) {
  const stock = await stage(before, path, edit);
  if (stock === null || arm === 'stock') return stock;
  const certificate = reconcile(before, edit, arm);
  if (!certificate) return null;
  if (stock === certificate.expected) return stock;
  if (arm === 'veto' || arm === 'strict') return null;
  const retried = await stage(before, path, certificate.input);
  return retried === certificate.expected ? retried : null;
}
