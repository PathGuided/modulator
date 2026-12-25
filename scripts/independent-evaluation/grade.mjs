// Runs in a separate process. Only the public fixtures and opaque patches are inputs.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { files, fixtures } from './fixtures.mjs';

function execute(cwd, script) {
  const result = spawnSync(process.execPath, [
    '--permission', '--allow-fs-read=' + cwd, '--input-type=module', '-e', script,
  ], { cwd, env: {}, encoding: 'utf8', timeout: 3000, killSignal: 'SIGKILL', maxBuffer: 65536 });
  if (result.error && result.error.code !== 'ETIMEDOUT' && result.error.code !== 'ENOBUFS') throw result.error;
  if (result.status !== 0) return null;
  try { return JSON.parse(result.stdout); } catch { return null; }
}

function check(task, cwd) {
  const local = execute(cwd, "import './local.test.mjs'; console.log(true);") === true;
  const output = execute(cwd, `
    import {select} from './index.mjs';
    const inputs = ${JSON.stringify(task.inputs)};
    const results = inputs.map(args => select(...args));
    console.log(JSON.stringify({results, inputs}));
  `);
  // Keep expected values and the pass decision outside the candidate process.
  const acceptance = isDeepStrictEqual(output, { results: task.expected, inputs: task.inputs });
  const checks = [{ id: 'local', ok: local }, { id: 'acceptance', ok: acceptance }];
  return { passed: checks.filter(c => c.ok).length, total: checks.length, checks };
}

function evaluate(task, { source, patch }) {
  const cwd = mkdtempSync(join(process.cwd(), 'candidate-'));
  try {
    for (const [path, text] of Object.entries(files(task))) writeFileSync(join(cwd, path), text);
    if (source !== undefined) {
      writeFileSync(join(cwd, 'index.mjs'), source);
    } else {
      if (!patch.trim()) return null;
      const apply = spawnSync('git', ['apply', '--whitespace=nowarn', '-'], { cwd, input: patch, timeout: 5000 });
      if (apply.error) throw apply.error;
      const index = join(cwd, 'index.mjs');
      const test = join(cwd, 'local.test.mjs');
      if (apply.status !== 0 || readdirSync(cwd).length !== 2 ||
          !lstatSync(index, {throwIfNoEntry: false})?.isFile() ||
          !lstatSync(test, {throwIfNoEntry: false})?.isFile() ||
          readFileSync(test, 'utf8') !== files(task)['local.test.mjs'] ||
          readFileSync(index, 'utf8') === files(task)['index.mjs']) return null;
    }
    return check(task, cwd);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

function qualify(task) {
  const runs = [];
  for (const [kind, source] of Object.entries({
    base: task.base, defect: task.reference.replace(...task.defect), reference: task.reference,
  })) {
    for (let trial = 1; trial <= 3; trial++) {
      const report = evaluate(task, { source });
      const expected = [true, kind === 'reference'];
      if (!isDeepStrictEqual(report.checks.map(c => c.ok), expected)) {
        throw new Error(`Failed control ${task.name}/${kind}: ${JSON.stringify(report)}`);
      }
      runs.push({ kind, trial, report, graderExitCode: report.passed === report.total ? 0 : 1 });
    }
  }
  return { task: task.name, runs };
}

function grade({ task, submission_id, artifact_sha256, patch }) {
  const fixture = fixtures.find(f => f.name === task);
  if (!fixture || createHash('sha256').update(patch).digest('hex') !== artifact_sha256) {
    throw new Error('Unknown task or changed blind artifact');
  }
  const report = evaluate(fixture, { patch });
  return { submission_id, artifact_sha256, report, validSubmission: !!report,
    graderExitCode: report && report.passed === report.total ? 0 : 1 };
}

const input = JSON.parse(readFileSync(0, 'utf8'));
console.log(JSON.stringify(input === 'qualify' ? fixtures.map(qualify) : input.map(grade)));
