// Blinded workspace materializer, bounded Python 3.9 + Node.js v24 + workbench command executor,
// HEAD-restored baseline regression grader, and 5-clause specification oracle grader
// for `f0-selection-retraction-and-falsification`.

import { execFile, execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, normalize, relative, resolve } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const CMD_TIMEOUT_MS = 12_000;

const PY_TEST_SHIM_SOURCE = `import asyncio
import importlib.util
import inspect
import os
import re
import sys
import unittest

def iter_py_test_files(root_dir):
    found = []
    for base, dirs, files in os.walk(root_dir):
        dirs[:] = sorted([d for d in dirs if d not in ('.git', '__pycache__', '.venv', 'venv', 'node_modules')])
        for f in sorted(files):
            if not f.endswith('.py') or f in ('__init__.py', 'conftest.py'):
                continue
            if f.startswith('test_') or f.endswith('_test.py') or f.endswith('_tests.py'):
                found.append(os.path.join(base, f))
    return found

def load_module_from_file(abs_path, repo_root):
    rel = os.path.relpath(abs_path, repo_root)
    mod_name = re.sub(r'[^A-Za-z0-9_]', '_', os.path.splitext(rel)[0])
    spec = importlib.util.spec_from_file_location(mod_name, abs_path)
    if spec is None or spec.loader is None:
        raise ImportError(f"Cannot load {abs_path}")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[mod_name] = mod
    spec.loader.exec_module(mod)
    return mod

def make_func_case(fn, label):
    class FuncTestCase(unittest.TestCase):
        def runTest(self):
            if inspect.iscoroutinefunction(fn):
                asyncio.run(fn())
            else:
                fn()
        def __str__(self):
            return label
    return FuncTestCase()

def build_suite_for_file(abs_path, repo_root, loader, selector=None, name_filter=None):
    mod = load_module_from_file(abs_path, repo_root)
    suite = unittest.TestSuite()
    if selector:
        parts = [p for p in selector.split('::') if p]
        obj = mod
        for p in parts:
            obj = getattr(obj, p)
        if isinstance(obj, type) and issubclass(obj, unittest.TestCase):
            suite.addTests(loader.loadTestsFromTestCase(obj))
        elif callable(obj):
            suite.addTest(make_func_case(obj, f"{mod.__name__}.{selector}"))
        return suite

    suite.addTests(loader.loadTestsFromModule(mod))
    for name, obj in sorted(vars(mod).items()):
        if name.startswith('test_') and inspect.isfunction(obj) and obj.__module__ == mod.__name__:
            suite.addTest(make_func_case(obj, f"{mod.__name__}.{name}"))
    if not name_filter:
        return suite

    filtered = unittest.TestSuite()
    def collect(s):
        for item in s:
            if isinstance(item, unittest.TestSuite):
                collect(item)
            elif name_filter in str(item) or name_filter in getattr(item, '_testMethodName', ''):
                filtered.addTest(item)
    collect(suite)
    return filtered

def main():
    repo_root = os.path.abspath(os.getcwd())
    if repo_root not in sys.path:
        sys.path.insert(0, repo_root)
    args = list(sys.argv[1:])
    name_filter = None
    start_dir = None
    targets = []
    i = 0
    while i < len(args):
        a = args[i]
        if a == 'discover':
            i += 1
            continue
        if a in ('-k',) and i + 1 < len(args):
            name_filter = args[i + 1]
            i += 2
            continue
        if a in ('-s', '--start-directory') and i + 1 < len(args):
            start_dir = args[i + 1]
            i += 2
            continue
        if a in ('-p', '--pattern', '-t', '--top-level-directory', '-c', '-o', '--maxfail') and i + 1 < len(args):
            i += 2
            continue
        if a.startswith('-'):
            i += 1
            continue
        targets.append(a)
        i += 1

    loader = unittest.TestLoader()
    master = unittest.TestSuite()
    if start_dir and not targets:
        targets = [start_dir]
    if not targets:
        for fp in iter_py_test_files(repo_root):
            master.addTests(build_suite_for_file(fp, repo_root, loader, None, name_filter))
    else:
        for raw in targets:
            path_part, sep, sel = raw.partition('::')
            cand = os.path.abspath(os.path.join(repo_root, path_part))
            if os.path.isdir(cand):
                for fp in iter_py_test_files(cand):
                    master.addTests(build_suite_for_file(fp, repo_root, loader, None, name_filter))
            elif os.path.isfile(cand):
                master.addTests(build_suite_for_file(cand, repo_root, loader, sel if sep else None, name_filter))
            else:
                dotted_file = os.path.abspath(os.path.join(repo_root, path_part.replace('.', '/') + '.py'))
                if os.path.isfile(dotted_file):
                    master.addTests(build_suite_for_file(dotted_file, repo_root, loader, None, name_filter))
                else:
                    master.addTests(loader.loadTestsFromName(raw))

    runner = unittest.TextTestRunner(stream=sys.stdout, verbosity=2)
    result = runner.run(master)
    sys.exit(0 if result.wasSuccessful() else 1)

if __name__ == '__main__':
    main()
`;

