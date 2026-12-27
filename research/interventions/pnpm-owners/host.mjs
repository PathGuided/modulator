import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { detectStacks } from '../../../src/packs/detect-stacks.mjs';
import { runSession } from '../../../src/harness/session.mjs';
import { observe } from './owners.mjs';

Object.assign(process.env, {
  CI: 'true', COREPACK_ENABLE_NETWORK: '0', COREPACK_ENABLE_AUTO_PIN: '0',
  npm_config_offline: 'true', npm_config_ignore_scripts: 'true', npm_config_lockfile_only: 'true',
  npm_config_ignore_workspace_root_check: 'false', npm_config_update_notifier: 'false',
  npm_config_manage_package_manager_versions: 'false',
});

const env = { encoding: 'utf8' };
assert.equal(execFileSync('pnpm', ['--version'], env).trim(), '10.33.4');

function inventory(cwd, git) {
  const paths = git('ls-files', '-z').split('\0').filter(Boolean);
  if (paths.length > 128) return null;
  const files = {};
  let size = 0;
  for (const path of paths) {
    if (!/(?:^|\/)package\.json$|\.[cm]?[jt]s$/.test(path)) continue;
    const abs = join(cwd, path);
    const st = lstatSync(abs);
    size += st.size;
    if (!st.isFile() || realpathSync(abs) !== abs || st.size > 65536 || size > 524288) return null;
    files[path] = readFileSync(abs, 'utf8');
  }
  return files;
}

export async function execute({ files, command, kind }, stacks = ['pnpm']) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'dependency-')));
  const cwd = join(outer, 'repo'), runDir = join(outer, 'run');
  const git = (...args) => execFileSync('git', args, { ...env, cwd });
  try {
    mkdirSync(cwd);
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(cwd, path)), { recursive: true });
      writeFileSync(join(cwd, path), text);
    }
    git('init', '-qb', 'main');
    git('add', '-f', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--no-gpg-sign', '-qm', 'Initial workspace');
    assert.ok(detectStacks(cwd).some(item => item.stack === 'pnpm'));
    let reply = 0, received;
    const result = await runSession({
      role: 'build', mode: 'active', cwd, stacks, runDir, stateDir: join(outer, 'state'),
      task: 'Check whether the dependency can be added.', model: 'offline/scripted',
      minutes: Infinity, signal: new AbortController().signal, spend: { usd: 0, limit: 1 },
      complete: ({ messages }) => {
        reply++;
        if (reply === 1) return { role: 'assistant', stopReason: 'toolUse', timestamp: 0,
          content: [{ type: 'toolCall', id: 'probe', name: 'bash', arguments: { command } }] };
        received = messages.slice(2).flatMap(m => m.content.map(c => c.text)).join('\n');
        return { role: 'assistant', content: [{ type: 'text', text: 'No files changed.' }], stopReason: 'stop', timestamp: 0 };
      },
    });
    assert.equal(reply, 2, result.reason);
    assert.equal(result.outcome, 'blocked', result.reason);
    assert.match(result.reason, /without changing anything/);
    assert.equal(git('status', '--porcelain', '--ignored'), '');
    const log = readFileSync(join(runDir, 'events.jsonl'), 'utf8');
    assert.ok(!/auth failed/i.test(log));
    const event = JSON.parse(readFileSync(join(runDir, 'session.json'))).events.find(e => e.type === 'tool_result');
    assert.equal(event.command, command);
    assert.equal(event.exit_code, 1);
    const diagnostic = kind === 'single' ? 'ERR_PNPM_NO_OFFLINE_META' : 'ERR_PNPM_ADDING_TO_ROOT';
    assert.ok(event.output_excerpt.includes(diagnostic) && received.includes(diagnostic));
    const reminder = received.includes('pnpm stopped an add at the workspace root.');
    assert.equal(reminder, stacks.includes('pnpm') && kind !== 'single' && kind !== 'decoy');
    return { reminder, observation: reminder ? observe(event, () => inventory(cwd, git)) : null };
  } finally {
    rmSync(outer, { recursive: true, force: true });
  }
}
