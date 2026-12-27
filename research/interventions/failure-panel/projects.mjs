import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const revision = '7e347144575b042e329f09a3d14110197f6d293a';
const edits = {
  // Calibration only.
  A: ['args.go', 'unknown command %q for %q", args[0]', 'unknown argument %q for %q", args[0]'],
  B: ['args.go', 'duplicate argument %q for %q', 'duplicate value %q for %q'],
  C: ['command.go', 'strings.EqualFold(typedName, explicitSuggestion)', 'strings.EqualFold(cmd.Name(), explicitSuggestion)'],
  D: ['command.go', 'c.Name(), c.Deprecated)', 'c.Name(), c.Short)'],
  // Scored components.
  E: ['args.go', 'if len(args) < n {', 'if len(args) != n {'],
  F: ['args.go', 'if len(args) > n {', 'if len(args) != n {'],
  G: ['args.go', 'if len(args) < min || len(args) > max {', 'if len(args) < min && len(args) > max {'],
  H: ['args.go', 'if len(args) != n {', 'if len(args) > n+1 {'],
  I: ['command.go', 'c.SuggestionsMinimumDistance = 2', 'c.SuggestionsMinimumDistance = 1'],
  J: ['command.go', 'c.Version != "" {', 'c.Version != "" && c.Runnable() {'],
  K: ['command.go', 'c.Flags().BoolP(helpFlagName, "h", false, usage)', 'c.Flags().Bool(helpFlagName, false, usage)'],
  L: ['command.go', 'if c.flagErrorFunc != nil {', 'if c.flagErrorFunc != nil && c.HasParent() {'],
  // Unscored reversal probe added after the registered comparison.
  M: ['args.go', 'if len(args) != n {', 'if len(args) != n && len(cmd.ValidArgs) > 0 {'],
  N: ['args.go', 'return fmt.Errorf("accepts %d arg(s), received %d", n, len(args))',
    'if len(args) == len(cmd.ValidArgs) { return nil }\n\t\t\treturn fmt.Errorf("accepts %d arg(s), received %d", n, len(args))'],
};

export const calibration = { 'dev-go-01': 'AB', 'dev-go-02': 'CD' };
export const tasks = {
  'dev-go-03': 'EF', 'dev-go-04': 'GH', 'dev-go-05': 'GI', 'dev-go-06': 'HJ',
  'dev-go-07': 'IK', 'dev-go-08': 'JL', 'dev-go-09': 'EK', 'dev-go-10': 'FL',
};

// Same pinned files and suite as go-failure-history. Exercise only the
// literal edits above in disposable copies. Never build an agent submission.
export function runs(pairs, componentsOnly = false) {
  assert.ok(process.env.DEV_GO, 'Set DEV_GO to the pinned development checkout.');
  const dir = mkdtempSync(join(tmpdir(), 'panel-'));
  try {
    const cwd = join(dir, 'module');
    mkdirSync(cwd);
    const input = execFileSync('git', ['archive', revision], { cwd: process.env.DEV_GO, maxBuffer: 16 << 20 });
    execFileSync('tar', ['-xf', '-'], { cwd, input });
    const read = file => readFileSync(join(cwd, file), 'utf8');
    const tests = ['args_test.go', 'command_test.go'].map(read).join('\n');
    const names = [...tests.matchAll(/^func (Test\w+)\(t \*testing\.T\)/gm)].map(m => m[1]);
    assert.equal(names.length, 183);
    const base = { 'args.go': read('args.go'), 'command.go': read('command.go') };
    function run(changes) {
      const files = { ...base };
      for (const key of changes) {
        const [file, from, to] = edits[key];
        assert.equal(files[file].split(from).length, 2, key);
        files[file] = files[file].replace(from, () => to);
      }
      for (const [file, text] of Object.entries(files)) writeFileSync(join(cwd, file), text);
      const { status, stderr, stdout } = spawnSync('go', ['test', '-mod=readonly', '-json', '-count=1',
        '-timeout=0', '-run', '^(' + names.join('|') + ')$', '.'], { cwd, encoding: 'utf8',
        env: { HOME: process.env.HOME, PATH: process.env.PATH, TMPDIR: dir,
          GOWORK: 'off', GOMAXPROCS: '2', GOENV: 'off', GOTOOLCHAIN: 'local', GOPROXY: 'off' } });
      assert.equal(stderr, '', changes);
      assert.equal(status, changes ? 1 : 0, changes);
      const records = stdout.trimEnd().split('\n').map(JSON.parse);
      const ran = new Set(records.filter(r => r.Action === 'run').map(r => r.Test));
      assert.ok(names.every(n => ran.has(n)), changes);
      const failed = records.filter(r => r.Test && r.Action === 'fail').map(r => r.Test);
      assert.equal(failed.length > 0, Boolean(changes), changes);
      return { stdout, failed, records };
    }
    run('');
    const combinations = Object.values(pairs);
    const keys = [...new Set(combinations.join(''))];
    if (!componentsOnly) keys.push(...combinations);
    return Object.fromEntries(keys.map(key => [key, run(key)]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