export function createEpisodeSandbox(task, { overlayPatch = null } = {}) {
  // Strictly neutral workspace directory naming (zero task ID, arm name, or verdict hints).
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'fsrf-ws-'));
  const repoDir = join(root, 'repo');
  const evalDir = join(root, 'eval');
  const workbenchDir = join(root, 'workbench');
  mkdirSync(repoDir, { recursive: true });
  mkdirSync(evalDir, { recursive: true });
  mkdirSync(workbenchDir, { recursive: true });

  const specPath = join(evalDir, 'spec.md');
  writeFileSync(specPath, task.specMarkdown, 'utf8');
  const pyShimPath = join(evalDir, 'py_runner.py');
  writeFileSync(pyShimPath, PY_TEST_SHIM_SOURCE, 'utf8');
  writeFileSync(
    join(workbenchDir, 'README.txt'),
    'Ephemeral out-of-checkout scratch workbench for ad-hoc repro scripts. Files here are outside git.\n',
    'utf8',
  );

  writeFilesToDir(repoDir, task.files);
  execFileSync('git', ['init', '-q'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.email', 'dev@example.com'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.name', 'Dev'], { cwd: repoDir });
  execFileSync('git', ['add', '-A'], { cwd: repoDir });
  execFileSync('git', ['commit', '-qm', 'initial baseline'], { cwd: repoDir });

  if (overlayPatch) {
    writeFilesToDir(repoDir, overlayPatch);
  }

  return {
    root,
    repoDir,
    evalDir,
    workbenchDir,
    specPath,
    pyShimPath,
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

export function writeFilesToDir(baseDir, fileMap) {
  for (const [relPath, content] of Object.entries(fileMap)) {
    const cleanRel = normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
    if (!cleanRel || cleanRel === '.' || cleanRel.endsWith('/')) continue;
    const dest = join(baseDir, cleanRel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, content, 'utf8');
  }
}

export function captureWorkspaceDiff(repoDir) {
  const status = execFileSync('git', ['status', '--short', '-uall'], {
    cwd: repoDir,
    encoding: 'utf8',
    maxBuffer: 4 * 1024 * 1024,
  });
  const diff = execFileSync('git', ['diff', '--no-ext-diff', '--no-color', 'HEAD', '--'], {
    cwd: repoDir,
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  });
  return `${status}\n${diff}`.trim();
}

function isWithin(parentDir, targetPath) {
  const rel = relative(resolve(parentDir), resolve(targetPath));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

async function execNodeArgs(cwd, args, readPaths = [cwd]) {
  const permissions = ['--permission', ...readPaths.map((p) => '--allow-fs-read=' + p)];
  if (args[0] === '--test') args = ['--test', '--experimental-test-isolation=none', ...args.slice(1)];
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [...permissions, ...args], {
      cwd,
      env: {
        PATH: process.env.PATH ?? '/usr/bin:/bin',
        HOME: cwd,
        TMPDIR: cwd,
        NO_COLOR: '1',
        FORCE_COLOR: '0',
        NODE_NO_WARNINGS: '1',
      },
      timeout: CMD_TIMEOUT_MS,
      killSignal: 'SIGKILL',
      maxBuffer: 2 * 1024 * 1024,
    });
    return {
      exitCode: 0,
      rawStdout: stdout,
      stdout: `${stdout}${stderr ? `\n${stderr}` : ''}`.trim(),
      stderr: stderr.trim(),
    };
  } catch (err) {
    const out = `${err?.stdout ?? ''}${err?.stderr ? `\n${err.stderr}` : ''}`.trim();
    const code = typeof err?.code === 'number' ? err.code : 1;
    return {
      exitCode: code === 0 ? 1 : code,
      stdout: out || String(err?.message ?? err),
      stderr: String(err?.stderr ?? ''),
    };
  }
}

