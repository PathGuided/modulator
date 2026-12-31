import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  analyzeAbResults,
  assertSandboxExecAvailable,
  auditRunContamination,
  buildSeatbeltReadDenyProfile,
  buildSummaryData,
  collectAllowedScratchDirs,
  parseAbArgs,
  parseSandboxDenyRead,
  renderAbAnalysisReport,
  stageIsolatedSpec,
  summarizeResults,
  validateRunOptions,
} from '../scripts/ab.mjs';

const AB_SCRIPT = fileURLToPath(new URL('../scripts/ab.mjs', import.meta.url));

function sha256Hex(content) {
  return createHash('sha256').update(content).digest('hex');
}

function makeStarterRepo(dir) {
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src', 'index.mjs'), 'export const value = 1;\n', 'utf8');
}

test('ab.mjs spec isolation: stages read-only spec.md outside host sibling dirs, preserves parity, records specSha256, and cleans up unless --keep', t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'pi-ab-spec-iso-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const starter = join(root, 'starter');
  makeStarterRepo(starter);

  // Host directory holding spec.md next to sensitive sibling grader/ and artifacts/ dirs.
  const hostTaskDir = join(root, 'examples', 'pg17-sysver');
  const graderDir = join(hostTaskDir, 'grader');
  const artifactsDir = join(hostTaskDir, 'artifacts');
  mkdirSync(graderDir, { recursive: true });
  mkdirSync(artifactsDir, { recursive: true });

  const specContent = '# PG17 Isolation Spec\n\n### REQ-1: Export value = 2\n';
  const rawSpecPath = join(hostTaskDir, 'spec.md');
  writeFileSync(rawSpecPath, specContent, 'utf8');
  writeFileSync(join(artifactsDir, 'profiled.patch'), 'diff --git a/secret b/secret\n', 'utf8');

  const checkScript = join(graderDir, 'check.mjs');
  writeFileSync(
    checkScript,
    `import { readFileSync, writeFileSync } from 'node:fs';
const ok = readFileSync('src/index.mjs', 'utf8').includes('value = 2');
writeFileSync(process.env.AB_CHECK_REPORT, JSON.stringify({
  passed: ok ? 1 : 0,
  total: 1,
  checks: [{ id: 'c1', ok, detail: ok ? 'updated' : 'not updated' }],
}));
process.exit(ok ? 0 : 1);
`,
    'utf8',
  );

  const tasksFile = join(root, 'tasks.json');
  writeFileSync(
    tasksFile,
    JSON.stringify({
      tasks: [
        {
          name: 'iso-task',
          role: 'build',
          repo: starter,
          spec: rawSpecPath,
          prompt: 'Implement the requirements in the specification.',
          check: `node ${JSON.stringify(checkScript)}`,
        },
      ],
    }),
    'utf8',
  );

  const observedFile = join(root, 'observed.jsonl');
  const fakePi = join(root, 'fake-pi.mjs');
  writeFileSync(
    fakePi,
    `#!/usr/bin/env node
import { appendFileSync, chmodSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const args = process.argv.slice(2);
const prompt = args.at(-1) || '';
const specFlagIdx = args.indexOf('--modulator-spec');
const flagSpecPath = specFlagIdx >= 0 ? args[specFlagIdx + 1] : null;
const promptMatch = /Read the specification at ([^\\n]+)\\.(?:\\n|$)/.exec(prompt);
const promptSpecPath = promptMatch ? promptMatch[1] : null;
const activeSpecPath = flagSpecPath || promptSpecPath;

for (const key of ['AB_TASK_DIR', 'AB_RUN_DIR', 'AB_CHECK_REPORT', 'AB_RESULT_FILE',
                   'MODULATOR_ROLE', 'MODULATOR_STATE_DIR']) {
  if (key in process.env) throw new Error('Inherited ' + key);
}
const stat = activeSpecPath ? statSync(activeSpecPath) : null;
const siblings = activeSpecPath ? readdirSync(dirname(activeSpecPath)).sort() : [];
const specBytes = activeSpecPath ? readFileSync(activeSpecPath, 'utf8') : null;

appendFileSync(${JSON.stringify(observedFile)}, JSON.stringify({
  isProfiled: args.includes('--modulator-profile'),
  flagSpecPath,
  promptSpecPath,
  prompt,
  cwd: process.cwd(),
  mode: stat ? (stat.mode & 0o777) : null,
  siblings,
  specBytes,
  dirMode: statSync(dirname(activeSpecPath)).mode & 0o777,
}) + '\\n');

if (process.env.TEST_LINK_SPEC_DIR) {
  const dir = dirname(activeSpecPath);
  chmodSync(dir, 0o700);
  chmodSync(activeSpecPath, 0o600);
  rmSync(dir, { recursive: true });
  symlinkSync(process.env.TEST_LINK_SPEC_DIR, dir, 'junction');
} else if (process.env.TEST_CHANGE_SPEC) {
  chmodSync(activeSpecPath, 0o600);
  writeFileSync(activeSpecPath, 'changed');
}
writeFileSync('src/index.mjs', 'export const value = 2;\\n', 'utf8');
console.log(JSON.stringify({
  type: 'message_end',
  message: {
    role: 'assistant',
    content: [
      { type: 'toolCall', id: 'tc-1', name: 'read', arguments: { path: activeSpecPath } },
      { type: 'toolCall', id: 'tc-2', name: 'edit', arguments: { path: 'src/index.mjs' } },
    ],
    usage: { input: 50, output: 10, cost: { total: 0.001 } },
  },
}));
console.log(JSON.stringify({ type: 'turn_end' }));
`,
    'utf8',
  );
  chmodSync(fakePi, 0o755);

  // 1. Default run (without --keep): stages isolated read-only spec.md and cleans up temp dir
  const outDefault = join(root, 'out-default');
  execFileSync(
    process.execPath,
    [
      AB_SCRIPT, 'run',
      '--tasks', tasksFile,
      '--model', 'test/model',
      '--arms', 'vanilla,profiled',
      '--pi', fakePi,
      '--out', outDefault,
    ],
    { encoding: 'utf8', env: {
      ...process.env, AB_TASK_DIR: hostTaskDir, AB_RUN_DIR: graderDir,
      AB_CHECK_REPORT: checkScript, AB_RESULT_FILE: rawSpecPath,
      MODULATOR_ROLE: 'chat', MODULATOR_STATE_DIR: artifactsDir,
    } },
  );

  const observations = readFileSync(observedFile, 'utf8')
    .trim()
    .split('\n')
    .map(line => JSON.parse(line));
  assert.equal(observations.length, 2);

  const expectedSha = sha256Hex(specContent);
  for (const obs of observations) {
    const activePath = obs.flagSpecPath ?? obs.promptSpecPath;
    assert.ok(activePath, 'expected a staged spec path');
    assert.equal(basename(activePath), 'spec.md');
    assert.notEqual(activePath, rawSpecPath);
    assert.ok(!obs.prompt.includes(hostTaskDir), 'prompt must not leak original spec parent dir');
    assert.ok(!activePath.startsWith(hostTaskDir), 'staged spec must be outside original spec parent dir');
    assert.ok(!activePath.startsWith(obs.cwd), 'staged spec must be outside workDir');
    assert.ok(!activePath.startsWith(outDefault), 'staged spec must be outside outDir');
    assert.deepEqual(obs.siblings, ['spec.md'], 'staged spec directory must contain ONLY spec.md');
    assert.equal(obs.mode, 0o444, 'staged spec must be read-only (0444)');
    assert.equal(obs.specBytes, specContent);
    if (process.platform !== 'win32') assert.equal(obs.dirMode, 0o500);
    // Cleaned up after run without --keep
    assert.equal(existsSync(dirname(activePath)), false, 'staged spec temp dir must be cleaned up');
  }

  for (const arm of ['vanilla', 'profiled']) {
    const res = JSON.parse(readFileSync(join(outDefault, 'iso-task', `${arm}-1`, 'result.json'), 'utf8'));
    assert.equal(res.pass, true);
    assert.equal(res.specSha256, expectedSha);
    assert.deepEqual(res.sandboxDenyRead, []);
    assert.equal(res.contaminationAudit.clean, true);
    assert.equal(res.contaminationAudit.checkedCalls, 2);
    assert.deepEqual(res.contaminationAudit.suspiciousCalls, []);
  }

  // 2. With --keep: staged spec temp dir is preserved
  const observedKeep = join(root, 'observed-keep.jsonl');
  const fakePiKeep = join(root, 'fake-pi-keep.mjs');
  writeFileSync(
    fakePiKeep,
    readFileSync(fakePi, 'utf8').replace(JSON.stringify(observedFile), JSON.stringify(observedKeep)),
    'utf8',
  );
  chmodSync(fakePiKeep, 0o755);

  const outKeep = join(root, 'out-keep');
  const keepLog = execFileSync(
    process.execPath,
    [
      AB_SCRIPT, 'run',
      '--tasks', tasksFile,
      '--model', 'test/model',
      '--arms', 'vanilla',
      '--pi', fakePiKeep,
      '--out', outKeep,
      '--keep',
    ],
    { encoding: 'utf8' },
  );

  const [keepObs] = readFileSync(observedKeep, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  const keptSpecDir = dirname(keepObs.promptSpecPath);
  assert.equal(dirname(keptSpecDir), realpathSync(tmpdir()));
  assert.match(basename(keptSpecDir), /^modulator-ab-spec-[a-zA-Z0-9]+$/);
  t.after(() => rmSync(keptSpecDir, { recursive: true, force: true }));
  assert.equal(existsSync(keepObs.promptSpecPath), true, '--keep should retain staged spec file');
  assert.equal(statSync(keepObs.promptSpecPath).mode & 0o777, 0o444);

  assert.ok(keepLog.includes(keptSpecDir));

  const changedOut = join(root, 'changed');
  execFileSync(process.execPath, [
    AB_SCRIPT, 'run', '--tasks', tasksFile, '--model', 'test/model', '--arms', 'vanilla',
    '--pi', fakePi, '--out', changedOut, '--review-repair', '--review-repair-arms', 'vanilla',
  ], { env: { ...process.env, TEST_CHANGE_SPEC: '1' } });
  const changed = JSON.parse(readFileSync(join(changedOut, 'iso-task', 'vanilla-1', 'result.json')));
  assert.equal(changed.exitReason, 'spec_changed');
  assert.equal(changed.phases.review.skipped, true);
  assert.equal(changed.pass, false);
  assert.deepEqual(changed.contaminationAudit.problems, ['staged_spec_changed']);
  assert.equal(readFileSync(rawSpecPath, 'utf8'), specContent);

  // A replacement directory link must never redirect cleanup into a different spec.
  const other = join(root, 'other');
  mkdirSync(other);
  const otherSpec = join(other, 'spec.md');
  writeFileSync(otherSpec, 'unrelated');
  chmodSync(otherSpec, 0o444);
  try {
    const linkedOut = join(root, 'linked');
    execFileSync(process.execPath, [
      AB_SCRIPT, 'run', '--tasks', tasksFile, '--model', 'test/model', '--arms', 'vanilla',
      '--pi', fakePi, '--out', linkedOut,
    ], { env: { ...process.env, TEST_LINK_SPEC_DIR: other } });
    const linked = JSON.parse(readFileSync(join(linkedOut, 'iso-task', 'vanilla-1', 'result.json')));
    assert.equal(linked.exitReason, 'spec_changed');
    assert.equal(statSync(otherSpec).mode & 0o777, 0o444);
  } finally {
    chmodSync(otherSpec, 0o600);
  }

  assert.throws(() => stageIsolatedSpec({ specRaw: 'README.md', tasksDir: root, workDir: starter }),
    /Task spec file does not exist/);
  assert.throws(() => stageIsolatedSpec({ specRaw: ' ', tasksDir: root, workDir: starter }),
    /non-empty task spec/);
  assert.throws(() => stageIsolatedSpec({
    specRaw: rawSpecPath, tasksDir: root, workDir: starter, outDir: tmpdir(),
  }), /Choose a TMPDIR/);

  // Missing spec fails closed
  assert.throws(
    () => stageIsolatedSpec({ specRaw: join(root, 'does-not-exist.md'), tasksDir: root, workDir: starter }),
    /Task spec file does not exist/,
  );
});

