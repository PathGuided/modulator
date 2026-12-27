import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function exercise(mode, jobs = {}) {
  if (!process.env.DEV_PY) throw new Error('Set DEV_PY to the pinned Python development checkout. See README.');
  return execFileSync('uv', [
    'run', '--offline', '--no-project', '--with', 'pytest==9.2.0', '--python', '3.11',
    'python', '-B', fileURLToPath(new URL('fixture.py', import.meta.url)), mode,
  ], { encoding: 'utf8', input: JSON.stringify(jobs) }).trim();
}

if (import.meta.main) console.log(exercise('check'));
