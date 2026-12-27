// Shared by the two 13-file studies. Run untrusted submissions in an external,
// disposable sandbox. Node permissions only limit accidental access by fixtures.
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export function isWorkspacePath(path) {
  return typeof path === 'string' && path.split('/').every(part =>
    /^[a-zA-Z0-9_@-][a-zA-Z0-9_.@-]*$/.test(part) && !part.endsWith('.') &&
    !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part));
}

function nodeArgs(files, args) {
  const test = args[0] === '--test';
  const paths = (test ? args.slice(1) : args.slice(0, 1)).map(p => p.replace(/^\.\//, ''));
  if (paths.some(p => !isWorkspacePath(p) || !/\.[cm]?js$/.test(p) || !files.has(p))) return null;
  // Run the test runner in-process so fixtures never need child-process permission.
  if (test) return ['--test', '--experimental-test-isolation=none', ...paths.map(p => './' + p)];
  return paths.length ? ['--', './' + paths[0], ...args.slice(1)] : null;
}

function readGeneratedFiles(dir, files) {
  // Only the flat src/contracts directory is writable by a study generator.
  const contracts = join(dir, 'src', 'contracts');
  if (!lstatSync(contracts, { throwIfNoEntry: false })?.isDirectory()) return;
  for (const entry of readdirSync(contracts, { withFileTypes: true })) {
    if (!entry.isFile() || !isWorkspacePath(entry.name)) continue;
    files.set('src/contracts/' + entry.name, readFileSync(join(contracts, entry.name), 'utf8'));
  }
}

export function runStudyCommands(files, invocations, { syncWrites = false, timeoutMs }) {
  const commands = invocations.map(args => nodeArgs(files, args));
  if ([...files.keys()].some(p => !isWorkspacePath(p)) || !commands.length || commands.includes(null)) {
    return { exitCode: 1, isCheck: false, output: 'Expected workspace paths and a local Node script or test.' };
  }

  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'modulator-study-'));
  try {
    for (const [rel, content] of files) {
      const full = join(dir, rel);
      mkdirSync(dirname(full), { recursive: true });
      writeFileSync(full, content, { flag: 'wx' });
    }

    const outputs = [];
    let exitCode = 0;
    for (const args of commands) {
      const permissions = ['--permission', `--allow-fs-read=${dir}`];
      const generator = syncWrites && args[0] === '--' && args[1].startsWith('./scripts/');
      if (generator) permissions.push(`--allow-fs-write=${join(dir, 'src', 'contracts')}`);
      const res = spawnSync(process.execPath, [...permissions, ...args], {
        cwd: dir, env: {}, timeout: timeoutMs, killSignal: 'SIGKILL', encoding: 'utf8',
      });
      exitCode = res.status ?? 1;
      const text = `${res.stdout ?? ''}${res.stderr ?? ''}`.trim();
      if (text) outputs.push(text);
      if (generator) readGeneratedFiles(dir, files);
      if (exitCode !== 0) break;
    }
    const output = outputs.join('\n').slice(0, 2400) || (exitCode ? `Exit ${exitCode}` : 'OK (exit 0)');
    return { exitCode, isCheck: true, output };
  } catch (error) {
    return { exitCode: 1, isCheck: false, output: `Workspace error: ${error.message}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