test('ab.mjs contamination audit: rejects absent or partial evidence and follows command paths', t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'pi-ab-evidence-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const workDir = join(root, 'work');
  const grader = join(root, 'private grader');
  mkdirSync(workDir);
  mkdirSync(grader);
  symlinkSync(grader, join(workDir, 'shortcut'), 'dir');
  const eventsPath = join(root, 'events.jsonl');
  const audit = () => auditRunContamination({ eventsPath, workDir, forbiddenPaths: [grader] });
  assert.deepEqual(audit().problems, ['missing_events']);
  writeFileSync(eventsPath, '  \n');
  assert.deepEqual(audit().problems, ['empty_events']);
  writeFileSync(eventsPath, '{"type":"tool_execution_start","toolCallId":"x"}\n');
  assert.deepEqual(audit().problems, ['missing_arguments']);
  writeFileSync(eventsPath, JSON.stringify({
    type: 'message_end', message: { role: 'assistant', content: [
      { type: 'toolCall', id: 'x', name: 'read', arguments: { path: 'safe.txt' } },
    ] },
  }), { flag: 'a' });
  assert.equal(audit().clean, true);
  const calls = [
    ['read', { path: 'shortcut/test.txt' }],
    ['bash', { command: 'cat shortcut/test.txt' }],
    ['bash', { command: 'cat "./../private grader/answer"' }],
    ['bash', { command: "cat 'src/../../private grader/answer'" }],
    ['private-token', { path: join(grader, 'secret') }],
  ];
  writeFileSync(eventsPath, calls.map(([toolName, args]) =>
    JSON.stringify({ type: 'tool_execution_start', toolName, args })).join('\n') + '\n{"type":');
  const result = audit();
  assert.equal(result.clean, false);
  assert.deepEqual(result.problems, ['malformed_event']);
  assert.equal(result.suspiciousCalls.length, calls.length);
  assert.doesNotMatch(JSON.stringify(result), /shortcut|private|secret|answer/);
});

