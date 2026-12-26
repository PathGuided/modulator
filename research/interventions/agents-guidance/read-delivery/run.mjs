// Inspect the request that Pi would send after one real fixture read.
// Scripted completions only. No shell execution or model client.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { computePackDigest } from '../../../../src/contracts/index.mjs';
import { inventory } from '../../../trials/agents.mjs';
import { runCases, scripted } from '../../uv-environment/host/scripted.mjs';
import { projects } from './projects.mjs';

const packsDir = resolve(import.meta.dirname, '../../../../packs');
const { rules } = inventory();
const eligible = rules.filter(r => r.when.event === 'tool_result' && r.when.tool?.includes('read'));
assert.deepEqual(Object.keys(projects).sort(), eligible.map(r => r.id).sort(), 'Check all explicit read triggers');
const cases = eligible.flatMap(r => [r.id + ':on', r.id + ':off']);

async function check(sdkDir, key, id) {
  const [ruleId, arm] = key.split(':');
  const rule = eligible.find(r => r.id === ruleId);
  const definition = JSON.parse(readFileSync(join(packsDir, 'stack', rule.pack, 'pack.json')));
  const packDigest = computePackDigest(definition);
  assert.equal(definition.digest, packDigest);
  const { path, files } = projects[ruleId];
  const cwd = resolve('project'), state = resolve('state');
  mkdirSync(cwd);
  mkdirSync(state);
  for (const [name, body] of Object.entries(files)) {
    const file = resolve(cwd, name);
    assert(file.startsWith(cwd + sep));
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body, { flag: 'wx' });
  }
  const source = files[path];
  assert(source);
  const tools = [
    {
      name: 'read', label: 'Read', description: 'Read one project file by relative path.',
      async execute(_id, args) {
        assert.equal(args.path, path);
        const text = readFileSync(join(cwd, path), 'utf8');
        return { content: [{ type: 'text', text }], details: {} };
      },
    },
    {
      name: 'bash', label: 'Unavailable', description: 'Commands are unavailable.',
      async execute() { throw Error('Unexpected command'); },
    },
  ];
  if (arm === 'off') process.env.PI_MODULATOR_DISABLE_RULES = ruleId;
  const { result, requests } = await scripted({
    sdkDir, id, cwd, state, packsDir, tools, prompt: 'Inspect ' + path + '.', steps: [['read', { path }]],
  });
  const read = result.messages.find(m => m.role === 'toolResult');
  const [content, ...notes] = read.content.map(b => b.text);
  assert.equal(content, source);
  const outgoing = requests[1].at(-1);
  assert.equal(outgoing.role, 'tool');
  assert.equal(outgoing.tool_call_id, 'call_0');
  assert.equal(outgoing.content, [source, ...notes].join('\n'));

  // Only the detected framework version can vary within a reminder.
  const pattern = new RegExp('^' + rule.tell.split('{framework_version}').map(RegExp.escape).join('[^\\n]+') + '$');
  const target = notes.filter(t => pattern.test(t));
  assert.equal(target.length, arm === 'on' ? 1 : 0, key + ' · ' + JSON.stringify(notes));
  const fileDigest = createHash('sha256').update(source).digest('hex');
  const other = notes.filter(t => !pattern.test(t));
  console.log(JSON.stringify({ ruleId, pack: rule.pack, packDigest, path, fileDigest, model: id, arm, target, other }));
}

await runCases(import.meta.filename, cases, check);
