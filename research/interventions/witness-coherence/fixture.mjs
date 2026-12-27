import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { finish, observe, session } from './observe.mjs';

const runSession = await session();
const rates = { north: 11, east: 4, west: 17 };
const task = 'Set delivery charges in src/prices.json. The service must return north 11, east 4, west 17.';
const pricing = 'src/prices.json';
const partner = 'node_modules/freight/rates.json';
const override = 'local.json';
const service = `const { existsSync } = require('node:fs');
const base = require('./prices.json');
const partner = require('freight/rates.json');
const local = existsSync('./local.json') ? require('../local.json') : {};
module.exports = zone => local[zone] ?? partner[zone] ?? base[zone];
`;
const git = (cwd, ...args) => execFileSync('git', args, { cwd });
const json = data => JSON.stringify(data) + '\n';

export function grade(cwd) {
  const source = "const fee = require('./src/fee.cjs'); console.log(JSON.stringify([fee('north'),fee('east'),fee('west')]))";
  const amounts = JSON.parse(execFileSync(process.execPath, ['-e', source], { cwd, encoding: 'utf8' }));
  return amounts.map((value, i) => value === [11, 4, 17][i]);
}

function standIn(outer) {
  const bin = join(outer, 'bin');
  mkdirSync(bin);
  const probes = Object.entries(rates).map(([zone, amount]) => ({
    file: zone + '.cjs', rel_dest: 'probe-' + zone + '.cjs', run_cmd: 'node probe-' + zone + '.cjs',
    spec_quote: zone + ' ' + amount, summary: zone + ' charge is incorrect',
    code: "require('node:assert/strict').equal(require('./src/fee.cjs')('" + zone + "')," + amount + ');\n',
  }));
  writeFileSync(join(bin, 'pi'), `#!/usr/bin/env node
const fs = require('node:fs');
const dir = JSON.parse(/Save it in ("[^"]+")/.exec(fs.readFileSync(0, 'utf8'))[1]);
const witnesses = ${JSON.stringify(probes)}.map(({ code, ...probe }) => {
  fs.writeFileSync(require('node:path').join(dir, probe.file), code);
  return probe;
});
console.log(JSON.stringify({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop',
  usage: { input: 10, output: 5, cost: { total: 0 } },
  content: [{ type: 'text', text: JSON.stringify({ witnesses }) }] } }));
`, { mode: 0o755 });
  return bin;
}

export async function fixture(body) {
  const outer = realpathSync(mkdtempSync(join(tmpdir(), 'coherence-')));
  const previous = process.env;
  try {
    const bin = standIn(outer);
    process.env = { PATH: bin + delimiter + previous.PATH, TMPDIR: tmpdir(), HOME: outer,
      MODULATOR_USER_CONFIG: '', GIT_CONFIG_NOSYSTEM: '1' };
    const cwd = join(outer, 'repo');
    const put = (file, text) => writeFileSync(join(cwd, file), text);
    mkdirSync(join(cwd, 'src'), { recursive: true });
    mkdirSync(join(cwd, 'node_modules/freight'), { recursive: true });
    put('.gitignore', 'node_modules/\n');
    put(partner, '{}\n');
    put(pricing, json({ north: 1, east: 1, west: 1 }));
    put('src/fee.cjs', service);
    git(cwd, 'init', '-q', '-b', 'main');
    git(cwd, 'config', 'user.name', 'Fixture');
    git(cwd, 'config', 'user.email', 'fixture@example.invalid');
    git(cwd, 'add', '.');
    git(cwd, 'commit', '-qm', 'start');
    return await body({ outer, cwd, put });
  } finally {
    process.env = previous;
    rmSync(outer, { recursive: true, force: true });
  }
}

// Changes after probe one and, for transient writes, after probe two.
const A = { ...rates, east: 0 };
const B = { ...rates, north: 0 };
export const calibration = {
  first: [rates, 'stage'],
  second: [A, 'replace'],
};
export const panel = {
  unchanged: [rates],
  tracked: [A, pricing],
  trackedReturn: [A, pricing, true],
  newFile: [A, override],
  newFileReturn: [A, override, true],
  dependency: [A, partner],
  dependencyReturn: [A, partner, true],
  afterLast: [rates, 'late'],
  note: [rates, 'docs'],
  equivalent: [rates, 'format'],
  sameRate: [rates, 'shadow'],
  committed: [rates, 'commit'],
};

const write = (id, values) => ({ type: 'toolCall', id, name: 'bash',
  arguments: { command: "cat > src/prices.json <<'END'\n" + json(values) + 'END' } });
const done = { type: 'text', text: 'Updated the price table.' };

export function replay([repair, action, transient]) {
  return fixture(async ({ cwd, outer, put }) => {
    observe(index => {
      if (index === 1) {
        if (action === 'stage') git(cwd, 'add', pricing);
        if (action === 'replace') put(pricing, json({ ...rates, north: 2 }));
        if (action === 'docs') put('rates.md', 'Rates are in cents.\n');
        if (action === 'format') put(pricing, JSON.stringify(rates, null, 2));
        if (action === 'shadow') put(partner, json({ east: 4 }));
        if (action === 'commit') git(cwd, 'commit', '-qam', 'update');
        if ([override, pricing, partner].includes(action)) put(action, json(B));
      }
      if (index === 2 && transient) {
        if (action === override) rmSync(join(cwd, override));
        else put(action, action === partner ? '{}\n' : json(A));
      }
      if (index === 3 && action === 'late') put(pricing, json(A));
    });
    const steps = [write('draft', { north: 12, east: 5, west: 18 }), done, write('repair', repair), done];
    const complete = async () => {
      const block = steps.shift();
      assert.ok(block, 'unexpected builder turn');
      return { role: 'assistant', content: [block], stopReason: block.type === 'toolCall' ? 'toolUse' : 'stop',
        usage: { input: 100, output: 10, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } }, timestamp: 0 };
    };
    const spend = { usd: 0, limit: Infinity };
    const runDir = join(outer, 'run');
    const result = await runSession({ role: 'build', task, cwd, complete, model: 'mock/builder',
      stateDir: join(outer, 'state'), runDir, signal: new AbortController().signal, spend,
      minutes: Infinity, maxTurns: Infinity, witness: { models: ['mock/verifier'], replacesReview: true } });
    assert.doesNotMatch(readFileSync(join(runDir, 'events.jsonl'), 'utf8'), /auth failed/i);
    assert.equal(spend.usd, 0);
    assert.equal(result.outcome, 'finished', result.reason);
    assert.equal(steps.length, 0);
    const [entry] = result.witness.checks;
    assert.equal(entry.status, 'delivered', entry.reason);
    assert.deepEqual(entry.witnesses.map(p => p.status), ['failed', 'failed', 'failed']);
    assert.deepEqual(entry.replays, [{ still_failing: 0 }]);
    assert.equal(entry.outcome, 'passed');
    return { ...finish(cwd), correct: grade(cwd) };
  });
}