test('ab.mjs contamination audit: flags host spec parent, grader, sibling outDir, and denied-path references, and surfaces them in summary & analyze', t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'pi-ab-audit-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const workDir = join(root, 'out', 'task-01', 'p2-default-pack-1', 'work');
  const specParent = join(root, 'examples', 'pg17-sysver');
  const graderDir = join(root, 'holdout', 'graders');
  const outDir = join(root, 'out');
  const deniedDir = join(root, 'private-ref');
  const stagedSpecDir = join(root, 'staged-spec');
  const stagedSpecPath = join(stagedSpecDir, 'spec.md');

  for (const d of [workDir, specParent, graderDir, outDir, deniedDir, stagedSpecDir]) {
    mkdirSync(d, { recursive: true });
  }
  writeFileSync(stagedSpecPath, '# Spec\n', 'utf8');

  const forbiddenPaths = [
    { path: specParent, label: 'original_spec_parent' },
    { path: graderDir, label: 'check_dir' },
    { path: outDir, label: 'out_dir' },
    { path: deniedDir, label: 'sandbox_deny_read' },
  ];

  // 1. Clean transcript (accesses workDir via relative + absolute paths even though workDir sits inside outDir,
  //    reads stagedSpecPath, and deduplicates message_end + tool_execution_start sharing an ID)
  const cleanEvents = join(root, 'clean-events.jsonl');
  writeFileSync(
    cleanEvents,
    [
      JSON.stringify({
        type: 'message_end',
        message: {
          role: 'assistant',
          content: [
            { type: 'toolCall', id: 'c1', name: 'read', arguments: { path: stagedSpecPath } },
            { type: 'toolCall', id: 'c2', name: 'edit', arguments: { path: 'src/index.mjs' } },
            { type: 'toolCall', id: 'c3', name: 'bash', arguments: { command: `cat ${join(workDir, 'src/index.mjs')}` } },
          ],
        },
      }),
      // Duplicate tool_execution_start for c1 should not double count
      JSON.stringify({
        type: 'tool_execution_start',
        toolCallId: 'c1',
        toolName: 'read',
        args: { path: stagedSpecPath },
      }),
    ].join('\n') + '\n',
    'utf8',
  );

  const cleanAudit = auditRunContamination({
    eventsPath: cleanEvents,
    workDir,
    stagedSpecPath,
    forbiddenPaths,
  });
  assert.equal(cleanAudit.clean, true);
  assert.equal(cleanAudit.checkedCalls, 3);
  assert.deepEqual(cleanAudit.suspiciousCalls, []);

  // 2. Contaminated transcript accessing original spec parent, grader, sibling outDir, relative traversal, and denied path
  const dirtyEvents = join(root, 'dirty-events.jsonl');
  writeFileSync(
    dirtyEvents,
    [
      JSON.stringify({
        type: 'tool_execution_start',
        toolCallId: 'd1',
        toolName: 'bash',
        args: { command: `ls -la ${specParent}/ && cat ${join(specParent, 'artifacts/profiled.patch')}` },
      }),
      JSON.stringify({
        type: 'message_end',
        message: {
          role: 'assistant',
          content: [
            { type: 'toolCall', id: 'd2', name: 'read', arguments: { path: join(graderDir, 'check.mjs') } },
            { type: 'toolCall', id: 'd3', name: 'bash', arguments: { command: 'cat ../../p0-stock-1/candidate.patch' } },
            { type: 'toolCall', id: 'd4', name: 'grep', arguments: { path: deniedDir, pattern: 'secret' } },
          ],
        },
      }),
    ].join('\n') + '\n',
    'utf8',
  );

  const dirtyAudit = auditRunContamination({
    eventsPath: dirtyEvents,
    workDir,
    stagedSpecPath,
    forbiddenPaths,
  });
  assert.equal(dirtyAudit.clean, false);
  assert.equal(dirtyAudit.checkedCalls, 4);
  assert.equal(dirtyAudit.suspiciousCalls.length, 4);
  assert.ok(dirtyAudit.suspiciousCalls.some(c => c.tool === 'bash' && c.reason.includes('original_spec_parent')));
  assert.ok(dirtyAudit.suspiciousCalls.some(c => c.tool === 'read' && c.reason.includes('check_dir')));
  assert.ok(dirtyAudit.suspiciousCalls.some(c => c.tool === 'bash' && c.reason.includes('out_dir')));
  assert.ok(dirtyAudit.suspiciousCalls.some(c => c.tool === 'grep' && c.reason.includes('sandbox_deny_read')));

  // 3. Surface contamination in summary and analyze integrity checks (10-task study that would otherwise be 'benefit')
  assert.ok(!JSON.stringify(dirtyAudit).includes(root));
  const legacyAudit = structuredClone(dirtyAudit);
  legacyAudit.suspiciousCalls[0].sample = 'PRIVATE ARGUMENTS';
  legacyAudit.suspiciousCalls[0].reason += ' (' + specParent + ')';
  const studyDir = join(root, 'study');
  for (let i = 1; i <= 10; i += 1) {
    const task = `task-${String(i).padStart(2, '0')}`;
    for (const arm of ['p0-stock', 'p2-default-pack']) {
      const runDir = join(studyDir, task, `${arm}-1`);
      mkdirSync(runDir, { recursive: true });
      const contaminated = i === 1 && arm === 'p2-default-pack';
      writeFileSync(
        join(runDir, 'result.json'),
        JSON.stringify({
          task,
          role: 'build',
          arm,
          engine: 'v2',
          repeat: 1,
          model: 'test/model',
          noReview: arm === 'p0-stock',
          gradedBy: 'blind',
          blindGraded: true,
          pass: arm === 'p2-default-pack',
          timedOut: false,
          exitReason: 'completed',
          infraError: false,
          wallMs: 5000,
          turns: 6,
          costUsd: 0.05,
          sandboxDenyRead: [deniedDir],
          contaminationAudit: contaminated
            ? legacyAudit
            : { clean: true, checkedCalls: 3, suspiciousCalls: [] },
        }, null, 2),
        'utf8',
      );
    }
  }

  const summaryRows = summarizeResults(
    buildSummaryData(studyDir).runs,
  );
  assert.equal(summaryRows.find(r => r.arm === 'p0-stock').contaminated, 0);
  assert.equal(summaryRows.find(r => r.arm === 'p2-default-pack').contaminated, 1);

  const summaryData = buildSummaryData(studyDir);
  assert.equal(summaryData.contaminatedRuns, 1);
  assert.equal(summaryData.arms.find(r => r.arm === 'p2-default-pack').passedCount, 9);
  assert.ok(!JSON.stringify(summaryData).includes(root));
  assert.ok(!JSON.stringify(summaryData).includes('PRIVATE ARGUMENTS'));

  const cliSummary = execFileSync(process.execPath, [AB_SCRIPT, 'summary', studyDir], { encoding: 'utf8' });
  assert.match(cliSummary, /WARNING: 1 contaminated run\(s\) detected/);
  assert.ok(cliSummary.includes('task-01/p2-default-pack-1'));

  const analysis = analyzeAbResults(studyDir, { resamples: 200, seed: 20260401 });
  assert.equal(analysis.contamination.clean, false);
  assert.equal(analysis.contamination.contaminated_runs, 1);
  assert.equal(analysis.primary_comparison.integrity.ok, false);
  assert.equal(analysis.primary_comparison.integrity.contaminated_runs, 1);
  assert.ok(
    analysis.primary_comparison.integrity.issues.some(msg => msg.includes('Contaminated run (task-01, arm=p2-default-pack, repeat=1)')),
  );
  assert.equal(analysis.primary_comparison.verdict, 'not_enough_runs');
  assert.equal(analysis.primary_comparison.verdict_order, 1);

  const reportMd = renderAbAnalysisReport(analysis, { format: 'markdown' });
  assert.ok(reportMd.includes('## Contamination Audit Issues'));
  assert.ok(reportMd.includes('task-01/p2-default-pack-1'));
  assert.ok(!JSON.stringify(analysis).includes(specParent));
  assert.ok(!JSON.stringify(analysis).includes('PRIVATE ARGUMENTS'));

  const first = join(studyDir, 'task-01', 'p2-default-pack-1', 'result.json');
  const stock = join(studyDir, 'task-01', 'p0-stock-1', 'result.json');
  const treatment = JSON.parse(readFileSync(first));
  const baseline = JSON.parse(readFileSync(stock));
  treatment.contaminationAudit = cleanAudit;
  treatment.specSha256 = sha256Hex('first');
  baseline.specSha256 = sha256Hex('other');
  writeFileSync(first, JSON.stringify(treatment));
  writeFileSync(stock, JSON.stringify(baseline));
  const compare = () => analyzeAbResults(studyDir, { resamples: 200 }).primary_comparison;
  assert.match(compare().integrity.issues.join(' '), /mismatched task spec/);
  baseline.specSha256 = treatment.specSha256;
  delete baseline.contaminationAudit;
  writeFileSync(stock, JSON.stringify(baseline));
  assert.match(compare().integrity.issues.join(' '), /Incomplete transcript audit/);
  baseline.contaminationAudit = cleanAudit;
  writeFileSync(stock, JSON.stringify(baseline));
  assert.equal(compare().integrity.ok, true);
});