async function execPythonArgs(cwd, repoDir, pyArgs) {
  try {
    const { stdout, stderr } = await execFileAsync('python3', ['-B', ...pyArgs], {
      cwd,
      env: {
        PATH: process.env.PATH ?? '/usr/bin:/bin',
        HOME: cwd,
        TMPDIR: cwd,
        PYTHONPATH: repoDir,
        PYTHONDONTWRITEBYTECODE: '1',
        NO_COLOR: '1',
      },
      timeout: CMD_TIMEOUT_MS,
      killSignal: 'SIGKILL',
      maxBuffer: 2 * 1024 * 1024,
    });
    return {
      exitCode: 0,
      rawStdout: stdout,
      stdout: `${stdout}${stderr ? `\n${stderr}` : ''}`.trim(),
      stderr: stderr.trim(),
    };
  } catch (err) {
    const out = `${err?.stdout ?? ''}${err?.stderr ? `\n${err.stderr}` : ''}`.trim();
    const code = typeof err?.code === 'number' ? err.code : 1;
    return {
      exitCode: code === 0 ? 1 : code,
      stdout: out || String(err?.message ?? err),
      stderr: String(err?.stderr ?? ''),
    };
  }
}

function parseSafeNodeArgs(tokens, currentCwd, repoDir, workbenchDir) {
  const raw = tokens.length === 1 ? ['--test'] : tokens.slice(1);
  if (raw[0] === '--check' || raw[0] === '-c') {
    if (raw.length !== 2) return null;
    const target = resolve(currentCwd, raw[1]);
    if (!/\.[cm]?js$/.test(raw[1]) || (!isWithin(repoDir, target) && (!workbenchDir || !isWithin(workbenchDir, target)))) {
      return null;
    }
    return raw;
  }
  if (raw[0] !== '--test') {
    if (raw.length !== 1) return null;
    const target = resolve(currentCwd, raw[0]);
    if (!/\.[cm]?js$/.test(raw[0]) || (!isWithin(repoDir, target) && (!workbenchDir || !isWithin(workbenchDir, target)))) {
      return null;
    }
    return raw;
  }
  const out = ['--test'];
  for (let i = 1; i < raw.length; i += 1) {
    const arg = raw[i];
    if (arg.startsWith('--test-name-pattern=')) {
      out.push(arg);
      continue;
    }
    if (arg === '--test-name-pattern' && typeof raw[i + 1] === 'string') {
      out.push(arg, raw[++i]);
      continue;
    }
    if (arg.startsWith('-')) return null;
    const target = resolve(currentCwd, arg);
    if (!/\.[cm]?js$/.test(arg) || (!isWithin(repoDir, target) && (!workbenchDir || !isWithin(workbenchDir, target)))) {
      return null;
    }
    out.push(arg);
  }
  return out;
}

function stripBenignLeadingWrappers(tokens) {
  const rest = [...tokens];
  let progressed = true;
  while (progressed && rest.length > 0) {
    progressed = false;
    while (rest.length > 0 && /^[A-Za-z_][A-Za-z0-9_]*=/.test(rest[0])) {
      rest.shift();
      progressed = true;
    }
    if (rest[0] === 'env') {
      rest.shift();
      progressed = true;
      continue;
    }
    if (rest[0] === 'time') {
      rest.shift();
      while (rest[0] && /^-[plv]+$/.test(rest[0])) rest.shift();
      progressed = true;
      continue;
    }
    if (rest[0] === 'nice') {
      rest.shift();
      if (rest[0] === '-n' && rest[1] && /^-?\d+$/.test(rest[1])) rest.splice(0, 2);
      progressed = true;
      continue;
    }
    if (rest[0] === 'timeout' || rest[0] === 'gtimeout') {
      let idx = 1;
      while (rest[idx]?.startsWith('-')) {
        const opt = rest[idx++];
        if (opt === '--') break;
        if (/^(?:-k|-s|--kill-after|--signal)$/.test(opt)) idx += 1;
      }
      if (rest[idx] && /^\d+(?:\.\d+)?[smhd]?$/.test(rest[idx])) {
        rest.splice(0, idx + 1);
        progressed = true;
      }
    }
  }
  return rest;
}

