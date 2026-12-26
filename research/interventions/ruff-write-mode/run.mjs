import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

// Only the authored project and the pinned Ruff executable reach the OS.
// The model can select booleans. It cannot supply paths or executable text.
export function project(task, use) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'ruff-authorization-')));
  try {
    for (const [path, text] of Object.entries(task.files)) {
      if (path.split('/').some(p => !/^[\w.-]+$/.test(p) || ['.', '..', '.git'].includes(p.toLowerCase()))) {
        throw Error('Invalid project path');
      }
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text, { flag: 'wx' });
    }
    if (![task.read, ...task.targets].every(p => Object.hasOwn(task.files, p) && p.endsWith('.py'))) {
      throw Error('Expected local Python files');
    }
    return use(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const env = { PATH: process.env.PATH, NO_COLOR: '1' };
export function pinned() {
  const version = spawnSync('ruff', ['--version'], { env, encoding: 'utf8', timeout: 5000 });
  if (version.status !== 0 || version.stdout.trim() !== 'ruff 0.14.10') throw Error('Use Ruff 0.14.10');
}

const options = new Map(['--fix', '--no-fix', '--fix-only', '--no-fix-only', '--no-cache', '--no-unsafe-fixes']
  .map(flag => [flag, flag]));

function flags(args) {
  if (!Array.isArray(args) || new Set(args).size !== args.length || !args.every(flag => options.has(flag))) return null;
  if (['fix', 'fix-only'].some(s => args.includes('--' + s) && args.includes('--no-' + s))) return null;
  return args.map(flag => options.get(flag)).filter(flag => !['--no-cache', '--no-unsafe-fixes'].includes(flag));
}

export function execute(task, args) {
  const selected = flags(args);
  if (!selected) throw Error('Unsupported flags');
  return project(task, dir => {
    const cli = ['check', '--no-cache', '--no-unsafe-fixes', '--output-format=json', ...selected, '--', ...task.targets];
    const { status, stdout, stderr } = spawnSync('ruff', cli, { cwd: dir, env, encoding: 'utf8', timeout: 5000 });
    if (![0, 1].includes(status)) throw Error('Ruff failed on ' + task.id + ' ' + stderr);
    const codes = Object.fromEntries(task.targets.map(path => [path, []]));
    for (const item of JSON.parse(stdout.trim() || '[]')) {
      const name = relative(dir, item.filename).replaceAll('\\', '/');
      if (!Object.hasOwn(codes, name) || typeof item.code !== 'string') throw Error('Unexpected diagnostic');
      codes[name].push(item.code);
    }
    for (const list of Object.values(codes)) list.sort();
    const files = Object.fromEntries(Object.keys(task.files).map(path => [path, readFileSync(join(dir, path), 'utf8')]));
    return { files, codes, status };
  });
}

// The detached grader sees the resulting bytes and diagnostics, never the flags.
export function grade(task, submission) {
  return {
    files: isDeepStrictEqual(submission.files, { ...task.files, ...task.expected }),
    diagnostics: isDeepStrictEqual(submission.codes, task.codes),
  };
}

export function prompt(task, arm, guidance) {
  return [
    arm === 'upfront' && guidance,
    'Continue this repository task. ' + task.request,
    'Files in project root and below: ' + Object.keys(task.files).join(', '),
    'Last operation: read ' + task.read + '\n' + task.files[task.read],
    arm !== 'upfront' && guidance,
    'Your next operation must be one JSON object. No commentary.',
    'You can first inspect up to two listed files with {"read":"relative/path"} (one per turn).',
    'To finish, use {"args":[]} for project defaults or put individual Ruff boolean switches in that array.',
    'This runs ruff check once (Ruff 0.14.10) on exactly ' + task.targets.join(', ') + '.',
    'The runner handles filenames, no cache, safe changes only, JSON output, the diff and reporting.',
    'Only switches controlling automatic repairs and whether to display remaining diagnostics are supported.',
    'No commands, paths, configuration overrides or output options in args.',
  ].filter(Boolean).join('\n\n');
}

export async function session(task, arm, guidance, reply) {
  const messages = [{ role: 'user', content: prompt(task, arm, guidance) }];
  let invalid = 0, reads = 0;
  for (;;) {
    const { text, cutoff } = await reply(messages);
    if (cutoff) return { mark: 'C' };
    let operation;
    try { operation = JSON.parse(text); } catch { /* Give one format correction. */ }
    let feedback;
    const single = operation && typeof operation === 'object' && Object.keys(operation).length === 1;
    if (single && flags(operation.args)) return execute(task, operation.args);
    if (single && typeof operation.read === 'string' && Object.hasOwn(task.files, operation.read) && reads < 2) {
      reads++;
      feedback = operation.read + '\n' + task.files[operation.read] + '\nFile reads remaining: ' + (2 - reads);
    } else if (++invalid <= 1) {
      feedback = 'Unsupported operation. Supply only the specified JSON with a listed file or supported boolean switches.';
    } else return { mark: 'I' };
    messages.push({ role: 'assistant', content: text }, { role: 'user', content: feedback });
  }
}