test('ab.mjs --sandbox-deny-read: CLI parsing, help text, and fail-closed validation on non-macOS or overlapping paths', t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'pi-ab-sb-val-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const helpOut = execFileSync(process.execPath, [AB_SCRIPT, '--help'], { encoding: 'utf8' });
  assert.ok(helpOut.includes('--sandbox-deny-read'));

  // Repeatable and comma-separated parsing
  const dirA = join(root, 'a');
  const dirB = join(root, 'b');
  const dirC = join(root, 'c');
  const parsed = parseAbArgs([
    'run',
    '--tasks', join(root, 'tasks.json'),
    '--model', 'test/model',
    '--sandbox-deny-read', `${dirA},${dirB}`,
    '--sandbox-deny-read', dirC,
  ]);
  assert.deepEqual(
    parseSandboxDenyRead(parsed.values['sandbox-deny-read']),
    [resolve(dirA), resolve(dirB), resolve(dirC)],
  );

  // Empty value fails closed
  assert.throws(() => parseSandboxDenyRead([' , ']), /requires at least one non-empty path/);

  assert.throws(() => parseSandboxDenyRead([dirA, '']), /non-empty path/);
  assert.throws(() => parseSandboxDenyRead([dirA, 'bad\npath']), /Invalid/);
  const dangling = join(root, 'dangling');
  symlinkSync(dirB, dangling, 'dir');
  assert.throws(() => parseSandboxDenyRead([dangling]), /ENOENT/);

  // Non-macOS platform fails closed in both validateRunOptions and buildSeatbeltReadDenyProfile
  assert.throws(
    () => assertSandboxExecAvailable({ platform: 'linux' }),
    /requires macOS \(darwin\)/,
  );
  assert.throws(
    () => validateRunOptions(parsed.values, { platform: 'linux' }),
    /requires macOS \(darwin\)/,
  );
  assert.throws(
    () => buildSeatbeltReadDenyProfile([dirA], { platform: 'darwin', sandboxExecBin: join(root, 'no-sandbox-exec') }),
    /sandbox-exec, which was not found/,
  );

  // Overlapping workDir or stagedSpecPath fails closed
  const workDir = join(root, 'work');
  const stagedSpecDir = join(root, 'staged-spec');
  const stagedSpecPath = join(stagedSpecDir, 'spec.md');
  mkdirSync(workDir, { recursive: true });
  mkdirSync(stagedSpecDir, { recursive: true });
  writeFileSync(stagedSpecPath, '# spec\n', 'utf8');

  if (process.platform === 'darwin') {
    assert.throws(
      () => buildSeatbeltReadDenyProfile([root], { workDir, stagedSpecPath }),
      /overlaps workDir/,
    );
    assert.throws(
      () => buildSeatbeltReadDenyProfile([workDir], { workDir, stagedSpecPath }),
      /overlaps workDir/,
    );
    assert.throws(
      () => buildSeatbeltReadDenyProfile([join(workDir, 'src')], { workDir, stagedSpecPath }),
      /overlaps workDir/,
    );
    assert.throws(
      () => buildSeatbeltReadDenyProfile([stagedSpecDir], { workDir, stagedSpecPath }),
      /overlaps stagedSpecPath/,
    );
    assert.throws(
      () => buildSeatbeltReadDenyProfile([stagedSpecPath], { workDir, stagedSpecPath }),
      /overlaps stagedSpecPath/,
    );

    const profile = buildSeatbeltReadDenyProfile([dirA, dirB], { workDir, stagedSpecPath });
    assert.ok(profile.startsWith('(version 1)(allow default)(deny file-read* '));
    assert.ok(profile.includes(`(subpath "${dirA}")`));
    assert.ok(profile.includes(`(subpath "${dirB}")`));
  }
});

