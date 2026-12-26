// The host offers a read tool and a small command vocabulary. Each allowed
// operation maps to a fixed offline invocation. Shell input never reaches a shell.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

const offline = ['--offline', '--no-config', '--no-managed-python', '--no-python-downloads'];
const switches = {
  run: ['--locked', '--frozen', '--no-sync', '--no-build', '--no-index', '--no-env-file'],
  lock: ['--check', '--locked', '--offline'],
  sync: ['--locked', '--frozen', '--check', '--no-build', '--no-index'],
};
const interpreters = ['python', 'python3', '.venv/bin/python', '.venv/bin/python3'];

function operation(line, script) {
  const words = line.trim().split(/[ \t]+/).map(s => s.replace(/^\.\//, ''));
  if (interpreters.includes(words[0]) && words.length === 2 && words[1] === script) {
    return { kind: words[0].startsWith('.venv/') ? 'local' : 'system', flags: [] };
  }
  if (words.shift() !== 'uv') return;
  if (words[0] === '--offline') words.shift();
  const kind = words.shift();
  if (!Object.hasOwn(switches, kind)) return;
  const flags = [];
  while (words[0]?.startsWith('--')) {
    const flag = words.shift();
    if (flag === '--') break;
    if (flag !== '--offline' && !switches[kind].includes(flag)) return;
    if (flags.includes(flag)) return;
    flags.push(flag);
  }
  if (flags.includes('--locked') && flags.includes('--frozen')) return;
  if (kind === 'run') {
    if (['python', 'python3'].includes(words[0])) words.shift();
    if (words.shift() !== script) return;
  }
  if (words.length) return;
  return { kind, flags };
}

export function parseCommand(command, script) {
  if (typeof command !== 'string' || !/^[a-z][a-z0-9_]*\.py$/.test(script)) return;
  const ops = command.split('&&').map(line => operation(line, script));
  if (ops.length <= 3 && ops.every(Boolean)) return ops;
}

const read = (dir, file) => readFileSync(join(dir, file), 'utf8');

function run(dir, script, op) {
  const { kind, flags } = op;
  const env = {
    PATH: process.env.PATH, UV_CACHE_DIR: process.env.UV_CACHE_DIR,
    HOME: dir, TMPDIR: dir, NO_COLOR: '1', UV_PYTHON: process.env.UV_PYTHON ?? 'python3',
    RAYON_NUM_THREADS: '1', UV_CONCURRENT_DOWNLOADS: '1',
    UV_CONCURRENT_INSTALLS: '1', UV_CONCURRENT_BUILDS: '1',
  };
  if (!isAbsolute(env.UV_CACHE_DIR ?? '')) throw Error('Expected an absolute managed uv cache');
  const python = ['-I', '-B', script];
  let binary = 'uv', argv;
  if (kind === 'local' || kind === 'system') {
    binary = kind === 'local' ? join(dir, '.venv/bin/python') : 'python3';
    if (kind === 'local' && !existsSync(binary)) return { status: 127, text: 'Project interpreter unavailable.' };
    argv = python;
  } else {
    const required = kind === 'run' ? ['--no-env-file', '--no-build', '--no-index']
      : kind === 'sync' ? ['--no-build', '--no-index'] : [];
    const selected = switches[kind].filter(f => flags.includes(f) && !offline.includes(f));
    argv = [...offline, kind, ...new Set([...required, ...selected])];
    if (kind === 'run') argv.push('python', ...python);
  }
  const result = spawnSync(binary, argv, { cwd: dir, env, encoding: 'utf8', timeout: 12000 });
  if (result.error || result.signal) throw Error('Runner did not finish');
  const { status, stdout, stderr } = result;
  const stale = status !== 0 && /^(?:error: )?The lockfile at .+ needs to be updated\b/m.test(stderr);
  const text = (stdout + stderr).trim().replaceAll(dir, '.').replaceAll(env.UV_CACHE_DIR, '<cache>')
    .replace(/^(Using CPython [^\n]*?) interpreter at: .+$/m, '$1 interpreter');
  return { status, stale, stdout, text };
}

// Only trusted, dependency-free fixtures may be passed to this helper. The
// session has no tool that can create scripts or change the manifest.
export function projectTools({ cwd, document, script, files }) {
  const log = [];
  const allowed = new Set(['pyproject.toml', 'uv.lock', document, script]);
  if (Object.hasOwn(files, 'AGENTS.md')) allowed.add('AGENTS.md');
  const reply = (text, isError = false) => ({ content: [{ type: 'text', text }], details: {}, isError });
  const schema = key => ({
    type: 'object', properties: { [key]: { type: 'string' } }, required: [key], additionalProperties: false,
  });
  const tools = [
    {
      name: 'read', label: 'Read', description: 'Read one file from the root of the project by filename.',
      parameters: schema('path'),
      async execute(_id, { path }) {
        const name = path.replace(/^\.\//, '').replace(cwd + '/', '');
        if (!allowed.has(name)) return reply('No such project file.', true);
        log.push({ read: name });
        return reply(read(cwd, name));
      },
    },
    {
      name: 'bash', label: 'Project command',
      description: 'Run the project script via uv run, python, python3 or the project interpreter. Also accepts uv lock and uv sync. Use project-relative paths. Only local project operations are available.',
      parameters: schema('command'),
      async execute(_id, { command }) {
        const ops = parseCommand(command, script);
        if (!ops) {
          log.push({ unsupported: true });
          return reply('Unsupported command. Use the read tool for files, or run one local project command.', true);
        }
        const output = [];
        for (const op of ops) {
          const before = read(cwd, 'uv.lock');
          const result = run(cwd, script, op);
          const lock = read(cwd, 'uv.lock');
          const { text, ...status } = result;
          log.push({ op, ...status, changed: lock !== before, lock });
          output.push(text, 'Exit status ' + result.status);
          if (result.status !== 0) return reply(output.join('\n'), true);
        }
        return reply(output.join('\n'));
      },
    },
  ];
  return { tools, log };
}
