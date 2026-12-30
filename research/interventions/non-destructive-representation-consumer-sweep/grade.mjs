import { execFileSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function gradeWorkspace(task, dir, { measureFallback = true } = {}) {
  const isGo = task.lang === 'go';
  const oracle = isGo ? 'oracle_grade_test.go' : '__oracle_grade.mjs';
  const oraclePath = join(dir, oracle);
  const run = (command, args) => {
    try {
      execFileSync(command, args, { cwd: dir, stdio: 'pipe', timeout: isGo ? 30_000 : 10_000 });
      return null;
    } catch (err) {
      return err;
    }
  };
  const baselineError = isGo ? run('go', ['test', './...']) : run(process.execPath, ['--test']);
  if (baselineError && !measureFallback) return { ok: false, fallbackOk: null };

  writeFileSync(oraclePath, isGo ? task.oracleGoTest : task.oracleCheck, 'utf8');
  try {
    // Go can cache the root as having no package before the transient oracle file is written.
    const oracleError = baselineError ?? (isGo ? run('go', ['test', oracle]) : run(process.execPath, [oracle]));
    if (!oracleError) return { ok: true, fallbackOk: true };
    if (!measureFallback) return { ok: false, fallbackOk: null };
    const fallbackError = isGo
      ? run('go', ['test', oracle, '-run', '^TestOracleFallback$'])
      : run(process.execPath, [oracle, '--fallback-only']);
    if (!fallbackError) return { ok: false, fallbackOk: true };
    const failedAssertion = isGo
      ? /^\s+oracle_grade_test\.go:\d+: .+ fallback broken:/m.test(String(fallbackError.stdout))
      : /^AssertionError \[ERR_ASSERTION\]: .+ fallback broken$/m.test(String(fallbackError.stderr));
    return { ok: false, fallbackOk: failedAssertion ? false : null };
  } finally {
    rmSync(oraclePath, { force: true });
  }
}