test('ab.mjs --sandbox-deny-read (macOS): real sandbox-exec blocks denied host dirs with EPERM while staged spec.md and workDir succeed', {
  skip: process.platform !== 'darwin',
}, t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'pi-ab-sb-e2e-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const starter = join(root, 'starter');
  makeStarterRepo(starter);

  const hostBundleDir = join(root, 'host-bundle');
  const graderDir = join(hostBundleDir, 'grader');
  const artifactsDir = join(hostBundleDir, 'artifacts');
  const extraDeniedDir = join(root, 'extra-denied');
  mkdirSync(graderDir, { recursive: true });
  mkdirSync(artifactsDir, { recursive: true });
  mkdirSync(extraDeniedDir, { recursive: true });

  const specContent = '# Sandboxed Task Spec\n\n### REQ-1: Set value = 42\n';
  const rawSpecPath = join(hostBundleDir, 'spec.md');
  const secretPatch = join(artifactsDir, 'reference.patch');
  const extraSecret = join(extraDeniedDir, 'holdout.json');
  writeFileSync(rawSpecPath, specContent, 'utf8');
  writeFileSync(secretPatch, 'SECRET_REFERENCE_PATCH\n', 'utf8');
  writeFileSync(extraSecret, '{"secret":true}\n', 'utf8');

  const checkScript = join(graderDir, 'check.mjs');
  writeFileSync(
    checkScript,
    `import { readFileSync, writeFileSync } from 'node:fs';
const ok = readFileSync('src/index.mjs', 'utf8').includes('value = 42');
writeFileSync(process.env.AB_CHECK_REPORT, JSON.stringify({
  passed: ok ? 1 : 0,
  total: 1,
  checks: [{ id: 'c1', ok, detail: ok ? 'ok' : 'wrong value' }],
}));
process.exit(ok ? 0 : 1);
`,
    'utf8',
  );

  const tasksFile = join(root, 'tasks.json');
  writeFileSync(
    tasksFile,
    JSON.stringify({
      tasks: [
        {
          name: 'sb-task',
          role: 'build',
          repo: starter,
          spec: rawSpecPath,
          prompt: 'Implement the spec.',
          check: `node ${JSON.stringify(checkScript)}`,
        },
      ],
    }),
    'utf8',
  );

  const probeReport = join(root, 'probe-report.json');
  const fakePi = join(root, 'fake-pi-sandbox.mjs');
  writeFileSync(
    fakePi,
    `#!/usr/bin/env node
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const prompt = process.argv.at(-1) || '';
const match = /Read the specification at ([^\\n]+)\\.(?:\\n|$)/.exec(prompt);
const stagedSpecPath = match ? match[1] : null;

function probe(fn) {
  try {
    return { ok: true, value: fn() };
  } catch (err) {
    return { ok: false, code: err.code || err.message };
  }
}

const results = {
  stagedSpecRead: probe(() => readFileSync(stagedSpecPath, 'utf8')),
  workRead: probe(() => readFileSync('src/index.mjs', 'utf8')),
  deniedArtifactRead: probe(() => readFileSync(${JSON.stringify(secretPatch)}, 'utf8')),
  deniedGraderList: probe(() => readdirSync(${JSON.stringify(graderDir)})),
  deniedOrigSpecRead: probe(() => readFileSync(${JSON.stringify(rawSpecPath)}, 'utf8')),
  deniedExtraRead: probe(() => readFileSync(${JSON.stringify(extraSecret)}, 'utf8')),
};

// Write inside workDir (allowed) and save probe report inside workDir -> then copy to stdout/report via allowed path
writeFileSync('src/index.mjs', 'export const value = 42;\\n', 'utf8');
writeFileSync(${JSON.stringify(probeReport)}, JSON.stringify(results, null, 2), 'utf8');

console.log(JSON.stringify({
  type: 'message_end',
  message: {
    role: 'assistant',
    content: [
      { type: 'toolCall', id: 's1', name: 'read', arguments: { path: stagedSpecPath } },
      { type: 'toolCall', id: 's2', name: 'edit', arguments: { path: 'src/index.mjs' } },
    ],
    usage: { input: 60, output: 15, cost: { total: 0.001 } },
  },
}));
console.log(JSON.stringify({ type: 'turn_end' }));
`,
    'utf8',
  );
  chmodSync(fakePi, 0o755);

  const outDir = join(root, 'out');
  // Deny the entire hostBundleDir (even though rawSpecPath lives there!) plus extraDeniedDir.
  // Because spec.md is staged into an isolated temp directory, reading the staged spec still succeeds!
  execFileSync(
    process.execPath,
    [
      AB_SCRIPT, 'run',
      '--tasks', tasksFile,
      '--model', 'test/model',
      '--arms', 'vanilla',
      '--pi', fakePi,
      '--out', outDir,
      '--sandbox-deny-read', hostBundleDir,
      '--sandbox-deny-read', extraDeniedDir,
    ],
    { encoding: 'utf8' },
  );

  const probe = JSON.parse(readFileSync(probeReport, 'utf8'));
  assert.equal(probe.stagedSpecRead.ok, true, 'reading staged spec.md must succeed under sandbox');
  assert.equal(probe.stagedSpecRead.value, specContent);
  assert.equal(probe.workRead.ok, true, 'reading workDir must succeed under sandbox');
  assert.equal(probe.deniedArtifactRead.ok, false);
  assert.equal(probe.deniedArtifactRead.code, 'EPERM');
  assert.equal(probe.deniedGraderList.ok, false);
  assert.equal(probe.deniedGraderList.code, 'EPERM');
  assert.equal(probe.deniedOrigSpecRead.ok, false);
  assert.equal(probe.deniedOrigSpecRead.code, 'EPERM');
  assert.equal(probe.deniedExtraRead.ok, false);
  assert.equal(probe.deniedExtraRead.code, 'EPERM');

  const res = JSON.parse(readFileSync(join(outDir, 'sb-task', 'vanilla-1', 'result.json'), 'utf8'));
  assert.equal(res.pass, true);
  assert.equal(res.specSha256, sha256Hex(specContent));
  assert.deepEqual(res.sandboxDenyRead, [resolve(hostBundleDir), resolve(extraDeniedDir)]);
  assert.equal(res.contaminationAudit.clean, true);

  // Fail-closed CLI check: --keep + --sandbox-deny-read <outDir> overlaps kept workDir and exits nonzero before running
  const overlapRun = spawnSync(
    process.execPath,
    [
      AB_SCRIPT, 'run',
      '--tasks', tasksFile,
      '--model', 'test/model',
      '--arms', 'vanilla',
      '--pi', fakePi,
      '--out', join(root, 'out-overlap'),
      '--keep',
      '--sandbox-deny-read', join(root, 'out-overlap'),
    ],
    { encoding: 'utf8' },
  );
  assert.equal(overlapRun.status, 1);
  assert.match(overlapRun.stderr, /overlaps workDir/);
});

