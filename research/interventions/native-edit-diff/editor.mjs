import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';

const { piAgent, piAi } = await loadHostPi();
assert.equal(piAgent.VERSION, '1.10.0');
const root = process.cwd();
const declaration = ({ name, description, parameters }) => ({ type: 'function', function: { name, description, parameters } });
export const tools = [
  declaration(piAgent.createReadTool(root)), declaration(piAgent.createEditTool(root)),
  declaration({ name: 'finish', description: 'Finish with the current files.', parameters: {
    type: 'object', properties: {}, additionalProperties: false,
  } }),
];

// The originals, staged writes and subsequent native reads all use the
// same private in-memory map. Never let a supplied path select an OS file.
export function editor(initial, arm) {
  const files = { ...initial };
  const invalid = content => ({ content, error: true });
  async function apply(name, input) {
    const path = input?.path;
    if (typeof path !== 'string' || !Object.hasOwn(files, path)) return invalid('Not in this workspace.');
    if (!['read', 'edit'].includes(name)) return invalid('Unknown tool.');
    const check = p => assert.equal(p, resolve(root, path));
    const operations = {
      access: check,
      readFile(p) { check(p); return Buffer.from(files[path]); },
      writeFile(p, text) { check(p); files[path] = text; },
      detectImageMimeType: async () => undefined,
    };
    const reader = name === 'read';
    const tool = reader ? piAgent.createReadTool(root, { operations }) : piAgent.createEditTool(root, { operations });
    let parsed;
    try {
      parsed = piAi.validateToolArguments(tool, { name, arguments: tool.prepareArguments?.(input) ?? input });
    } catch { return invalid('Invalid arguments.'); }
    assert.equal(parsed.path, path);
    let result;
    try {
      result = await tool.execute('attempt', parsed);
    } catch (e) {
      if (e.code || e instanceof assert.AssertionError || !/Could not find|occurrences|overlap|No changes|beyond end|must not be empty|cannot be empty/i.test(e.message)) throw e;
      return invalid(e.message);
    }
    assert(!result.isError);
    const raw = result.content[0].text, diff = result.details?.diff;
    const show = arm === 'diff' && !reader && typeof diff === 'string' && Buffer.byteLength(diff) <= 2048;
    return { content: show ? raw + '\nApplied diff:\n' + diff : raw, diff };
  }
  return { files, apply };
}
