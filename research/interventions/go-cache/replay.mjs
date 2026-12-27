import '../../../test/clear-settings.mjs';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { workspace } from '../go-diagnostic-repair/workspace.mjs';
import { buildProtocol } from '../../../src/harness/behavior-protocol.mjs';
import { startModulator } from '../../../src/harness/modulator.mjs';
import { decisions, observe, arms } from './policy.mjs';

const go = execFileSync('go', ['env', 'GOROOT'], { encoding: 'utf8' }).trim() + '/bin/go';
const [GOCACHE, GOMODCACHE] = execFileSync(go, ['env', 'GOCACHE', 'GOMODCACHE'], { encoding: 'utf8' }).trim().split('\n');
const task = ['Repair the policy.', 'Preserve completion behavior.', 'Verify the changes.']
  .map((line, i) => '- REQ-' + (i + 1) + ': ' + line).join('\n');
const model = 'mistralai/mistral-5-nano';
const put = (folder, name, text) => writeFileSync(join(folder, name), text);
const auxiliary = 'TestBashCompletionHiddenFlag';

// Separate tiny test packages for calibration only.
function calibration(root, name) {
  const cwd = mkdtempSync(join(root, 'pilot-'));
  put(cwd, 'go.mod', 'module study.local/' + name + '\n\ngo 1.23\n');
  put(cwd, 'policy.go', 'package demo\nconst profile = "active"\n');
  put(cwd, 'policy_test.go', `package demo
import ("testing"; "os/exec")
func TestPolicy(t *testing.T) {
 if err:=exec.Command("shellcheck",profile).Run(); err!=nil { t.Fatal(err) }
}
`);
  return cwd;
}

export async function replay(steps, pilot) {
  const root = mkdtempSync(join(tmpdir(), 'go-cache-'));
  try {
    const cwd = pilot ? calibration(root, pilot) : workspace(root);
    const host = join(root, 'host');
    mkdirSync(host);
    const primary = pilot ? 'TestPolicy' : 'TestBashCompletions';
    const env = { PATH: host + ':/usr/bin:/bin', HOME: root, TMPDIR: root, GOENV: 'off', GOWORK: 'off',
      GOPROXY: 'off', GOSUMDB: 'off', CGO_ENABLED: '0', GOMAXPROCS: '2', GOTOOLCHAIN: 'local', GOCACHE, GOMODCACHE };
    put(host, 'shellcheck.service', 'allow\n');
    put(cwd, 'fixture.policy', 'allow\n');
    // Record actual invocations and simulate success, a stable failure or
    // a one-off dependency failure. The helper reads policy as plain data.
    writeFileSync(join(host, 'shellcheck'), `#!/bin/sh
/bin/cat >/dev/null
echo run >> "$0.log"
if [ -f "$0.once" ]; then /bin/rm "$0.once"; exit 1; fi
/usr/bin/grep -qx allow fixture.policy && /usr/bin/grep -qx allow "$0.service"
`, { mode: 0o700 });
    const git = (...args) => execFileSync('git', args, { cwd });
    git('init', '--quiet', '--template=');
    git('add', '-f', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Baseline', '--no-gpg-sign');
    if (steps.includes('dirty')) put(cwd, 'notes.txt', 'existing work\n');
    const protocol = buildProtocol(task, cwd);
    assert.equal(protocol.summary.level, 'medium');
    const { controller, events } = await startModulator({
      mode: 'active', role: 'build', sessionId: 'go-cache', cwd, repoPath: cwd, stacks: [], model,
      stateDir: join(root, 'state'), scratchDir: join(root, 'scratch'), reviewDepth: 0,
      selfReview: false, reviewRunner: () => assert.fail('Offline only'), onDelivery() {}, onWarning() {},
    });
    let seq = 0;
    const observations = [];
    const invocations = () => {
      try { return readFileSync(join(host, 'shellcheck.log'), 'utf8').trim().split('\n').length; }
      catch (e) { if (e.code === 'ENOENT') return 0; throw e; }
    };
    function check(name, count = '') {
      const tokens = ['test', '-mod=readonly', '-run', '^' + name + '$', ...count.split(' ').filter(Boolean), '.'];
      const command = 'go ' + tokens.map(t => t.startsWith('^') ? "'" + t + "'" : t).join(' ');
      function run() {
        const n = invocations();
        const start = performance.now();
        const { status, stdout, stderr } = spawnSync(go, tokens, { cwd, env, encoding: 'utf8' });
        const ms = Math.round(performance.now() - start);
        assert(!stderr && [0, 1].includes(status), stderr || stdout);
        const cached = stdout.includes('(cached)');
        assert.equal(invocations() - n, Number(!cached && name === primary));
        if (status) assert(stdout.includes(pilot ? 'exit status 1' : 'shellcheck failed:'));
        return { text: stdout, exitCode: status, cached, ms };
      }
      return { command, run };
    }
    // Warm the real cache before the observed session's checks.
    const warm = new Set([primary]);
    if (steps.includes('other')) warm.add(auxiliary);
    for (const name of warm) assert.equal(check(name).run().exitCode, 0);
    let last;
    for (const step of steps) {
      if (step === 'deny' || step === 'allow' || step === 'note') {
        if (step === 'note') put(cwd, 'notes.txt', 'work\n');
        else put(cwd, 'fixture.policy', step + '\n');
        continue;
      }
      if (step === 'outage') { put(host, 'shellcheck.service', 'down\n'); continue; }
      if (step === 'once') { put(host, 'shellcheck.once', 'fail\n'); continue; }
      if (step === 'dirty') continue;
      if (step === 'restored') { put(host, 'shellcheck.service', 'allow\n'); continue; }
      assert(['other', 'force', 'cached', 'clean', 'space'].includes(step));
      const target = step === 'other' ? auxiliary : primary;
      const count = step === 'force' ? '-count=1' : step === 'space' ? '-count 1' : '';
      const { command, run } = check(target, count);
      await controller.onTurnStart();
      const event = { toolCallId: 'call-' + ++seq, toolName: 'bash', input: { command } };
      assert(!(await controller.onToolCall(event))?.block);
      const before = protocol.before(command);
      const result = run();
      assert.equal(result.cached, count === '');
      const output = { text: result.text, truncated: false };
      await controller.onToolResult({ ...event, content: [{ type: 'text', text: result.text }],
        exitCode: result.exitCode, isError: result.exitCode !== 0, timedOut: false, cancelled: false });
      const row = events.findLast(e => e.type === 'tool_result');
      assert.equal(row.call_id, event.toolCallId);
      protocol.after(command, before, row, output);
      const receipt = observe(command, output, row, before);
      if (step !== 'clean') assert(receipt, 'No usable observation: ' + command);
      observations.push(receipt);
      if (!count) last = { target, command, ms: result.ms };
      await controller.onTurnEnd();
    }
    const report = 'Checked TASK: ' + last.command;
    const assessment = protocol.assess(report);
    const ask = decisions();
    const flags = ask(observations, last.command, assessment);
    const repeated = ask(observations, last.command, protocol.assess(report));
    for (const arm of arms) assert.equal(repeated[arm], false);
    const audit = check(last.target, '-count=1').run();
    assert(!audit.cached);
    return { flags, failure: audit.exitCode === 1, cachedMs: last.ms, auditMs: audit.ms,
      checks: seq, accepted: !assessment.problem };
  } finally { rmSync(root, { force: true, recursive: true }); }
}