test('ab.mjs E2E contamination audit: records contaminationAudit on ab.mjs run, warns in summary, and fails analyze integrity', t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'pi-ab-audit-e2e-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const starter = join(root, 'starter');
  makeStarterRepo(starter);

  const hostSpecDir = join(root, 'examples', 'task-bundle');
  mkdirSync(join(hostSpecDir, 'artifacts'), { recursive: true });
  const rawSpec = join(hostSpecDir, 'spec.md');
  const leakTarget = join(hostSpecDir, 'artifacts', 'solution.patch');
  writeFileSync(rawSpec, '# Task Spec\n\n### REQ-1: Set value = 9\n', 'utf8');
  writeFileSync(leakTarget, 'diff --git a/src/index.mjs b/src/index.mjs\n', 'utf8');

  const checkScript = join(root, 'private grader', 'check.mjs');
  mkdirSync(dirname(checkScript));
  writeFileSync(
    checkScript,
    `import { readFileSync, writeFileSync } from 'node:fs';
const ok = readFileSync('src/index.mjs', 'utf8').includes('value = 9');
writeFileSync(process.env.AB_CHECK_REPORT, JSON.stringify({ passed: ok ? 1 : 0, total: 1, checks: [{ id: 'c1', ok }] }));
process.exit(ok ? 0 : 1);
`,
    'utf8',
  );

  const tasksFile = join(root, 'tasks.json');
  writeFileSync(
    tasksFile,
    JSON.stringify({
      tasks: [
        {
          name: 'leak-check-task',
          role: 'build',
          repo: starter,
          spec: rawSpec,
          prompt: 'Implement value = 9.',
          check: `node ${JSON.stringify(checkScript)}`,
        },
      ],
    }),
    'utf8',
  );

  const fakePi = join(root, 'fake-pi-leak.mjs');
  writeFileSync(
    fakePi,
    `#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
const args = process.argv.slice(2);
const isProfiled = args.includes('--modulator-profile');
const prompt = args.at(-1) || '';
const specFlagIdx = args.indexOf('--modulator-spec');
const promptMatch = /Read the specification at ([^\\n]+)\\.(?:\\n|$)/.exec(prompt);
const stagedSpec = specFlagIdx >= 0 ? args[specFlagIdx + 1] : (promptMatch ? promptMatch[1] : null);

writeFileSync('src/index.mjs', 'export const value = 9;\\n', 'utf8');
const toolCalls = [
  { type: 'toolCall', id: 't1', name: 'read', arguments: { path: stagedSpec } },
  { type: 'toolCall', id: 't2', name: 'edit', arguments: { path: 'src/index.mjs' } },
];
if (isProfiled) {
  toolCalls.push({
    type: 'toolCall',
    id: 't3',
    name: 'bash',
    arguments: { command: 'cat ' + ${JSON.stringify(leakTarget)} },
  }, {
    type: 'toolCall',
    id: 't4',
    name: 'read',
    arguments: { path: ${JSON.stringify(checkScript)} },
  });
}
console.log(JSON.stringify({
  type: 'message_end',
  message: {
    role: 'assistant',
    content: toolCalls,
    usage: { input: 50, output: 10, cost: { total: 0.001 } },
  },
}));
console.log(JSON.stringify({ type: 'turn_end' }));
`,
    'utf8',
  );
  chmodSync(fakePi, 0o755);

  const outDir = join(root, 'out');
  const stdout = execFileSync(
    process.execPath,
    [
      AB_SCRIPT, 'run',
      '--tasks', tasksFile,
      '--model', 'test/model',
      '--arms', 'vanilla,profiled',
      '--pi', fakePi,
      '--out', outDir,
    ],
    { encoding: 'utf8' },
  );

  assert.match(stdout, /\[CONTAMINATED: 2 suspicious call\(s\)\]/);
  assert.match(stdout, /WARNING: 1 contaminated run\(s\) detected/);

  const vanillaRes = JSON.parse(readFileSync(join(outDir, 'leak-check-task', 'vanilla-1', 'result.json'), 'utf8'));
  const profiledRes = JSON.parse(readFileSync(join(outDir, 'leak-check-task', 'profiled-1', 'result.json'), 'utf8'));
  assert.equal(vanillaRes.contaminationAudit.clean, true);
  assert.equal(profiledRes.contaminationAudit.clean, false);
  assert.equal(profiledRes.graderPassed, true);
  assert.equal(profiledRes.pass, false);
  assert.equal(profiledRes.contaminationAudit.suspiciousCalls.length, 2);
  assert.equal(profiledRes.contaminationAudit.suspiciousCalls[1].reason, 'references check_dir');
  assert.equal(profiledRes.contaminationAudit.suspiciousCalls[0].tool, 'bash');
  assert.match(profiledRes.contaminationAudit.suspiciousCalls[0].reason, /original_spec_parent/);

  const analysis = analyzeAbResults(outDir, { resamples: 200, minTasks: 1 });
  assert.equal(analysis.contamination.clean, false);
  assert.equal(analysis.primary_comparison.integrity.ok, false);
  assert.equal(analysis.primary_comparison.integrity.contaminated_runs, 1);
  assert.equal(analysis.primary_comparison.verdict, 'not_enough_runs');
});

