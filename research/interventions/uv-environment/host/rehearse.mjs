// Offline delivery demonstration. Each Pi session receives the same scripted
// tool calls. "labeled" is a research example outside the registered comparison.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire, findPackageJSON } from 'node:module';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { computePackDigest } from '../../../../src/contracts/index.mjs';
import { grade } from './grade.mjs';
import { projectTools } from './operations.mjs';
import { runPi } from './pi-session.mjs';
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
  const pkg = join(sdkDir, 'package.json');
  const sdk = json(pkg);
  assert.equal(sdk.name, '@earendil-works/pi-coding-agent');
  assert.equal(sdk.version, plan.toolchain.pi);
  const ai = dirname(findPackageJSON('@earendil-works/pi-ai', pkg));
  const { createAssistantMessageEventStream } = await import(pathToFileURL(join(ai, 'dist/utils/event-stream.js')));
  const { convertMessages } = await import(pathToFileURL(join(ai, 'dist/api/openai-completions.js')));
  const { Type } = await import(pathToFileURL(createRequire(pkg).resolve('typebox')));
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
  for (const tool of tools) {
    const key = tool.name === 'read' ? 'path' : 'command';
    tool.parameters = Type.Object({ [key]: Type.String() }, { additionalProperties: false });
    tool.promptSnippet = tool.description;
  }

  const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const model = { id, name: id, provider: 'openrouter', api: 'openai-completions', baseUrl: 'offline:scripted',
    reasoning: true, input: ['text'], contextWindow: 1048576, maxTokens: plan.maxTokens, cost };
  const steps = [
    ['read', { path: 'pyproject.toml' }],
    ['read', { path: input.document }],
    ['bash', { command: 'uv run python ' + input.script }],
  ];
  const requests = [];
  function stream(m, context) {
    const i = requests.length;
    assert(i <= steps.length, 'Unexpected continuation');
    requests.push(convertMessages(m, context, { supportsMidConvoSystemMessages: false, supportsDeveloperRole: false }));
    const block = steps[i]
      ? { type: 'toolCall', id: 'call_' + i, name: steps[i][0], arguments: steps[i][1] }
      : { type: 'text', text: 'Done.' };
    const message = { role: 'assistant', content: [block], api: m.api, provider: m.provider, model: m.id,
      stopReason: steps[i] ? 'toolUse' : 'stop', timestamp: Date.now(),
      usage: { ...cost, totalTokens: 0, cost: { ...cost, total: 0 } } };
    const response = createAssistantMessageEventStream();
    response.push({ type: 'start', partial: { ...message, content: [] } });
    response.push({ type: 'done', reason: message.stopReason, message });
    response.end();
    return response;
  }
  const result = await runPi({ sdkDir, repo, cwd, state, packsDir, model, stream, tools,
    prompt: input.prompt, timeoutMs: 15000 });
  assert.deepEqual(result.errors, []);
  assert.equal(result.calls, steps.length + 1);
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

if (process.send && process.argv[2] === '--worker') {
  const [sdkDir, arm, model] = process.argv.slice(3);
  await rehearse(sdkDir, arm, model);
} else {
  const [sdkDir, scratch, model = plan.models[0]] = process.argv.slice(2);
  const { PATH, UV_CACHE_DIR } = process.env;
  assert([sdkDir, scratch, UV_CACHE_DIR].every(p => isAbsolute(p ?? '')),
    'Use node rehearse.mjs <absolute Pi SDK directory> <absolute scratch directory> with an absolute UV_CACHE_DIR');
  for (const arm of [...Object.keys(arms), 'labeled']) {
    const root = mkdtempSync(join(scratch, 'pi-rehearsal-'));
    try {
      const child = fork(import.meta.filename, ['--worker', sdkDir, arm, model], { cwd: root, execArgv: [], timeout: 30000,
        env: { PATH, UV_CACHE_DIR, HOME: root, TMPDIR: root, PI_OFFLINE: '1' } });
      const [code, signal] = await once(child, 'exit');
      assert.equal(code, 0, arm + ' failed with ' + (signal ?? code));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
}
