import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const revision = '7e347144575b042e329f09a3d14110197f6d293a';
export const audit = {
  minimum: ['args.go', 'len(args) < n {', 'len(args) <= n {'],
  prefix: ['command.go', 'return c.parent.ErrPrefix()', 'return "Error:"'],
  alias: ['command.go', 'return c.commandCalledAs.name', 'return c.Name()'],
};
export const cases = {
  maximum: ['args.go', 'len(args) > n {', 'len(args) >= n {'],
  exact: ['args.go', 'len(args) != n {', 'len(args) < n {'],
  help: ['command.go', 'usage := "help for "', 'usage := "help "'],
  display: ['command.go', 'c.DisplayName(), c.Version)', 'c.Name(), c.Version)'],
  shorthand: ['command.go', 'BoolP("version", "v", false, usage)', 'BoolP("version", "V", false, usage)'],
  suggestion: ['command.go', 'levenshteinDistance <= c.SuggestionsMinimumDistance', 'levenshteinDistance < c.SuggestionsMinimumDistance'],
  insensitive: ['command.go', 'return strings.EqualFold(s, t)', 'return s == t'],
  deprecated: ['command.go', 'c.Name(), c.Deprecated)', 'c.Name(), "")'],
  sorting: ['command.go', 'EnableCommandSorting && !c.commandsAreSorted', '!c.commandsAreSorted'],
  visibility: ['command.go', 'if len(c.Deprecated) != 0 || c.Hidden {', 'if len(c.Deprecated) != 0 {'],
};

export async function exercise(variants, score) {
  if (!process.env.DEV_GO) throw new Error('Set DEV_GO to the pinned development checkout. See README.');
  const outer = mkdtempSync(join(tmpdir(), 'go-events-'));
  try {
    const cwd = join(outer, 'module');
    mkdirSync(cwd);
    const archive = execFileSync('git', ['archive', revision], { cwd: process.env.DEV_GO, maxBuffer: 16 << 20 });
    execFileSync('tar', ['-xf', '-'], { cwd, input: archive });
    const read = file => readFileSync(join(cwd, file), 'utf8');
    const names = ['args_test.go', 'command_test.go'].flatMap(file =>
      Array.from(read(file).matchAll(/^func (Test\w+)\(t \*testing\.T\)/gm), m => m[1]));
    assert.equal(names.length, 183);
    const env = { ...process.env, GOWORK: 'off', GOMAXPROCS: '2', GOENV: 'off', GOTOOLCHAIN: 'local',
      GOFLAGS: '', GOPROXY: 'off', TMPDIR: outer };
    function run(expected) {
      const { status, stdout, stderr } = spawnSync('go', ['test', '-mod=readonly', '-json', '-count=1',
        '-timeout=0', '-run', '^(' + names.join('|') + ')$', '.'], { cwd, env, encoding: 'utf8' });
      assert.equal(stderr, '');
      assert.equal(status, expected);
      const records = stdout.trimEnd().split('\n').map(line => JSON.parse(line));
      const ran = new Set(records.filter(r => r.Action === 'run').map(r => r.Test));
      assert(names.every(n => ran.has(n)));
      const failures = records.filter(r => r.Test && r.Action === 'fail');
      assert.equal(Boolean(failures.length), Boolean(expected));
      return { stdout, records, failures };
    }
    run(0);
    for (const [id, [file, original, replacement]] of Object.entries(variants)) {
      const base = read(file);
      assert.equal(base.split(original).length, 2, id);
      writeFileSync(join(cwd, file), base.replace(original, replacement));
      const failed = run(1);
      writeFileSync(join(cwd, file), base);
      await score(id, failed, outer);
    }
  } finally {
    rmSync(outer, { recursive: true, force: true });
  }
}