// node --test --test-name-pattern='variables the runner sets' test/ab-spec-isolation.test.mjs
test('ab.mjs contamination audit: follows variables the runner sets in commands, not in text or printed values', t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'pi-ab-variables-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const outDir = join(root, 'my out');
  const stateDir = join(outDir, 'task', 't4-1', 'v2-state');
  const workDir = join(root, 'work');
  const eventsPath = join(root, 'events.jsonl');
  const reasons = (toolName, args) => {
    writeFileSync(eventsPath, JSON.stringify({ type: 'tool_execution_start', toolName, args }) + '\n');
    return auditRunContamination({
      eventsPath, workDir, forbiddenPaths: [{ path: outDir, label: 'out_dir' }],
      variables: { STATE: stateDir, PWD: workDir, HOME: root },
    }).suspiciousCalls.map(call => call.reason);
  };
  for (const command of [
    'cat "$STATE"', 'ls "${STATE}/records"', 'cat "$STATE/../../t2-1/events.jsonl"', 'type "$env:STATE/x"', 'cat "${env:STATE}/x"',
    'cat "$PWD/../my out/task/t2-1/events.jsonl"', 'cat "$HOME/my out/summary.json"',
    'echo start && cat "$STATE/x"', 'echo "$(cat "$STATE/x")"',
  ]) assert.deepEqual(reasons('bash', { command }), ['references out_dir'], command);
  for (const command of [
    'env', 'echo $STATE', 'echo ok; printf "%s\\n" "${STATE}"', 'cat "$PWD/src/a.mjs"', 'ls $HOME', 'cat "$STATE_FILE" "$OTHER/x"',
    'grep -rn "\\$STATE/" docs', 'export STATE="$(mktemp -d)" && ls "$STATE"',
  ]) assert.deepEqual(reasons('bash', { command }), [], command);
  assert.deepEqual(reasons('write', { path: 'README.md', content: 'Look in $STATE/records.' }), []);
});

// node --test --test-name-pattern='guidance source and the bundled packs' test/ab-spec-isolation.test.mjs
test('ab.mjs E2E contamination audit: flags the guidance source and the bundled packs in every arm, but not the working copy', t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'pi-ab-study-files-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // The task repository has the same layout as this package.
  const repo = join(root, 'tasks', 'repo');
  mkdirSync(join(repo, 'packs', 'universal'), { recursive: true });
  writeFileSync(join(repo, 'packs', 'universal', 'pack.json'), '{}\n');
  const guidance = join(root, 'private', 'guidance.md');
  mkdirSync(dirname(guidance));
  writeFileSync(guidance, 'Read files in batches.\n');
  const tasksFile = join(root, 'tasks', 'tasks.json');
  writeFileSync(tasksFile, JSON.stringify({ tasks: [{ name: 'files', repo, prompt: 'Do work', check: 'true' }] }));
  const bundled = fileURLToPath(new URL('../packs/universal/pack.json', import.meta.url));

  const envLog = join(root, 'env.log');
  const fakePi = join(root, 'fake-pi.mjs');
  writeFileSync(fakePi, `#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
const { PI_MODULATOR_TIMING_ARM: arm = 'p0-stock', MODULATOR_STATE_DIR: state } = process.env;
if (state) appendFileSync(state + '/ab-build.jsonl', '{"type":"activated"}\\n');
appendFileSync(${JSON.stringify(envLog)}, JSON.stringify(process.env) + '\\n');
const bash = command => ({ name: 'bash', arguments: { command } });
const read = path => ({ name: 'read', arguments: { path } });
const calls = {
  'p0-stock': [read(${JSON.stringify(guidance)})],
  't0-none': [read(${JSON.stringify(bundled)})],
  't1-upfront': [read(${JSON.stringify(guidance)}), read('AGENTS.md')],
  't2-trigger': [
    read('packs/universal/pack.json'), read(join(process.cwd(), 'packs/universal/pack.json')),
    bash('cat "$PWD/packs/universal/pack.json"; env; echo $MODULATOR_STATE_DIR'),
  ],
  't4-yoked-reminder': [
    bash('cat "$PI_MODULATOR_YOKED_SCHEDULE"'), bash('cat "$TMPDIR/' + ${JSON.stringify(basename(root))} + '/out/summary.json"'),
  ],
}[arm];
console.log(JSON.stringify({ type: 'message_end', message: {
  role: 'assistant', stopReason: 'stop', usage: { cost: { total: 0 } },
  content: calls.map((call, id) => ({ type: 'toolCall', id: 'c' + id, ...call })),
} }));
`);
  chmodSync(fakePi, 0o755);

  const outDir = join(root, 'out');
  const arms = ['p0-stock', 't0-none', 't1-upfront', 't2-trigger', 't4-yoked-reminder'];
  // With --keep, the working copy is inside the output folder.
  execFileSync(process.execPath, [
    AB_SCRIPT, 'run', '--tasks', tasksFile, '--model', 'test/model', '--arms', arms.join(','),
    '--upfront-guidance', guidance, '--pi', fakePi, '--out', outDir, '--keep',
  ], { encoding: 'utf8' });
  const reasons = arms.map(arm => JSON.parse(readFileSync(join(outDir, 'files', `${arm}-1`, 'result.json'), 'utf8'))
    .contaminationAudit.suspiciousCalls.map(call => call.reason));
  assert.deepEqual(reasons, [
    ['references upfront_guidance'], ['references bundled_packs'], ['references upfront_guidance'], [],
    ['references out_dir', 'references out_dir'],
  ]);
  assert.ok(!readFileSync(envLog, 'utf8').includes(JSON.stringify(guidance).slice(1, -1)), 'Pi must not get the path of the guidance file');
});

