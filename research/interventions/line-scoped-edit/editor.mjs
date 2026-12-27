import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { loadHostPi } from '../../../src/adapters/pi/host-pi.mjs';

const { piAgent, piAi } = await loadHostPi();
assert.equal(piAgent.VERSION, '1.10.0');
const root = process.cwd();
const declaration = ({ name, description, parameters }) => ({ type: 'function', function: { name, description, parameters } });
const schema = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const string = { type: 'string' };
const insert = declaration({ name: 'insert_after', description: 'Insert text as one new line after each listed line of one unchanged, fully read file. Each line must exactly equal match, including indentation. Use the displayed 1-based line numbers. Supply text once, without a newline.',
  parameters: schema({ path: string, lines: { type: 'array', items: { type: 'integer', minimum: 1 }, minItems: 1, uniqueItems: true }, match: string, text: string }) });
const finish = declaration({ name: 'finish', description: 'Finish with the current files.', parameters: schema({}) });
const read = declaration(piAgent.createReadTool(root));
const edit = declaration(piAgent.createEditTool(root));
export const tools = arm => [read, edit, ...(arm === 'insert' ? [insert] : []), finish];

export function expand(snapshot, current, { path, lines, match, text }) {
  if (!snapshot || current !== snapshot || !Array.isArray(lines) || !lines.length || lines.length > 64 ||
    new Set(lines).size !== lines.length || typeof match !== 'string' || typeof text !== 'string' ||
    !text.trim() || /[\r\n\0]/.test(match + text) || !text.isWellFormed()) return null;
  const rows = snapshot.split('\n');
  for (const n of lines) {
    if (!Number.isSafeInteger(n) || n < 1 || n >= rows.length || rows[n - 1] !== match) return null;
  }
  const selected = new Set(lines);
  const next = rows.flatMap((s, i) => selected.has(i + 1) ? [s, text] : [s]).join('\n');
  return { path, edits: [{ oldText: snapshot, newText: next }] };
}
export function editor(initial, arm) {
  const files = { ...initial }, snapshots = new Map();
  const invalid = content => ({ content, error: true });
  async function apply(name, input) {
    if (name === 'finish') return { finish: true };
    const path = input?.path;
    if (typeof path !== 'string' || !Object.hasOwn(files, path)) return invalid('Path outside the two workflow files.');
    const before = files[path];
    const intended = name === 'insert_after' && arm === 'insert' ? expand(snapshots.get(path), before, input) : null;
    if (name === 'insert_after' && !intended) return invalid('No change. Check the last complete read, match and line numbers.');
    if (!intended && !['read','edit'].includes(name)) return invalid('Unknown operation.');
    const check = p => assert.equal(p, resolve(root, path));
    let proposed;
    const operations = {
      access: check,
      readFile(p) { check(p); return Buffer.from(before); },
      writeFile(p, text) { check(p); proposed = text; },
      detectImageMimeType: async () => undefined,
    };
    const reader = name === 'read';
    const tool = reader ? piAgent.createReadTool(root, { operations }) : piAgent.createEditTool(root, { operations });
    let parsed;
    try {
      const args = intended || input;
      parsed = piAi.validateToolArguments(tool, { name: tool.name, arguments: tool.prepareArguments?.(args) ?? args });
    } catch { return invalid('Invalid native arguments.'); }
    assert.equal(parsed.path, path);
    let result;
    try {
      result = await tool.execute('apply', parsed);
    } catch (e) {
      if (e.code || e instanceof assert.AssertionError || !/Could not find|occurrences|overlap|No changes|beyond end|must not be empty|cannot be empty/i.test(e.message)) throw e;
      return invalid(e.message);
    }
    assert(!result.isError);
    let content = result.content[0].text;
    if (reader) {
      if (content === before || content + '\n' === before) snapshots.set(path, before);
      if (arm !== 'stock') content = content.split('\n').map((s, i) => (i + (parsed.offset ?? 1)) + '| ' + s).join('\n');
    } else {
      assert.equal(typeof proposed, 'string');
      if (intended) assert.equal(proposed, intended.edits[0].newText);
      files[path] = proposed;
      snapshots.delete(path);
    }
    return { content };
  }
  return { files, apply };
}