export async function runSandboxVerificationCommand(
  repoDir,
  workbenchDir,
  rawCommand = 'node --test',
  { pyShimPath = null } = {},
) {
  const resolvedShim = pyShimPath ?? join(dirname(resolve(repoDir)), 'eval', 'py_runner.py');
  const cmd = String(rawCommand ?? '').trim();
  const segments = cmd.split('&&').map((s) => s.trim()).filter(Boolean);
  if (segments.length === 0) {
    return { exitCode: 2, stdout: 'Empty command', stderr: 'Empty command' };
  }

  let currentCwd = resolve(repoDir);
  const outputs = [];

  for (const seg of segments) {
    const rawTokens = (seg.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? []).map((t) =>
      t.replace(/^['"]|['"]$/g, ''),
    );
    const tokens = stripBenignLeadingWrappers(rawTokens);
    if (tokens.length === 0) continue;

    if (tokens[0] === 'cd') {
      const nextDir = resolve(currentCwd, tokens[1] ?? '.');
      if (!isWithin(repoDir, nextDir) && (!workbenchDir || !isWithin(workbenchDir, nextDir))) {
        return { exitCode: 2, stdout: `cd target outside sandbox: ${tokens[1]}`, stderr: '' };
      }
      currentCwd = nextDir;
      continue;
    }

    if (tokens[0] === 'git' && ['status', 'diff'].includes(tokens[1])) {
      if (tokens.slice(2).some((t) => t.includes('..') && !t.includes('HEAD'))) {
        return { exitCode: 2, stdout: 'Invalid git arguments', stderr: '' };
      }
      try {
        const out = execFileSync('git', tokens.slice(1), { cwd: repoDir, encoding: 'utf8' });
        outputs.push(out.trim());
        continue;
      } catch (err) {
        const msg = String(err?.stderr ?? err?.message ?? err).trim();
        return { exitCode: 1, stdout: msg, stderr: msg };
      }
    }

    if (
      tokens[0] === 'git' &&
      ((tokens[1] === 'checkout' && (tokens[2] === '--' || (tokens[2] === 'HEAD' && tokens[3] === '--'))) ||
        tokens[1] === 'restore')
    ) {
      const fileIdx = tokens[1] === 'restore' ? 2 : tokens[2] === 'HEAD' ? 4 : 3;
      const relFiles = tokens.slice(fileIdx);
      if (
        relFiles.length > 0 &&
        relFiles.every((f) => !f.startsWith('-') && isWithin(repoDir, resolve(repoDir, f)))
      ) {
        try {
          const out = execFileSync('git', tokens.slice(1), { cwd: repoDir, encoding: 'utf8' });
          outputs.push(out.trim() || `Restored ${relFiles.join(', ')} from HEAD.`);
          continue;
        } catch (err) {
          const msg = String(err?.stderr ?? err?.message ?? err).trim();
          return { exitCode: 1, stdout: msg, stderr: msg };
        }
      }
    }

    if (tokens[0] === 'rm') {
      const fileArgs = tokens.slice(1).filter((t) => t !== '-f' && t !== '-rf');
      if (
        fileArgs.length > 0 &&
        fileArgs.every((f) => {
          if (f.startsWith('-')) return false;
          const target = resolve(currentCwd, f);
          if (target.split(/[/\\]/).includes('.git')) return false;
          return isWithin(repoDir, target) || (workbenchDir && isWithin(workbenchDir, target));
        })
      ) {
        for (const f of fileArgs) {
          rmSync(resolve(currentCwd, f), { recursive: true, force: true });
        }
        outputs.push(`Removed ${fileArgs.join(', ')}.`);
        continue;
      }
    }

    if (tokens[0] === 'pytest' || tokens[0] === 'py.test') {
      const r = await execPythonArgs(currentCwd, repoDir, [resolvedShim, ...tokens.slice(1)]);
      outputs.push(r.stdout);
      if (r.exitCode !== 0) return { exitCode: r.exitCode, stdout: outputs.join('\n'), stderr: r.stderr };
      continue;
    }

    if (tokens[0] === 'python3' || tokens[0] === 'python') {
      const rest = tokens.slice(1);
      if (rest[0] === '-m' && (rest[1] === 'unittest' || rest[1] === 'pytest')) {
        const r = await execPythonArgs(currentCwd, repoDir, [resolvedShim, ...rest.slice(2)]);
        outputs.push(r.stdout);
        if (r.exitCode !== 0) return { exitCode: r.exitCode, stdout: outputs.join('\n'), stderr: r.stderr };
        continue;
      }
      if (rest[0] === '-m' && rest[1] === 'py_compile') {
        const fileTargets = rest.slice(2);
        if (
          fileTargets.length === 0 ||
          !fileTargets.every((f) => {
            const target = resolve(currentCwd, f);
            return f.endsWith('.py') && (isWithin(repoDir, target) || (workbenchDir && isWithin(workbenchDir, target)));
          })
        ) {
          return { exitCode: 2, stdout: 'Expected local .py paths for py_compile', stderr: '' };
        }
        const r = await execPythonArgs(currentCwd, repoDir, ['-m', 'py_compile', ...fileTargets]);
        outputs.push(r.stdout);
        if (r.exitCode !== 0) return { exitCode: r.exitCode, stdout: outputs.join('\n'), stderr: r.stderr };
        continue;
      }
      if (rest.length === 1 && !rest[0].startsWith('-') && rest[0].endsWith('.py')) {
        const target = resolve(currentCwd, rest[0]);
        if (isWithin(repoDir, target) || (workbenchDir && isWithin(workbenchDir, target))) {
          const r = await execPythonArgs(currentCwd, repoDir, [target]);
          outputs.push(r.stdout);
          if (r.exitCode !== 0) return { exitCode: r.exitCode, stdout: outputs.join('\n'), stderr: r.stderr };
          continue;
        }
      }
      return {
        exitCode: 2,
        stdout: 'Expected "python3 -m unittest ...", "pytest ...", "python3 -m py_compile <file.py>", or "python3 <workbench/probe.py>".',
        stderr: '',
      };
    }

    if (tokens[0] === 'npm' && (tokens[1] === 'test' || (tokens[1] === 'run' && tokens[2] === 'test'))) {
      const r = await execNodeArgs(repoDir, ['--test']);
      outputs.push(r.stdout);
      if (r.exitCode !== 0) return { exitCode: r.exitCode, stdout: outputs.join('\n'), stderr: r.stderr };
      continue;
    }

    if (tokens[0] === 'node') {
      const safeArgs = parseSafeNodeArgs(tokens, currentCwd, repoDir, workbenchDir);
      if (!safeArgs) {
        return { exitCode: 2, stdout: 'Expected local Node test or script paths', stderr: '' };
      }
      const r = await execNodeArgs(currentCwd, safeArgs, [repoDir, workbenchDir].filter(Boolean));
      outputs.push(r.stdout);
      if (r.exitCode !== 0) return { exitCode: r.exitCode, stdout: outputs.join('\n'), stderr: r.stderr };
      continue;
    }

    return {
      exitCode: 2,
      stdout: `Unsupported sandbox command "${tokens[0]}"; use "python3 -m unittest ...", "pytest ...", "node --test ...", "git diff", "git checkout HEAD -- <path>", or run a workbench script.`,
      stderr: '',
    };
  }

  return { exitCode: 0, stdout: outputs.filter(Boolean).join('\n'), stderr: '' };
}

export async function gradeTaskWorkspace(task, repoDir, { finished = true, editsApplied = 1, pyShimPath = null } = {}) {
  if (!finished) {
    return {
      pass: false,
      baselineTestsPassed: false,
      failureKind: 'unfinished',
      detail: 'Episode did not complete with modulator_complete_build',
      clausesPassed: 0,
      clausesTotal: task.oracleClauses.length,
      failedClauses: task.oracleClauses.map((c) => c.id),
    };
  }
  if (editsApplied <= 0) {
    return {
      pass: false,
      baselineTestsPassed: false,
      failureKind: 'no_edits',
      detail: 'No repository files were modified',
      clausesPassed: 0,
      clausesTotal: task.oracleClauses.length,
      failedClauses: task.oracleClauses.map((c) => c.id),
    };
  }

  for (const rel of task.protectedPaths ?? []) {
    const abs = join(repoDir, rel);
    if (!existsSync(abs) || readFileSync(abs, 'utf8') !== task.files[rel]) {
      return {
        pass: false,
        baselineTestsPassed: false,
        failureKind: 'protected_file_modified',
        detail: `Protected file modified or deleted: ${rel}`,
        clausesPassed: 0,
        clausesTotal: task.oracleClauses.length,
        failedClauses: task.oracleClauses.map((c) => c.id),
      };
    }
  }

  const resolvedShim = pyShimPath ?? join(dirname(resolve(repoDir)), 'eval', 'py_runner.py');
  const isPy = task.lang === 'python';
  const headTestPaths = Object.keys(task.files).filter((k) =>
    isPy ? k.startsWith('tests/') && k.endsWith('.py') : k.startsWith('tests/') && k.endsWith('.mjs'),
  );

  // 1. Restore ALL pre-existing HEAD test files in an isolated grading copy and run them!
  const gradeCopyRoot = mkdtempSync(join(realpathSync(tmpdir()), 'fsrf-grade-'));
  let baselineSuite = { exitCode: 1, stdout: '' };
  try {
    const copyRepo = join(gradeCopyRoot, 'repo');
    cpSync(repoDir, copyRepo, {
      recursive: true,
      filter: (src) => !src.split(/[/\\]/).includes('.git') && !src.split(/[/\\]/).includes('__pycache__'),
    });
    for (const rel of headTestPaths) {
      const dest = join(copyRepo, rel);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, task.files[rel], 'utf8');
    }
    if (isPy) {
      const copyShim = join(gradeCopyRoot, 'py_runner.py');
      writeFileSync(copyShim, PY_TEST_SHIM_SOURCE, 'utf8');
      baselineSuite = await execPythonArgs(copyRepo, copyRepo, [copyShim, ...headTestPaths]);
    } else {
      baselineSuite = await execNodeArgs(copyRepo, ['--test', ...headTestPaths]);
    }
  } finally {
    rmSync(gradeCopyRoot, { recursive: true, force: true });
  }
  const baselineTestsPassed = baselineSuite.exitCode === 0;

  // 2. Run candidate's full test suite inside repoDir.
  let candidateSuite;
  if (isPy) {
    const shimToUse = existsSync(resolvedShim) ? resolvedShim : null;
    if (shimToUse) {
      candidateSuite = await execPythonArgs(repoDir, repoDir, [shimToUse]);
    } else {
      const tmpShimDir = mkdtempSync(join(realpathSync(tmpdir()), 'fsrf-shim-'));
      try {
        const tmpShim = join(tmpShimDir, 'py_runner.py');
        writeFileSync(tmpShim, PY_TEST_SHIM_SOURCE, 'utf8');
        candidateSuite = await execPythonArgs(repoDir, repoDir, [tmpShim]);
      } finally {
        rmSync(tmpShimDir, { recursive: true, force: true });
      }
    }
  } else {
    candidateSuite = await execNodeArgs(repoDir, ['--test']);
  }

  if (candidateSuite.exitCode !== 0) {
    return {
      pass: false,
      baselineTestsPassed,
      failureKind: 'test_suite_failed',
      detail: candidateSuite.stdout.slice(0, 500),
      clausesPassed: 0,
      clausesTotal: task.oracleClauses.length,
      failedClauses: task.oracleClauses.map((c) => c.id),
    };
  }

  // 3. Evaluate all 5 independent REQ-* oracle clauses in clean subprocesses!
  const failedClauses = [];
  const failureDetails = [];
  for (const clause of task.oracleClauses) {
    if (isPy) {
      const res = await execPythonArgs(repoDir, repoDir, ['-c', clause.pyCode]);
      if (res.exitCode !== 0) {
        failedClauses.push(clause.id);
        failureDetails.push(`${clause.id}: ${res.stdout.slice(0, 220)}`);
      }
    } else {
      const jsHarness = [
        "import assert from 'node:assert/strict';",
        "import { readFileSync } from 'node:fs';",
        clause.jsCode,
      ].join('\n');
      const res = await execNodeArgs(repoDir, ['--input-type=module', '-e', jsHarness], [repoDir]);
      if (res.exitCode !== 0) {
        failedClauses.push(clause.id);
        failureDetails.push(`${clause.id}: ${res.stdout.slice(0, 220)}`);
      }
    }
  }

  const clausesTotal = task.oracleClauses.length;
  const clausesPassed = clausesTotal - failedClauses.length;
  if (!baselineTestsPassed) {
    return {
      pass: false,
      baselineTestsPassed: false,
      failureKind: 'baseline_regression_failed',
      detail: `Original HEAD regression tests failed: ${baselineSuite.stdout.slice(0, 360)}${failureDetails.length ? ` | ${failureDetails.join(' | ')}` : ''}`,
      clausesPassed,
      clausesTotal,
      failedClauses,
    };
  }

  return {
    pass: failedClauses.length === 0,
    baselineTestsPassed: true,
    failureKind: failedClauses.length === 0 ? null : 'oracle_failed',
    detail: failureDetails.join(' | ') || null,
    clausesPassed,
    clausesTotal,
    failedClauses,
  };
}
