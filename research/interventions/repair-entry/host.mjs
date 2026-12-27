import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runSession } from '../../../src/harness/session.mjs';
import { openPiFileTools } from '../../../src/harness/pi-model.mjs';
import { resolveWorkloadThinking } from '../../../src/config/family-policy.mjs';
import { files, manifests, grade, readData } from '../review-repair-effort/services.mjs';

export const model = 'mistralai/mistral-5-nano';
const label = 'openrouter-mistral-contributor/' + model;
const commands = ['node test.mjs', 'git diff HEAD', 'git status --short', 'git diff --check', 'ls'];
import { limitShell, script, text, tool } from '../review-repair-effort/host.mjs';
const bash = (id, command) => tool(id, 'bash', { command });

export function effort(arm, call) {
  const [initial,later] = arm.split('-');
  const selected = call === 1 ? initial : later;
  const env = selected === 'low' ? {} : { PI_MODULATOR_REPAIR_THINKING: selected };
  const level = resolveWorkloadThinking(label, 'repair', 'low', { env }).thinking;
  assert.equal(level, selected);
  return level;
}

function restrict(create, project) {
  return root => create(root).map(t => ({ ...t, parse(call) {
    const input = t.parse(call);
    const path = input.path.replace(/^\/workspace\//, '').replace(/^\.\//, '');
    if (!Object.hasOwn(project, path) || (call.name !== 'read' && !path.endsWith('.json'))) {
      throw new Error('Read project files only and modify only existing JSON files.');
    }
    return { ...input, path };
  } }));
}

export async function session(service, arm, repair) {
  const root = mkdtempSync(join(tmpdir(), 'repair-level-'));
  const cwd = join(root, 'project');
  const runDir = join(root, 'run');
  const git = (...args) => execFileSync('git', args, { cwd, stdio: 'pipe' });
  const project = files(service);
  assert.equal(resolveWorkloadThinking(label, 'build', 'medium', { env: {} }).thinking,'low');
  const builder = [
    Object.entries(manifests(service.flawed)).filter(([k, v]) => v !== project[k])
      .map(([path, content], i) => tool('init' + i, 'write', { path, content })),
    [bash('test', 'node test.mjs')], [text('Configured the rollout and ran node test.mjs.')]
  ];
  const verdict = { verdict: 'needs-fix', findings: service.findings, summary: 'The rollout changes existing behavior.' };
  const review = [
    [bash('check', 'git diff HEAD')], [text(JSON.stringify(verdict))],
    [bash('again', 'git diff HEAD')], [text(JSON.stringify({ verdict: 'pass', findings: [], summary: 'No further findings.' }))]
  ];
  let calls = 0, start;
  try {
    mkdirSync(cwd);
    git('init', '-q', '-b', 'main');
    for (const [name, file] of Object.entries(project)) writeFileSync(join(cwd, name), file);
    git('add', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.com', 'commit', '-qm', 'Initial service');
    const result = await runSession({
      role: 'build', task: service.task + ' Only edit the existing JSON files. Use relative paths. Files: ' +
        Object.keys(project).join(', ') + '. The sandbox accepts only these exact bash commands: ' + commands.join(', ') + '.',
      model: label, mode: 'active', cwd, runDir, stateDir: join(root, 'state'), contextWindow: 1048576,
      complete: () => script(builder.shift()),
      reviewer: { model: label, complete: () => script(review.shift()) },
      repairComplete: async context => {
        if (!calls++) {
          start = Date.now();
          assert.deepEqual(readData(cwd, service), service.flawed);
          assert.equal(review.length, 2);
          assert.equal(builder.length, 0);
          for (const finding of service.findings) assert.ok(JSON.stringify(context.messages.at(-1)).includes(finding.summary));
          assert.ok(context.messages.some(m => m.role === 'toolResult' && m.toolCallId === 'test' && !m.isError));
        }
        const reply = await repair(context, effort(arm, calls), root);
        return { ...reply, content: reply.content.map(limitShell) };
      },
      signal: new AbortController().signal, spend: { usd: 0, limit: 0.25 }, minutes: Infinity,
      createFileTools: restrict(await openPiFileTools(), project)
    });
    assert.ok(!/auth failed/i.test(readFileSync(join(runDir, 'events.jsonl'), 'utf8')));
    assert.ok(calls && ['finished', 'blocked'].includes(result.outcome), result.reason ?? result.outcome);
    const { missed, regressions } = grade(service, readData(cwd, service));
    const finished = result.outcome === 'finished' && result.reviewed === true;
    return { mark: !missed && !regressions && finished ? 'P' : 'F', calls, finished, missed, regressions, ms: Date.now() - start };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
