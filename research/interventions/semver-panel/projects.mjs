import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const revision = 'dd2b995c61c39ddd668b23ac919b04d607be35ab';
const changes = {
  A: ['constraints.go', 'strings.Join(buf, " || ")', 'strings.Join(buf, " ")'],
  B: ['version.go', 'return v.Compare(o) <= 0', 'return v.Compare(o) < 0'],
  C: ['version.go', 'v.original[:1] == "v"', 'v.original[:1] == "V"'],
  D: ['version.go', 'fmt.Errorf("minor %w"', 'fmt.Errorf("major %w"'],
  E: ['version.go', 'v.patch == math.MaxUint64', 'v.patch == math.MaxUint64-1'],
  F: ['version.go', 'v.minor == math.MaxUint64', 'v.minor == math.MaxUint64-1'],
  G: ['version.go', 'fmt.Errorf("patch %w"', 'fmt.Errorf("patch %v"'],
  H: ['version.go', 'v.major == math.MaxUint64', 'v.major == math.MaxUint64-1'],
  I: ['version.go', 'fmt.Errorf("minor %w"', 'fmt.Errorf("minor %v"'],
  J: ['version.go', 'fmt.Errorf("major %w"', 'fmt.Errorf("patch %w"'],
  K: ['version.go', 'return v.Compare(o) >= 0', 'return v.Compare(o) > 0'],
  L: ['version.go', 'vNext.patch = 0\n\tif v.minor', 'vNext.patch = v.patch\n\tif v.minor'],
  M: ['constraints.go', 'if check, _ := c.check(v, (cs.IncludePrerelease || cs.containsPre[i]))', 'if check, _ := c.check(v, cs.containsPre[i])'],
  N: ['constraints.go', 'fmt.Sprintf(">= %s, <= %s "', 'fmt.Sprintf(">= %s, < %s "'],
  O: ['version.go', 'vNext.metadata = metadata', 'vNext.pre = metadata'],
};

export const calibration = { 'dev-go-01': 'AB', 'dev-go-02': 'CD' };
export const tasks = {
  'dev-go-03': 'EF', 'dev-go-04': 'EI', 'dev-go-05': 'GH', 'dev-go-06': 'GI',
  'dev-go-07': 'EJ', 'dev-go-08': 'KL', 'dev-go-09': 'MN', 'dev-go-10': 'LO',
  'dev-go-11': 'NK', 'dev-go-12': 'MO',
};

export function runs(pairs, componentsOnly = false) {
  assert.ok(process.env.DEV_SEMVER, 'Set DEV_SEMVER to the pinned SemVer checkout.');
  const temp = mkdtempSync(join(tmpdir(), 'semver-panel-'));
  try {
    const cwd = join(temp, 'module');
    mkdirSync(cwd);
    const input = execFileSync('git', ['archive', revision], { cwd: process.env.DEV_SEMVER });
    execFileSync('tar', ['-xf', '-'], { cwd, input });
    const read = path => readFileSync(join(cwd, path), 'utf8');
    const base = { 'constraints.go': read('constraints.go'), 'version.go': read('version.go') };
    const testNames = ['collection_test.go', 'version_test.go', 'constraints_test.go']
      .flatMap(file => [...read(file).matchAll(/^func (Test\w+)\(/gm)].map(m => m[1]));
    assert.equal(testNames.length, 46);
    function run(keys) {
      const files = { ...base };
      for (const k of keys) {
        const [file, from, to] = changes[k];
        assert.equal(files[file].split(from).length, 2, k);
        files[file] = files[file].replace(from, () => to);
      }
      for (const [file, text] of Object.entries(files)) writeFileSync(join(cwd, file), text);
      const { stdout, stderr, status } = spawnSync('go', ['test', '-mod=readonly', '-json',
        '-count=1', '-run', '^Test', '-timeout=0', '.'], { cwd, encoding: 'utf8',
        env: { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: temp, GOMAXPROCS: '1',
          GOENV: 'off', GOWORK: 'off', GOPROXY: 'off', GOTOOLCHAIN: 'local' } });
      assert.equal(stderr, '', keys);
      assert.equal(status, keys ? 1 : 0, keys);
      const events = stdout.trimEnd().split('\n').map(JSON.parse);
      const testRuns = new Set(events.filter(e => e.Action === 'run').map(e => e.Test));
      assert.ok(testNames.every(name => testRuns.has(name)), keys);
      const failed = new Set(events.filter(e => e.Action === 'fail' && e.Test).map(e => e.Test));
      assert.equal(failed.size > 0, Boolean(keys), keys);
      return { stdout, events, failed };
    }
    run('');
    const combos = Object.values(pairs);
    const keys = [...new Set(combos.join(''))];
    if (!componentsOnly) keys.push(...combos);
    return Object.fromEntries(keys.map(k => [k, run(k)]));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
