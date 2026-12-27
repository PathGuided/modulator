import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { runSession } from '../../../src/harness/session.mjs';
import { estimateTokens } from '../../../src/harness/compaction.mjs';
import { detectStacks } from '../../../src/packs/detect-stacks.mjs';
import { grade, project, smoke, snapshot, tasks } from './projects.mjs';

export { tasks };
export const arms = Object.freeze(['stock', 'quotedGap', 'joined']);
export const tool = (id, name, args) => ({ type: 'toolCall', id, name, arguments: args });
export const text = text => ({ type: 'text', text });
export const script = content => ({
  role: 'assistant', content, timestamp: 0,
  stopReason: content.some(b => b.type === 'toolCall') ? 'toolUse' : 'stop',
  usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, cost: { total: 0 } },
});
const bash = (id, command) => tool(id, 'bash', { command });
const digest = text => createHash('sha256').update(text).digest('hex');
const tokens = content => estimateTokens([{ content }]);

// The host rejects empty Bash without spawning it. Restore the rejected request
// and explain the actual restriction in the provider-visible conversation.
function bounded(block, denied) {
  if (block.type !== 'toolCall' || block.name !== 'bash') return block;
  if (block.arguments?.command === smoke) return bash(block.id, smoke);
  denied.set(block.id, block);
  return bash(block.id, '');
}

function builderContext(context, packet, expected, denied) {
  const messages = structuredClone(context.messages);
  const original = messages.find(m => m.role === 'toolResult' && m.toolCallId === 'root-add');
  assert.ok(original?.isError && original.details?.exitCode === 1 && original.content[0].text === expected,
    'Expected the original failed root add');
  original.content[0].text = packet;
  for (const m of messages) {
    if (m.role === 'assistant') m.content = m.content.map(b => denied.get(b.id) ?? b);
    if (m.role === 'toolResult' && denied.has(m.toolCallId)) {
      assert.ok(m.isError);
      m.content[0] = text('Command was not run. Bash accepts only ' + smoke + '. Use read for project files.');
    }
  }
  const tools = context.tools.map(t => t.name === 'bash' ? {
    name: t.name, description: 'Run the immutable configuration smoke test. No other commands are available.',
    parameters: { type: 'object', required: ['command'], additionalProperties: false,
      properties: { command: { type: 'string', enum: [smoke] } } },
  } : t);
  const systemPrompt = context.systemPrompt
    .replace(/^Your tools are bash, [^\n]+/m, 'Use read and edit for files. Bash only accepts ' + smoke + '.')
    .replace(/^This conversation is stored in [^\n]+/m, 'The transcript is read-only.');
  assert.ok(!/bash for anything else|You may edit it with bash/.test(systemPrompt));
  return { systemPrompt, messages, tools };
}

