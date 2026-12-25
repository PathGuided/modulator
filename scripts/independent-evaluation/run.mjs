import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { arms, buildPrompt, checkIds, files, fixtures, guidance } from './fixtures.mjs';

const here = import.meta.dirname;
const [mode, output, model] = process.argv.slice(2);
if (!output || !['qualify', 'live'].includes(mode) || (mode === 'live' && !model)) {
  throw new Error('Use qualify NEW_DIRECTORY or live NEW_DIRECTORY PROVIDER/MODEL');
}
const root = resolve(output);
mkdirSync(root, { mode: 0o700 });
const write = (name, data) => writeFileSync(join(root, name), JSON.stringify(data, null, 2) + '\n', {flag:'wx'});
const digest = path => createHash('sha256').update(readFileSync(join(here, path))).digest('hex');
const taskDir = join(root, 'inputs');
mkdirSync(taskDir);
const tasks = fixtures.map(task => {
  const repo = join(taskDir, task.name);
  mkdirSync(repo);
  for (const [name, text] of Object.entries(files(task))) writeFileSync(join(repo, name), text);
  // All real grading is detached. Never accept a preliminary result.
  return { name: task.name, repo: task.name, prompt: buildPrompt(task), check: 'exit 1', expected_check_ids: checkIds };
});
write('inputs/tasks.json', { tasks });
writeFileSync(join(taskDir, 'guidance.md'), guidance + '\n');
const data = execFileSync(process.execPath, [join(here, 'offline.mjs'), root], {encoding:'utf8'});
write('controls.json', JSON.parse(data));
console.log('Qualified base, near miss and reference three times per task.');
if (mode === 'live') {
  const args = ['run', '--tasks', join(taskDir, 'tasks.json'), '--model', model, '--thinking', 'low',
    '--out', join(root, 'runs'), '--arms', arms.join(','), '--seed', '12', '--interleave',
    '--upfront-guidance', join(taskDir, 'guidance.md'), '--timeout-min', '3'];
  if (process.platform === 'darwin') {
    args.push('--sandbox-deny-read', taskDir, '--sandbox-deny-read', here);
  }
  write('design.json', {
    tier: 'public development pilot', harness: 'pi', model, arms, guidance, tasks,
    timeoutMs: 180000, thinking: 'low', seed: '12', repeats: 1,
    pi: execFileSync('pi', ['--version'], { encoding: 'utf8' }).trim(),
    revision: execFileSync('git', ['rev-parse','HEAD'], {cwd:here, encoding:'utf8'}).trim(),
    sha256: Object.fromEntries(['fixtures.mjs','grade.mjs','offline.mjs','run.mjs','../ab.mjs'].map(p => [p,digest(p)])),
  });
  execFileSync(process.execPath, [join(here, '../ab.mjs'), ...args], { stdio: 'inherit' });
  console.log('Capture complete. Ignore preliminary check failures. Run the detached report next.');
}