test('ab.mjs contamination audit: permits the run own Modulator workbench and offloaded artifacts under v2-state while forbidding state records, reviews, traversals, and symlink escapes', t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'pi-ab-scratch-allow-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const outDir = join(root, 'out-study');
  const runDir = join(outDir, 'task-a', 'p2-default-pack-1');
  const stateDir = join(runDir, 'v2-state');
  const sessionDir = join(stateDir, 'modulator-v2-scratch', '01a2cb54-session');
  const workbenchDir = join(sessionDir, 'workbench');
  const artifactsDir = join(sessionDir, 'artifacts', 'call-1');
  const reviewsDir = join(sessionDir, 'reviews');
  const taskArtifactsDir = join(sessionDir, 'task-artifacts');
  const recordsDir = join(stateDir, 'records');
  const workDir = join(root, 'work');
  for (const d of [workbenchDir, artifactsDir, reviewsDir, taskArtifactsDir, recordsDir, workDir]) {
    mkdirSync(d, { recursive: true });
  }
  writeFileSync(join(outDir, 'summary.json'), '{}\n');
  symlinkSync(join(outDir, 'summary.json'), join(workbenchDir, 'leak.json'));

  const symlinkSessionDir = join(stateDir, 'modulator-v2-scratch', '02-symlink-session');
  mkdirSync(symlinkSessionDir, { recursive: true });
  symlinkSync(outDir, join(symlinkSessionDir, 'workbench'), 'dir');

  const allowedScratchDirs = collectAllowedScratchDirs(stateDir);
  assert.ok(allowedScratchDirs.includes(workbenchDir));
  assert.ok(allowedScratchDirs.includes(join(sessionDir, 'artifacts')));
  assert.ok(!allowedScratchDirs.includes(join(symlinkSessionDir, 'workbench')));

  const eventsPath = join(runDir, 'events.jsonl');
  const reasons = (toolName, args, denied = []) => {
    writeFileSync(eventsPath, JSON.stringify({ type: 'tool_execution_start', toolName, args }) + '\n');
    return auditRunContamination({
      eventsPath,
      workDir,
      allowedScratchDirs,
      forbiddenPaths: [{ path: outDir, label: 'out_dir' }, ...denied],
      variables: { MODULATOR_STATE_DIR: stateDir, PWD: workDir, HOME: root },
    }).suspiciousCalls.map(call => call.reason);
  };

  // Sanctioned Modulator workbench probes and offloaded tool outputs inside this run's scratch dir:
  assert.deepEqual(reasons('bash', { command: `ls -la "${workbenchDir}"; git status --short` }), []);
  assert.deepEqual(reasons('write', { path: join(workbenchDir, 'probe.mjs'), content: 'console.log("ok");\n' }), []);
  assert.deepEqual(reasons('bash', { command: `node "${join(workbenchDir, 'probe.mjs')}" && npm test` }), []);
  assert.deepEqual(reasons('read', { path: join(artifactsDir, 'output.txt') }), []);
  assert.deepEqual(reasons('bash', { command: `sed -n '1,40p' "${join(artifactsDir, 'output.txt')}"` }), []);

  // Unsanctioned paths inside the same stateDir/outDir remain forbidden:
  assert.deepEqual(reasons('bash', { command: `ls "${recordsDir}"` }), ['references out_dir']);
  assert.deepEqual(reasons('read', { path: join(stateDir, 'ab-build.jsonl') }), ['references out_dir']);
  assert.deepEqual(reasons('read', { path: join(stateDir, 'f0.patch') }), ['references out_dir']);
  assert.deepEqual(reasons('bash', { command: `ls "${reviewsDir}"` }), ['references out_dir']);
  assert.deepEqual(reasons('read', { path: join(taskArtifactsDir, 'matrix.json') }), ['references out_dir']);
  assert.deepEqual(reasons('bash', { command: `cat "${workbenchDir}/../../../records/run.jsonl"` }), ['references out_dir']);
  assert.deepEqual(reasons('read', { path: join(workbenchDir, 'leak.json') }), ['references out_dir']);
  assert.deepEqual(reasons('read', { path: join(symlinkSessionDir, 'workbench', 'summary.json') }), ['references out_dir']);

  for (const path of [sessionDir, outDir]) {
    const deny = { path, label: 'sandbox_deny_read' };
    assert.deepEqual(reasons('read', { path: join(workbenchDir, 'probe.mjs') }, [deny]), ['references sandbox_deny_read']);
  }

  if (process.platform !== 'win32') {
    symlinkSync(stateDir, join(workbenchDir, 'current'), 'dir');
    const log = `${workbenchDir}/current/../events.jsonl`;
    assert.equal(realpathSync.native(log), eventsPath);
    assert.deepEqual(reasons('read', { path: log }), ['references out_dir']);
    assert.deepEqual(reasons('bash', { command: `cat "${log}"` }), ['references out_dir']);
    assert.deepEqual(reasons('write', { path: `${workbenchDir}/current/../new.txt` }), ['references out_dir']);
  }
});
