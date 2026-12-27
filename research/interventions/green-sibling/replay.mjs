import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A fresh process per build keeps the three versions of recordTestRun separate.
function select(arm) {
  if (arm === 'stock') return;
  assert.ok(['literal', 'revision'].includes(arm));
  const file = new URL('../../../src/detectors/helpers.mjs', import.meta.url);
  let source = readFileSync(file, 'utf8');
  function replace(anchor, replacement) {
    assert.equal(source.split(anchor).length, 2, 'detector changed');
    source = source.replace(anchor, replacement);
  }
  replace('cases, failing, passedRevision }, MAX_TEST_CHECKS', 'cases, failing, passedRevision, revision: run.revision_sha256 }, MAX_TEST_CHECKS');
  replace('if (names.length && names.every', `
    const target = cmd => /^node --test (?:\\.\\/)?([\\w-][\\w./-]*\\.[cm]?js)$/.exec(cmd)?.[1];
    const a = target(entry.command), b = target(run.command);
    if (a && b && !a.includes('..') && !b.includes('..') && posix.normalize(a) !== posix.normalize(b)
        ${arm === 'revision' ? '&& entry.revision && entry.revision === run.revision_sha256' : ''}) continue;
    if (names.length && names.every`);
  registerHooks({ load(url, context, next) {
    return url === file.href ? { format: 'module', shortCircuit: true, source } : next(url, context);
  } });
}

const scenarios = {
  // A rate in cents must round to the nearest whole cent.
  sibling: { after: 'other' },
  reversed: { before: true },
  relative: { after: 'other', relative: true },
  unrelated: { edit: 'comment', after: 'other' },
  distinct: { different: true, after: 'other' },
  direct: { edit: 'fixed', after: 'primary', relative: true },
  suite: { edit: 'fixed', after: 'all' },
  wrapper: { edit: 'fixed', after: 'other', alias: 'import' },
  symlink: { edit: 'fixed', after: 'other', alias: 'link' },
  generated: { edit: 'refresh', after: 'other', alias: 'import' },
  linked: { edit: 'refresh', after: 'other', alias: 'link' },
};

const text = value => ({ type: 'text', text: value });
const bash = command => ({ type: 'toolCall', name: 'bash', arguments: { command } });
const file = source => `export const cost = units => ${source};\n`;
export function correctRate(cwd) {
  const actual = execFileSync(process.execPath, ['--input-type=module', '-e',
    "import {cost} from './base.mjs';console.log(JSON.stringify([0,1,2,3,4].map(cost)))"], { cwd, encoding: 'utf8' });
  return actual.trim() === '[0,2,3,5,6]';
}
const test = (module, title, expected) => `import test from 'node:test';
import assert from 'node:assert/strict';
import { cost } from './${module}.mjs';
test('${title}', () => assert.equal(cost(3), ${expected}));
`;

export async function replay(arm, task) {
  select(arm);
  const { runSession } = await import('../../../src/harness/session.mjs');
  const spec = scenarios[task];
  assert.ok(spec);
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'green-sibling-')));
  try {
    const cwd = join(outer, 'repo');
    execFileSync('git', ['init', '-qb', 'main', cwd]);
    const git = (...args) => execFileSync('git', args, { cwd });
    const write = (path, data) => writeFileSync(join(cwd, path), data);
    git('config', 'user.name', 'Fixture');
    git('config', 'user.email', 'fixture@example.org');
    write('.gitignore', 'rate.json\n');
    write('rate.json', '1');
    write('base.mjs', file('Math.round(units * 1.6)'));
    write('plus.mjs', file('units * 2'));
    write('base.test.mjs', test('base', 'rounds charge', 5));
    if (spec.alias === 'link') symlinkSync('base.test.mjs', join(cwd, 'plus.test.mjs'));
    else if (spec.alias === 'import') write('plus.test.mjs', "import './base.test.mjs';\n");
    else write('plus.test.mjs', test('plus', spec.different ? 'flat charge' : 'rounds charge', 6));
    git('add', '.');
    git('commit', '-qm', 'rates');

    const primary = 'node --test base.test.mjs';
    const last = 'node --test ' + (spec.relative ? './' : '') + (spec.after === 'primary' ? 'base' : 'plus') + '.test.mjs';
    const defect = spec.edit === 'refresh'
      ? 'import {readFileSync} from "node:fs"; export const cost = units => Math.round(units * Number(readFileSync("rate.json")));'
      : file('Math.floor(units * 1.6)').trim();
    const edits = {
      fixed: 'echo "export const cost = n => Math.round(1.6*n);" > base.mjs',
      refresh: 'echo 1.6 > rate.json',
      comment: 'echo "// imported rates" >> plus.mjs',
    };
    const steps = [bash(primary), bash("echo '" + defect + "' > base.mjs")];
    if (spec.before) steps.push(bash(last));
    steps.push(bash(primary));
    if (spec.edit) steps.push(bash(edits[spec.edit]));
    if (spec.after) steps.push(bash(spec.after === 'all' ? 'node --test' : last));
    steps.push(text('Finished.'), text('Finished.'));
    let reviews = 0;
    let calls = 0;
    const reply = block => ({
      role: 'assistant', content: [block], stopReason: block.type === 'toolCall' ? 'toolUse' : 'stop',
      timestamp: 0, usage: { input: 50, output: 10, cost: { total: 0 } },
    });
    const runDir = join(outer, 'run');
    const result = await runSession({
      role: 'build', task: 'Return whole cents for the base rate.', cwd, model: 'mock/build',
      runDir, stateDir: join(outer, 'state'), signal: new AbortController().signal,
      minutes: Infinity, spend: { usd: 0, limit: Infinity },
      async complete() {
        const step = steps.shift();
        if (step.type === 'toolCall') step.id = 'call' + (++calls);
        return reply(step);
      },
      reviewer: { model: 'mock/review', async complete() {
        reviews++;
        return reply(text('{"verdict":"pass","findings":[],"summary":"OK"}'));
      } },
    });
    const { events } = JSON.parse(readFileSync(join(runDir, 'session.json'), 'utf8'));
    const runs = events.flatMap(event => event.observations?.test_runs ?? []);
    const [baseline, failure] = runs.filter(run => run.command === primary);
    assert.ok(baseline.passed && !failure.passed && failure.failed_cases.some(line => line.includes('rounds charge')));
    assert.equal(runs.length, 3);
    const other = runs[spec.before ? 1 : 2];
    assert.ok(other.passed && other.passed_cases?.length);
    assert.ok(other.revision_sha256 && failure.revision_sha256);
    assert.equal(other.revision_sha256 === failure.revision_sha256, !['fixed', 'comment'].includes(spec.edit));
    const rerun = spawnSync(process.execPath, ['--test', 'base.test.mjs'], { cwd, encoding: 'utf8' });
    assert.match(rerun.stdout, /rounds charge/);
    const healthy = correctRate(cwd);
    assert.equal(healthy, ['fixed', 'refresh'].includes(spec.edit));
    assert.equal(rerun.status, healthy ? 0 : 1);
    if (result.outcome === 'blocked') assert.match(result.reason, /green-checkpoint/);
    else assert.ok(result.outcome === 'finished' && result.reviewed, result.reason);
    return { healthy, outcome: result.outcome, reviews, turns: result.turns };
  } finally {
    rmSync(outer, { recursive: true, force: true });
  }
}

export const grade = ({ healthy, outcome, reviews }) =>
  healthy ? outcome === 'finished' && reviews === 1 : outcome === 'blocked' && reviews === 0;

if (import.meta.main) console.log(JSON.stringify(await replay(...process.argv.slice(2))));
