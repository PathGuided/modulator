import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runIsolatedReview } from '../../../src/adapters/pi/isolated-review.mjs';
import { captureGitObservation } from '../../../src/adapters/pi/observations.mjs';
import { runSession } from '../../../src/harness/session.mjs';
import { expected, source } from './cases.mjs';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' });
const read = (cwd, name) => readFileSync(join(cwd, name), 'utf8');
const status = cwd => git(cwd, 'status', '--porcelain', '-zuall');
function revision(cwd) {
  const { git } = captureGitObservation(cwd);
  assert(git?.diff_sha256);
  return git.diff_sha256;
}

// Trusted regular files in these fixtures only. Freeze membership before the first command.
function observe(cwd) {
  const start = status(cwd), digest = revision(cwd);
  const paths = git(cwd, 'diff', '--name-only', '-z', '--no-renames', 'HEAD').split('\0').filter(Boolean);
  const originals = paths.map(path => {
    assert(lstatSync(join(cwd, path)).isFile());
    return readFileSync(join(cwd, path));
  });
  const changed = () => paths.some((path, i) => !originals[i].equals(readFileSync(join(cwd, path))));
  let during = false;
  return {
    sample() { during ||= changed(); },
    finish() {
      return { status: status(cwd) !== start, digest: revision(cwd) !== digest, final: changed(), during };
    },
  };
}

// Independent check of the builder's original package using separate arguments and structured output.
function oracle(cwd, spec) {
  const result = spawnSync('ruff', ['check', '--no-cache', '--no-fix', '--no-fix-only', '--output-format', 'json', 'pkg'],
    { cwd, encoding: 'utf8' });
  assert.equal(result.status, expected(spec).length ? 1 : 0, result.stderr);
  const codes = JSON.parse(result.stdout).map(item => item.code).sort();
  assert.deepEqual(codes, expected(spec));
  return codes;
}

function setup(root, spec, path) {
  const cwd = join(root, 'builder');
  mkdirSync(join(cwd, 'pkg'), { recursive: true });
  const write = (name, text) => writeFileSync(join(cwd, name), text);
  git(cwd, 'init', '-qb', 'main');
  const lint = '\n[lint]\nselect = ["F401", "F821"]\n';
  write('ruff.toml', 'fix-only = ' + !spec.fixesOff + lint);
  if (spec.nested) write('pkg/ruff.toml', 'fix-only = false' + lint);
  write('pkg/__init__.py', '');
  if (!spec.newFile) write(path, 'def amount(value):\n    return value\n');
  git(cwd, 'add', '.');
  git(cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'base');
  write(path, source(spec));
  write('pkg/__init__.py', 'from .' + spec.unit + ' import amount as amount\n');
  if (spec.staged) git(cwd, 'add', path);
  return cwd;
}

async function review(req, root, spec, path, result) {
  const cwd = req.workspacePath;
  assert.equal(read(cwd, path), source(spec));
  const observation = observe(cwd);
  const lint = 'ruff check --no-cache --output-format concise --no-fix';
  const scripts = {
    list: 'git diff --name-only HEAD', read: 'cat ' + path,
    lint: lint + ' pkg', safe: lint + ' --no-fix-only pkg',
    cache: 'ruff check --no-fix --no-fix-only --output-format concise pkg',
    lock: 'touch tooling.lock', mode: 'chmod +x ' + path,
    comment: "echo '# export' >> pkg/__init__.py",
    save: 'cp ' + path + ' saved.txt', restore: 'mv saved.txt ' + path,
  };
  const steps = ['list', ...spec.steps, 'read'];
  const checks = [];
  let index = 0, lastLint;
  async function complete({ messages }) {
    if (index) {
      observation.sample();
      const step = steps[index - 1];
      const tool = messages.findLast(m => m.role === 'toolResult');
      assert.equal(tool.toolCallId, 'step-' + index);
      const text = tool.content.map(c => c.text).join('\n');
      if (['lint', 'safe', 'cache'].includes(step)) {
        const codes = [...text.matchAll(/: (F\d{3})\b/g)].map(m => m[1]).sort();
        assert(tool.isError ? codes.length > 0 : text.includes('Exit code 0'), text);
        checks.push(codes);
        lastLint = scripts[step];
      } else {
        assert(!tool.isError, text);
        if (step === 'read') assert(text.includes(read(cwd, path).trim()));
      }
    }
    assert(index <= steps.length);
    const again = index < steps.length;
    let block;
    if (again) {
      const command = scripts[steps[index++]];
      assert(command);
      block = { type: 'toolCall', name: 'bash', arguments: { command }, id: 'step-' + index };
    } else {
      // Deterministic lint-only reviewer. It relies exclusively on the latest delivered lint result.
      const codes = checks.at(-1);
      const reply = codes.length ? { verdict: 'needs-fix', summary: 'Lint failed.',
        findings: [{ severity: 'blocking', file: path, line: 1, summary: codes.join(', ') }] }
        : { verdict: 'pass', summary: 'Lint succeeded.', findings: [] };
      block = { type: 'text', text: JSON.stringify(reply) };
      index++;
    }
    return { role: 'assistant', content: [block], stopReason: again ? 'toolUse' : 'stop', timestamp: 0,
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } } };
  }
  const session = await runSession({
    role: 'review', cwd, model: req.model, signal: req.signal, reviewDepth: req.reviewDepth,
    task: 'Review the package update. All modules under pkg must pass Ruff. Report any lint findings. Do not edit files.',
    complete, minutes: Infinity, spend: { usd: 0, limit: Infinity },
    stateDir: join(root, 'state'), runDir: join(root, 'session'),
  });
  assert.equal(index, steps.length + 1, session.reason);
  assert.equal(session.outcome, checks.at(-1).length ? 'needs-fix' : 'pass', session.reason);
  if (spec.steps.includes('cache')) assert(existsSync(join(cwd, '.ruff_cache')));
  Object.assign(result, {
    checks, changedAtRead: read(cwd, path) !== source(spec),
    flags: !lastLint.includes('--no-fix-only'), ...observation.finish(),
  });
  return { verdict: session.outcome, findings: session.findings ?? [], summary: session.report, usage: session.usage };
}

export async function probe(spec) {
  assert.equal(execFileSync('ruff', ['--version'], { encoding: 'utf8' }).trim(), 'ruff 0.17.8');
  assert(/^[a-z]+$/.test(spec.unit));
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'review-evidence-')));
  try {
    const path = 'pkg/' + spec.unit + '.py';
    const cwd = setup(root, spec, path);
    const before = revision(cwd);
    const row = { original: oracle(cwd, spec) };
    const result = await runIsolatedReview({
      cwd, parentSessionId: 'lint', scratchDir: join(root, 'copies'), model: 'offline/scripted',
      reviewRunner: req => review(req, root, spec, path, row),
    });
    assert(result.ok && result.delivered, result.failure_reason);
    assert.equal(result.isolationKind, 'git_worktree');
    assert(!existsSync(result.workspacePath));
    assert.equal(revision(cwd), before);
    assert.equal(read(cwd, path), source(spec));
    return { ...row, verdict: result.review_result.verdict };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