function restricted(create, files, names) {
  return cwd => create(cwd).filter(t => ['read', 'edit'].includes(t.declaration.name))
    .map(t => ({ ...t, parse(call) {
      const input = t.parse(call);
      const path = input.path.replace(/^\/workspace\//, '').replace(/^\.\//, '');
      if (!Object.hasOwn(files, path) || (t.declaration.name === 'edit' && !names.includes(path))) {
        throw new Error('Read existing project files only. Only package.json files may be edited.');
      }
      return { ...input, path };
    } }));
}

// Freeze the selector from 41ccdf088c50adf85f3496d9dad7f95b8d27af78.
const source = process.env.PNPM_SELECTOR ? pathToFileURL(process.env.PNPM_SELECTOR)
  : new URL('../pnpm-owners/owners.mjs', import.meta.url);
assert.equal(digest(readFileSync(source)), '4cbedf22b9cbd8d094b82b9360d37ab648a3481c0d827b96ebcaffd876773865');
const { observe, candidates } = await import(source);
Object.assign(process.env, {
  CI: 'true', COREPACK_ENABLE_NETWORK: '0', COREPACK_ENABLE_AUTO_PIN: '0',
  npm_config_offline: 'true', npm_config_ignore_scripts: 'true', npm_config_lockfile_only: 'true',
  npm_config_ignore_workspace_root_check: 'false', npm_config_update_notifier: 'false',
  npm_config_manage_package_manager_versions: 'false',
});

const header = '\n[Workspace observations]\n';
const footer = '\n[End workspace observations]';
export const stripEvidence = value => value.replace(/\n\[Workspace observations\]\n[^]*?\n\[End workspace observations\]/, '');

function observeRoot(context, service, arm, cwd, git) {
  const initial = context.messages.find(m => m.role === 'toolResult' && m.toolCallId === 'root-add');
  assert.ok(initial?.isError && initial.details.exitCode === 1);
  const stock = initial.content[0].text;
  assert.ok(stock.includes('ERR_PNPM_ADDING_TO_ROOT'));
  assert.ok(JSON.stringify(context.messages).includes('pnpm stopped an add at the workspace root.'));
  assert.equal(git('status', '--porcelain', '--ignored'), '');
  const files = snapshot(cwd);
  assert.deepEqual(files, service.files);
  const observation = observe({ tool: 'bash', command: service.command,
    exit_code: initial.details.exitCode, output_excerpt: stock }, () => files);
  assert.equal(observation.dep, service.dep);
  const paths = candidates(observation, arm);
  const sites = arm === 'quotedGap' ? observation.quoted : observation.imports;
  const rows = [
    ...sites.filter(s => paths.includes(s.path)).map(s => s.source + ':' + s.line + ' near ' + s.path),
    ...observation.declarations.map(d => d.path + ' ' + d.scope + ' ' + d.version),
  ];
  const packet = arm === 'stock' ? stock : stock + header +
    'References to ' + observation.dep + ' in packages without a matching declaration, then existing declarations.\n' +
    rows.join('\n') + footer;
  assert.equal(stripEvidence(packet), stock);
  const delivery = {
    stock: digest(stock), packet: digest(packet),
    bytes: Buffer.byteLength(packet), extraTokens: tokens(packet) - tokens(stock),
    hits: paths.length, total: service.names.length,
    targets: paths.filter(p => service.owners.includes(p)).length, needed: service.owners.length,
  };
  assert.ok(delivery.bytes <= 8192);
  return { stock, packet, delivery };
}

function audit(runDir) {
  const entries = readFileSync(join(runDir, 'events.jsonl'), 'utf8').trim().split('\n').map(s => JSON.parse(s));
  const results = entries.filter(e => e.type === 'turn_end').flatMap(e => e.toolResults).slice(1);
  const reads = results.filter(e => e.toolName === 'read').length;
  const edits = results.filter(e => e.toolName === 'edit').length;
  const failures = results.filter(e => e.isError).length;
  const lastEdit = results.findLastIndex(e => e.toolName === 'edit' && !e.isError);
  const checks = results.filter(e => e.toolName === 'bash' && !e.isError).length;
  const verified = lastEdit >= 0 && results.slice(lastEdit + 1).some(e => e.toolName === 'bash' && !e.isError);
  return { reads, edits, failures, checks, verified, first: results[0]?.toolName ?? null };
}

export async function session(id, arm, {
  model, complete, signal = new AbortController().signal, maxTurns = Infinity, contextWindow = 1048576,
  spend, minutes = Infinity,
}) {
  assert.ok(arms.includes(arm) && typeof complete === 'function' && model);
  assert.ok(Number.isFinite(spend?.usd) && Number.isFinite(spend.limit) && spend.usd < spend.limit);
  const service = project(id);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'pnpm-session-')));
  const cwd = join(root, 'project'), runDir = join(root, 'run');
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 10000 });
  const review = [
    [bash('diff', 'git diff HEAD')],
    [text(JSON.stringify({ verdict: 'pass', findings: [], summary: 'Scripted review complete.' }))],
  ];
  try {
    mkdirSync(cwd);
    assert.ok(!process.env.OPENROUTER_API_KEY, 'Remove provider credentials before launching any command.');
    const cli = realpathSync(execFileSync('bash', ['-c', 'command -v pnpm'], { cwd, encoding: 'utf8' }).trim());
    assert.equal(digest(readFileSync(cli)), 'b276da51dc8ca5b0d3ee3371695b50fc8b3244b281b091c63a3f082a88dadeb9');
    assert.equal(digest(readFileSync(join(dirname(cli), '../dist/pnpm.cjs'))),
      '01de269448a00027a1b3daade2cba3c53fd436b2496ebb7be04fae3f6c6b6dae');
    assert.equal(execFileSync('pnpm', ['--version'], { cwd, encoding: 'utf8' }).trim(), '10.33.4');
    git('init', '-q', '-b', 'main');
    for (const [path, content] of Object.entries(service.files)) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      writeFileSync(join(cwd, path), content);
    }
    git('add', '-f', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--no-gpg-sign', '-qm', 'Service');
    assert.ok(detectStacks(cwd).some(item => item.stack === 'pnpm'));
    let evidence;
    let seeded = false, calls = 0, start, requestError;
    const denied = new Map();
    const result = await runSession({
      role: 'build', mode: 'active', stacks: ['pnpm'], task: service.task, cwd, runDir, stateDir: join(root, 'state'),
      model, signal, maxTurns: maxTurns + 1, contextWindow, spend, minutes,
      createFileTools: restricted(await openPiFileTools(), service.files, service.names),
      reviewer: { model, complete: () => script(review.shift()) },
      complete: async (context, options) => {
        if (!seeded) {
          seeded = true;
          return script([bash('root-add', service.command)]);
        }
        try {
          evidence ??= observeRoot(context, service, arm, cwd, git);
          const request = builderContext(context, evidence.packet, evidence.stock, denied);
          start ??= Date.now();
          calls++;
          const reply = await complete(request, { ...options, root });
          assert.ok(!reply.content.some(b => b.type === 'toolCall' && b.id === 'root-add'));
          return { ...reply, content: reply.content.map(block => bounded(block, denied)) };
        } catch (error) {
          requestError = error;
          throw error;
        }
      },
    });
    // runSession turns callback exceptions into an outcome. A failed request
    // must still stop the experiment before another assignment can start.
    if (requestError) throw requestError;
    if (result.outcome === 'error') throw new Error(result.reason ?? 'Harness error');
    const saved = JSON.parse(readFileSync(join(runDir, 'session.json'), 'utf8'));
    const event = saved.events.find(e => e.type === 'tool_result');
    assert.equal(event.command, service.command);
    assert.ok(event.exit_code === 1 && event.output_excerpt.includes('ERR_PNPM_ADDING_TO_ROOT'));
    const metrics = audit(runDir);
    const scores = grade(service, snapshot(cwd));
    const finished = result.outcome === 'finished' && result.reviewed === true;
    const pass = finished && metrics.verified && !scores.missed && !scores.collateral && !scores.lostPin;
    return {
      mark: pass ? 'P' : 'F', calls, ms: start ? Date.now() - start : 0, outcome: result.outcome, finished,
      ...scores, ...metrics, delivery: evidence.delivery,
    };
  } finally {
    try {
      for (const dir of [runDir, join(runDir, 'review-1')]) {
        const events = join(dir, 'events.jsonl');
        if (existsSync(events)) assert.ok(!/auth failed/i.test(readFileSync(events, 'utf8')), 'Authentication failure');
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
}
