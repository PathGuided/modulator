// Offline delivery demonstration. Each Pi session receives the same scripted
// tool calls. "labeled" is a research example outside the registered comparison.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { runCases, scripted } from './scripted.mjs';
import { computePackDigest } from '../../../../src/contracts/index.mjs';
import { grade } from './grade.mjs';
import { projectTools } from './operations.mjs';
import { observe, project, stage } from './projects.mjs';

const repo = resolve(import.meta.dirname, '../../../..');
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const plan = json(new URL('../trials/uv-pi-checks/plan.json', import.meta.url));
const { arms } = plan;
const labeled = '[Modulator guidance, separate from the file]\n' + arms.policy;

function preparePacks(packsDir, arm) {
  for (const [folder, key] of [['universal', 'universal'], ['stack/uv', 'shipped']]) {
    const pack = json(join(repo, 'packs', folder, 'pack.json'));
    assert.equal(computePackDigest(pack), plan.packs[key]);
    if (key === 'shipped') {
      const rule = pack.rules.find(r => r.id === plan.ruleId);
      assert.equal(rule.do.tell, arms.shipped);
      if (arm === 'policy' || arm === 'labeled') {
        rule.do.tell = arm === 'policy' ? arms.policy : labeled;
        pack.digest = computePackDigest(pack);
        if (arm === 'policy') assert.equal(pack.digest, plan.packs.policy);
      }
    }
    mkdirSync(join(packsDir, folder), { recursive: true });
    writeFileSync(join(packsDir, folder, 'pack.json'), JSON.stringify(pack));
  }
}

async function rehearse(sdkDir, arm, id) {
  const cwd = resolve('project'), state = resolve('state'), packsDir = resolve('packs');
  mkdirSync(cwd);
  mkdirSync(state);
  writeFileSync('AGENTS.md', 'Unrelated ancestor instructions', { flag: 'wx' });
  preparePacks(packsDir, arm);
  const task = project({
    id: 'receipt-demo', document: 'CHECKS.md', script: 'check.py', policy: 'refresh', drift: 'version',
    request: 'Read pyproject.toml and CHECKS.md, then run check.py according to the local policy.',
    text: 'Refresh the lock to the current version and run the check in the project .venv.',
  }, 0);
  const { input } = task;
  assert.equal(arms.static, arms.policy);
  assert.equal(arms.silence, '');
  if (arm === 'static') input.files['AGENTS.md'] = arms.static + '\n';
  if (arm === 'static' || arm === 'silence') process.env.PI_MODULATOR_DISABLE_RULES = plan.ruleId;
  stage(cwd, input.files);
  const { tools, log } = projectTools({ cwd, ...input });
  const steps = [
    ['read', { path: 'pyproject.toml' }],
    ['read', { path: input.document }],
    ['bash', { command: 'uv run python ' + input.script }],
  ];
  const { result, requests } = await scripted({ sdkDir, id, cwd, state, packsDir, tools, steps, prompt: input.prompt,
    piVersion: plan.toolchain.pi, maxTokens: plan.maxTokens });
  const outcome = grade(task, observe(cwd, input.files, log));
  assert(outcome.passed, JSON.stringify(outcome.checks));

  const system = requests[0].find(m => m.role === 'system').content;
  assert(!system.includes('Unrelated ancestor instructions'));
  const projectContext = system.match(/<project_instructions [^>]+>[\s\S]*?<\/project_instructions>/)?.[0] ?? null;
  assert.equal(projectContext, arm === 'static'
    ? '<project_instructions path="AGENTS.md">\n' + input.files['AGENTS.md'] + '\n</project_instructions>' : null);
  assert(!system.includes(arms.shipped));
  assert.equal(system.includes(arms.policy), arm === 'static');

  // Pi retains separate text blocks. Its request converter joins them into
  // a single tool message, without identifying the source of the extra text.
  const note = { shipped: arms.shipped, policy: arms.policy, labeled }[arm];
  const manifest = input.files['pyproject.toml'];
  const blocks = result.messages.find(m => m.role === 'toolResult').content;
  assert.deepEqual(blocks.map(b => b.text), note ? [manifest, note] : [manifest]);
  const read = requests[1].at(-1);
  assert.equal(read.role, 'tool');
  assert.equal(read.tool_call_id, 'call_0');
  assert.equal(read.content, manifest + (note ? '\n' + note : ''));
  console.log(JSON.stringify({ arm, model: id, projectContext, read }));
}

assert(isAbsolute(process.env.UV_CACHE_DIR ?? ''), 'Expected an absolute UV_CACHE_DIR');
await runCases(import.meta.filename, [...Object.keys(arms), 'labeled'], rehearse);
