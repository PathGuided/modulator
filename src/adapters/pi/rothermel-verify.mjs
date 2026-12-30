// $0-LLM (<3ms) Rothermel Scoped Post-Edit Verification & RDEPS Affected Test Cone Gate.
// Combines comment/whitespace-normalized executable JS diffing, in-process ESM syntax
// and named-import pre-screening, and reverse-import affected test-cone detection to catch
// real syntax/import breaks and unrun downstream regression tests before build completion.

import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, posix } from 'node:path';
import vm from 'node:vm';
import { checkoutRoot, isPathOutsideCheckout, resolveInsideCheckout } from './observations.mjs';
import { normalizeTestFileArg, npxCommandIndex, parseShellCommand, pytestInvocation, pythonToolInvocation, splitShellCommand } from '../../shell-command.mjs';
import { isTestFilePath } from '../../habit-guards.mjs';

const SKIP_DIRS = new Set([
  '.git', 'node_modules', '_build', 'deps', 'dist', 'build', 'out',
  'target', '.next', '.nuxt', '.cache', 'vendor', 'coverage', 'tmp',
]);
const JS_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx']);
const SOURCE_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.ex', '.py', '.go', '.rs']);
// Match one default, namespace or named clause. Searching across statements
// can attach a package's bindings to the next relative module.
const LOCAL_FROM =
  /^[ \t]*(?:import|export)\s+((?:type\s+)?(?:[\p{ID_Continue}$]+\s*,\s*)?(?:[\p{ID_Continue}$]+|\*(?:\s+as\s+[\p{ID_Continue}$]+)?|\{[^{}]*\}))\s+from\s+['"](\.[^'"]+)['"]/gmu;
const MAX_SCAN_FILES = 900;
const MAX_PY_SCAN_FILES = 2200;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_PY_SCAN_SLICE_CHARS = 48 * 1024;

function readBounded(cwd, relPath) {
  const res = resolveInsideCheckout(cwd, relPath);
  if (!res.ok) return null;
  try {
    const st = lstatSync(res.absPath, { throwIfNoEntry: false });
    if (!st || !st.isFile() || st.size > MAX_FILE_BYTES) return null;
    const text = readFileSync(res.absPath, 'utf8');
    return text.includes('\u0000') ? null : text;
  } catch {
    return null;
  }
}

function isRunnableJsTestFile(rel) {
  if (!isTestFilePath(rel)) return false;
  // A fixture doesn't inherit test status from its parent suite (including suffixed
  // fixture/helper directories like `tests/fixtures-extensions/pm.js`). Keep explicit
  // test filenames and test directories within the fixture.
  const localPath = rel
    .split(/(?:^|\/)(?:__(?:fixtures?|mocks?|stubs?)__|(?:fixtures?|mocks?|stubs?|testdata)(?:[-_][^/]*)?)\//i)
    .at(-1);
  return localPath === rel || isTestFilePath(localPath);
}

function collectJsFiles(cwd) {
  const files = new Map();
  const stack = [''];
  while (stack.length > 0 && files.size < MAX_SCAN_FILES) {
    const relDir = stack.pop();
    const absDir = relDir ? join(cwd, relDir) : cwd;
    let entries;
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const ent of entries) {
      if (ent.isSymbolicLink()) continue;
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        if (!SKIP_DIRS.has(ent.name) && !ent.name.startsWith('.')) stack.push(rel);
        continue;
      }
      if (!ent.isFile() || !JS_EXTS.has(extname(ent.name).toLowerCase())) continue;
      const abs = join(cwd, rel);
      try {
        const st = lstatSync(abs);
        if (st.size > 160 * 1024) continue;
        const text = readFileSync(abs, 'utf8');
        if (!text.includes('\u0000')) files.set(rel, text);
      } catch {
        continue;
      }
    }
  }
  return files;
}

export function normalizeExecutableJs(source) {
  const s = String(source ?? '').replace(/\r\n/g, '\n');
  let out = '';
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    const next = s[i + 1];
    if (c === '/' && next === '/') {
      i += 2;
      while (i < s.length && s[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && next === '*') {
      i += 2;
      while (i < s.length && !(s[i] === '*' && s[i + 1] === '/')) i += 1;
      i += 2;
      out += ' ';
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      const q = c;
      out += c;
      i += 1;
      while (i < s.length) {
        const ch = s[i];
        out += ch;
        i += 1;
        if (ch === '\\' && i < s.length) {
          out += s[i];
          i += 1;
          continue;
        }
        if (ch === q) break;
      }
      continue;
    }
    out += c;
    i += 1;
  }
  return out.replace(/\s+/g, ' ').trim();
}

export function checkInProcessEsmSyntax(filePath, source, absPath = null) {
  if (!/\.[cm]?js$/i.test(filePath)) return null;
  const norm = String(source ?? '').replace(/\r\n/g, '\n');
  const stripped = norm
    .replace(/^[ \t]*import[ \t]+[\s\S]*?[ \t]+from[ \t]+['"][^'"]+['"][ \t]*;?/gm, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/^[ \t]*import[ \t]+['"][^'"]+['"][ \t]*;?/gm, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/^[ \t]*export[ \t]+\*[ \t]+from[ \t]+['"][^'"]+['"][ \t]*;?/gm, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/^[ \t]*export[ \t]*\{[^}]*\}[ \t]*(?:from[ \t]+['"][^'"]+['"])?[ \t]*;?/gm, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/^[ \t]*export[ \t]+default[ \t]+/gm, 'void ')
    .replace(/^[ \t]*export[ \t]+(?=(?:async[ \t]+)?(?:function|class|const|let|var)\b)/gm, '');
  try {
    new vm.Script(`(async function(){\n${stripped}\n})`, { filename: filePath });
    return null;
  } catch (err) {
    // Confirm vm.Script positives against Node's real parser (`node --check`) when absPath
    // is available so valid ESM constructs (`import.meta`, template literals containing `export`,
    // etc.) produce zero false syntax alarms.
    if (absPath) {
      try {
        execFileSync(process.execPath, ['--check', absPath], {
          encoding: 'utf8',
          timeout: 1500,
          stdio: ['ignore', 'ignore', 'pipe'],
          windowsHide: true,
        });
        return null;
      } catch (nodeErr) {
        if (nodeErr?.code === 'ETIMEDOUT' || nodeErr?.code === 'ENOENT') return null;
        const stderrLine = String(nodeErr?.stderr ?? '')
          .split(/\r?\n/)
          .find((l) => /SyntaxError:/i.test(l));
        return stderrLine
          ? `SyntaxError in ${filePath}: ${stderrLine.replace(/^.*SyntaxError:\s*/i, '').trim()}`
          : `SyntaxError in ${filePath}: ${err?.message ?? 'parse failure'}`;
      }
    }
    return `SyntaxError in ${filePath}: ${err?.message ?? 'parse failure'}`;
  }
}

function extractEsmExports(source) {
  const code = String(source ?? '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const names = new Set();
  for (const m of code.matchAll(/^\s*export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/gm)) {
    names.add(m[1]);
  }
  if (/^\s*export\s+default\b/m.test(code)) names.add('default');
  for (const m of code.matchAll(/^\s*export\s*\{([^}]*)\}/gm)) {
    for (const part of m[1].split(',').map((x) => x.trim()).filter(Boolean)) {
      const [orig, alias] = part.split(/\s+as\s+/).map((x) => x.trim());
      if (alias || orig) names.add(alias || orig);
    }
  }
  return names;
}

function resolveRelJs(fromFile, spec, fileSet) {
  const base = posix.normalize(posix.join(posix.dirname(fromFile), spec));
  const cands = [
    base,
    base.replace(/\.js$/, '.ts'),
    base.replace(/\.js$/, '.tsx'),
    base.replace(/\.mjs$/, '.mts'),
    `${base}.mjs`,
    `${base}.js`,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.jsx`,
    `${base}/index.mjs`,
    `${base}/index.js`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
  ];
  return cands.find((c) => fileSet.has(c)) ?? null;
}

function testInvocation(tokens, start) {
  let words = tokens.slice(start);
  const launcher = posix.basename(words[0]);
  if (['npx', 'bunx'].includes(launcher)) words = words.slice(npxCommandIndex(words));
  else if (['pnpm', 'yarn'].includes(launcher) && words[1] === 'exec') words = words.slice(2);

  const tool = posix.basename(words[0] ?? '');
  const args = words.slice(1);
  if (tool === 'node') return args.includes('--test') ? { args, tool } : null;
  if (['vitest', 'jest', 'mocha'].includes(tool)) return { args, tool };
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(tool)) {
    const script = args[0] === 'run' ? 1 : 0;
    if (/^(?:test\b|vitest$|jest$|mocha$)/.test(args[script])) return { args: args.slice(script + 1), tool: args[script] };
  }
  if (['deno', 'mix', 'cargo', 'go'].includes(tool) && args[0] === 'test') return { args: args.slice(1), tool };
  const pytest = pytestInvocation(words, tokens.slice(0, start));
  if (pytest) {
    if (pytest.args.some(arg => PYTEST_NO_RUN.test(arg))) return null;
    return { ...pytest, tool: 'pytest', launcher };
  }
  const unittest = pythonToolInvocation(words, 'unittest', { moduleOnly: true });
  if (unittest && !unittest.args.some(arg => /^(?:--help|-[vqfcb]*h.*)$/.test(arg))) {
    return { ...unittest, tool: 'unittest', launcher };
  }
  return null;
}

const TEST_FILTER = /^(?:--test-name-pattern|--test-skip-pattern|--test-shard|--test-only|--testNamePattern|-t|-k|--only|--grep)(?:=|$)/;
const NODE_VALUE_OPTIONS = new Set([
  '--import', '--require', '-r', '--loader', '--experimental-loader', '--env-file',
  '--test-reporter', '--test-reporter-destination', '--test-timeout', '--test-concurrency',
]);
const VITEST_VALUE_OPTIONS = new Set(['-c', '--config', '--reporter', '--maxWorkers', '--environment']);
const PYTEST_VALUE_OPTIONS = new Set([
  '--config-file', '--confcutdir', '-W', '--durations-min', '--numprocesses',
  '-c', '-o', '-p', '-r', '-n', '--override-ini', '--rootdir', '--junitxml', '--junit-xml',
  '--tb', '--capture', '--color', '--maxfail', '--basetemp', '--durations', '--log-file',
  '--log-level', '--log-cli-level', '--log-file-level', '--log-format', '--log-date-format', '--import-mode',
]);
const PYTEST_NO_RUN = /^(?:-[lqsvx]*[hV]|--(?:help|version|co|collect-?only|setup-?(?:plan|only)|cache-show|fixtures(?:-per-test)?|funcargs|markers)(?:=|$))/;
const PYTEST_SELECTION = /^(?:--(?:ignore-glob|deselect|pyargs|lf|last-failed|ff|failed-first|nf|new-first|(?:stepwise|sw)(?:-skip|-reset)?)(?:=|$)|-[lqsvx]*[km])/;
const UNITTEST_RUN_OPTION = /^(?:-[vqfcb]+|--(?:verbose|quiet|failfast|catch|buffer|locals))$/;
const TEST_PATH = /^(?!-)((?:.*\/)?test_[^/]+\.py|.+?(?:\.(?:test|spec)\.[cm]?[jt]sx?|_test\.exs|_test\.py|_test\.go))(?:::.+|:\d+)?$/;

// A successful tail says nothing about the runner. Only unwrap a fixed sequence
// that saves the runner's status immediately and exits with that same value.
function loggedNodeTest(command, cwd) {
  if (!cwd || !command || command.length > 4096 || !command.includes('=$?') || /[^\x20-\x7e]/.test(command)) return null;
  const list = splitShellCommand(command);
  if (!list || list.nested) return null;
  const parts = list.commands;
  if (parts.length === 5 && parts[0].operator === '&&' && /^cd \/[\w./-]+$/.test(parts[0].text) &&
      parts[0].text === `cd ${cwd}`) parts.shift();
  if (parts.length !== 4 || parts.slice(0, 3).some(part => part.operator !== ';') || parts[3].operator) return null;

  const [run, save, display, finish] = parts.map(part => part.text);
  const status = /^(rc|code|exit_code|test_status)=\$\?$/.exec(save)?.[1];
  if (!status || (finish !== `exit $${status}` && finish !== `exit "$${status}"`)) return null;
  const match = /^((?:npm_config_offline=true )?node --test(?: [\w.][\w./-]*)*) > (\/[\w./-]+) 2>&1$/.exec(run);
  if (!match) return null;
  const [, runner, log] = match;
  if (log.split('/').includes('..') || /^tail -(?:n )?\d+ (.+)$/.exec(display)?.[1] !== log) return null;
  try {
    const file = lstatSync(log);
    if (!file.isFile() || file.nlink !== 1 || !isPathOutsideCheckout(log, checkoutRoot(cwd))) return null;
  } catch {
    return null;
  }
  return parseShellCommand(runner);
}

function pytestPath(arg, prefix) {
  const path = arg.replaceAll('\\', '/');
  if (!path || /^(?:\/|[A-Za-z]:|@)/.test(path)) return null;
  const rel = posix.join(prefix, path).replace(/\/+$/, '');
  return rel === '..' || rel.startsWith('../') ? null : rel;
}

function resolveUnittestModule(arg, prefix, cwd) {
  if (!/^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/.test(arg)) return null;
  const name = arg.replaceAll('.', '/');
  // unittest loads the named module or package's own tests. A class or
  // method suffix and a package's sibling modules do not count as coverage.
  for (const candidate of [`${name}/__init__.py`, `${name}.py`]) {
    const file = posix.join(prefix, candidate);
    const resolved = resolveInsideCheckout(cwd, file);
    if (resolved.ok && lstatSync(resolved.absPath, { throwIfNoEntry: false })?.isFile()) return file;
  }
  return null;
}

function packageMayOverrideDiscovery(cwd, initPath) {
  const src = readBounded(cwd, initPath);
  // An unreadable initializer, or one that mentions the hook, can select
  // a different suite. Leave its descendants unverified.
  return src === null || /\bload_tests\b/.test(src);
}

function unittestDiscoveredFiles(cwd, startDir, topDir, prefix) {
  const directory = pytestPath(startDir, prefix);
  const top = topDir === null ? directory : pytestPath(topDir, prefix);
  if (!directory || !top) return [];
  const fromTop = posix.relative(top, directory);
  if (fromTop === '..' || fromTop.startsWith('../')) return [];
  const root = resolveInsideCheckout(cwd, directory);
  if (!root.ok || !lstatSync(root.absPath, { throwIfNoEntry: false })?.isDirectory()) return [];

  // unittest imports the start directory as a package only below its top level.
  if (fromTop) {
    const startInit = posix.join(directory, '__init__.py');
    const init = resolveInsideCheckout(cwd, startInit);
    if (!init.ok || !lstatSync(init.absPath, { throwIfNoEntry: false })?.isFile()) return [];
    if (packageMayOverrideDiscovery(cwd, startInit)) return [startInit];
  }

  const packageRecurses = new Map();
  return listRepositoryPythonFiles(cwd).filter(file => {
    const rel = posix.relative(directory, file);
    if (rel.startsWith('../') || !/^test\w*\.py$/.test(posix.basename(rel))) return false;
    // Default discovery recurses into nested packages whose initializers
    // leave test selection to unittest.
    for (let parent = posix.dirname(file); parent !== directory && parent !== '.'; parent = posix.dirname(parent)) {
      if (!packageRecurses.has(parent)) {
        const initPath = posix.join(parent, '__init__.py');
        const init = resolveInsideCheckout(cwd, initPath);
        const exists = init.ok && lstatSync(init.absPath, { throwIfNoEntry: false })?.isFile();
        packageRecurses.set(parent, exists && !packageMayOverrideDiscovery(cwd, initPath));
      }
      if (!packageRecurses.get(parent)) return false;
    }
    return true;
  });
}

function unittestDiscoveryScope(args, project, testPaths, prefix, cwd) {
  if (!cwd) return Boolean(prefix) || project.length > 0 || args.some(arg => !UNITTEST_RUN_OPTION.test(arg));
  if (project.length > 0) return true;

  let startDir = null;
  let topDir = null;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (UNITTEST_RUN_OPTION.test(arg)) continue;
    if ((arg === '-s' || arg === '--start-directory') && args[i + 1]) {
      startDir = args[++i];
    } else if (arg.startsWith('--start-directory=')) {
      startDir = arg.slice('--start-directory='.length);
    } else if ((arg === '-t' || arg === '--top-level-directory') && args[i + 1]) {
      topDir = args[++i];
    } else if (arg.startsWith('--top-level-directory=')) {
      topDir = arg.slice('--top-level-directory='.length);
    } else if (!arg.startsWith('-') && startDir === null) {
      startDir = arg;
    } else {
      // A filter or custom discovery pattern can skip affected tests.
      return true;
    }
  }
  for (const file of unittestDiscoveredFiles(cwd, startDir ?? '.', topDir, prefix)) testPaths.add(file);
  return true;
}

// Keep each directory paired with its own exclusions. A later unfiltered
// invocation can cover a test that an earlier invocation skipped.
function pythonTestScope({ tool, args, project, launcher }, testPaths, prefix, cwd = null) {
  if (prefix === null) return true;
  const pytest = tool === 'pytest';
  if (!pytest && (args[0] === 'discover' || args.every(arg => UNITTEST_RUN_OPTION.test(arg)))) {
    return unittestDiscoveryScope(args[0] === 'discover' ? args.slice(1) : args, project, testPaths, prefix, cwd);
  }
  for (let i = 0; i < project.length; i += 2) {
    if (project[i] === '--project' && launcher === 'uv') continue;
    const dir = project[i + 1];
    if (project[i] !== '--directory' || !dir || posix.isAbsolute(dir) || dir.includes('..')) return true;
    prefix = posix.join(prefix, dir);
  }
  let scoped = Boolean(prefix);
  let filtered = false;
  const targets = [];
  const ignored = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (pytest) {
      if (arg === '--ignore' || arg.startsWith('--ignore=')) {
        scoped = true;
        const path = pytestPath(arg === '--ignore' ? args[++i] ?? '' : arg.slice(9), prefix);
        if (path) ignored.push(path);
        else filtered = true;
        continue;
      }
      if (PYTEST_SELECTION.test(arg) || arg.startsWith('@')) {
        filtered = true;
        scoped = true;
        if (/^(?:--ignore-glob|--deselect|-[lqsvx]*[km])$/.test(arg)) i++;
        continue;
      }
      if (PYTEST_VALUE_OPTIONS.has(arg)) {
        i++;
        continue;
      }
      if (arg.startsWith('-')) continue;
    } else {
      if (UNITTEST_RUN_OPTION.test(arg)) continue;
      if (arg === '-k' || arg.startsWith('-k')) {
        filtered = true;
        scoped = true;
        if (arg === '-k') i++;
        continue;
      }
    }
    scoped = true;
    const file = normalizeTestFileArg(arg, prefix);
    if (file?.endsWith('.py')) {
      targets.push(file);
    } else if (pytest) {
      const directory = pytestPath(arg, prefix);
      if (directory) targets.push({ directory, ignored });
    } else if (cwd) {
      const resolved = resolveUnittestModule(arg, prefix, cwd);
      if (resolved) targets.push(resolved);
    }
  }
  // A marker, keyword or other selection can skip every test in a target.
  if (!filtered) {
    for (const target of targets) testPaths.add(target);
  }
  return scoped;
}

// An empty prefix means the checkout root. A masked cd may have failed,
// so keep the directory unknown until the command returns to that root.
export function testDirectoryAfterChange(prefix, cwd, { tokens, masked, expands, dynamicPath, filters }, start) {
  if (tokens[start] !== 'cd' || masked || expands || dynamicPath || filters.length || tokens.length !== start + 2) {
    return null;
  }
  const dir = tokens[start + 1].replaceAll('\\', '/');
  if (posix.isAbsolute(dir) && dir === cwd) return '';
  if (prefix === null || !dir || /^(?:[-~/]|[A-Za-z]:)/.test(dir) || dir.split('/').includes('..')) return null;
  const next = posix.join(prefix, dir);
  return next === '.' || next === './' ? '' : next;
}

export function classifyVerifiedTestsFromCommand(command, cwd) {
  const testPaths = new Set();
  const fullSuites = new Set();
  let isTestRun = false;
  let pythonDir = '';
  const parsed = parseShellCommand(command) ?? loggedNodeTest(command, cwd);
  for (const segment of parsed?.segments ?? []) {
    const { tokens, masked, expands, dynamicPath } = segment;
    const start = tokens.findIndex(token => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(token));
    if (start < 0) continue;
    if (['cd', 'pushd', 'popd'].includes(tokens[start])) {
      pythonDir = testDirectoryAfterChange(pythonDir, cwd, segment, start);
      continue;
    }
    if (masked || expands || dynamicPath) continue;
    const run = testInvocation(tokens, start);
    if (!run) continue;
    isTestRun = true;
    const { args, tool } = run;
    const node = tool === 'node';
    const vitest = tool === 'vitest';
    if (tool === 'pytest' || tool === 'unittest') {
      if (!pythonTestScope(run, testPaths, pythonDir, cwd)) fullSuites.add(tool);
      continue;
    }
    let scoped = false;
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (TEST_FILTER.test(arg)) {
        scoped = true;
        if (!arg.includes('=') && arg !== '--test-only') i++;
        continue;
      }
      if ((node && NODE_VALUE_OPTIONS.has(arg)) || (vitest && VITEST_VALUE_OPTIONS.has(arg))) {
        i++;
        continue;
      }
      if (arg.startsWith('-') || (vitest && i === 0 && arg === 'run')) continue;
      // Node also accepts directories and Vitest accepts filename substrings.
      // Both narrow the run even when we can't identify individual files.
      const file = node ? normalizeTestFileArg(arg) : TEST_PATH.exec(arg)?.[1];
      if (file || node || vitest || tool === 'jest' || tool === 'mocha' || tool === 'cargo' || tool === 'go' || tool === 'mix') {
        scoped = true;
      }
      if (file) testPaths.add(posix.normalize(file));
    }
    if (!scoped) fullSuites.add(tool);
  }
  if (fullSuites.size) {
    return { isTestRun, isFullSuite: true, fullSuites: [...fullSuites], testPaths: [...testPaths] };
  }
  return { isTestRun, isFullSuite: false, testPaths: [...testPaths] };
}

const PY_SKIP_DIRS = new Set([...SKIP_DIRS, '.venv', 'venv', '__pycache__', 'site-packages', '.tox', '.mypy_cache', '.pytest_cache']);
const GENERIC_PY_STEMS = new Set([
  '__init__', '__main__', 'utils', 'util', 'common', 'base', 'types', 'typing',
  'constants', 'const', 'errors', 'error', 'exceptions', 'helpers', 'helper',
  'main', 'cli', 'config', 'models', 'model', 'api', 'core', 'compat', 'version',
]);
const GENERIC_PY_SEGMENTS = new Set([
  'src', 'lib', 'app', 'pkg', 'internal', 'core', 'common', 'shared', 'test', 'tests', 'unittest', 'unittests', 'unit',
]);
const RUNNABLE_PY_TEST_RE =
  /(?:^|\/)(?:test_[^/]+|[^/]+_tests?)\.py$|(?:^|\/)(?:tests?|unittests?)\/(?:.*\/)?(?:test[^/]*|[^/]+tests)\.py$/i;

function isRunnablePythonTestFile(rel) {
  if (!rel.endsWith('.py') || !isTestFilePath(rel)) return false;
  const base = posix.basename(rel).toLowerCase();
  if (base === '__init__.py' || base === 'conftest.py' || base === 'setup.py') return false;
  return RUNNABLE_PY_TEST_RE.test(rel);
}

function listRepositoryPythonFiles(cwd) {
  try {
    const out = execFileSync('git', ['-c', 'core.quotepath=false', 'ls-files', '-z', '--', '*.py'], {
      cwd,
      encoding: 'utf8',
      timeout: 1500,
      maxBuffer: 4 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const tracked = out
      .split('\0')
      .map((s) => s.trim().replace(/\\/g, '/'))
      .filter(Boolean);
    if (tracked.length > 0) return tracked;
  } catch {
    // Non-git directory fallback below.
  }

  const found = [];
  const stack = [''];
  while (stack.length > 0 && found.length < 2400) {
    const relDir = stack.pop();
    const absDir = relDir ? join(cwd, relDir) : cwd;
    let entries;
    try {
      entries = readdirSync(absDir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const ent of entries) {
      if (ent.isSymbolicLink()) continue;
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        if (!PY_SKIP_DIRS.has(ent.name) && !ent.name.startsWith('.')) stack.push(rel);
      } else if (ent.isFile() && ent.name.endsWith('.py')) {
        found.push(rel);
      }
    }
  }
  return found;
}

function pythonModuleKeysForFile(rel) {
  const noExt = rel.replace(/\.py$/i, '');
  const parts = noExt.split('/').filter(Boolean);
  if (parts.length === 0) return [];
  if (parts.at(-1) === '__init__') parts.pop();
  if (parts.length === 0) return [];
  const keys = [parts.join('.')];
  if (parts[0] === 'src' && parts.length > 1) keys.push(parts.slice(1).join('.'));
  return keys;
}

function extractPythonImports(source, importerRel, dottedToPath) {
  const targets = new Set();
  const lines = String(source ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/\\\n/g, ' ');
  const importerDirParts = posix.dirname(importerRel).split('/').filter((p) => p && p !== '.');
  const effectiveDirParts = importerDirParts[0] === 'src' ? importerDirParts.slice(1) : importerDirParts;

  const resolveDotted = (modName, importedNames = []) => {
    const cleanMod = modName.trim();
    if (cleanMod && dottedToPath.has(cleanMod)) targets.add(dottedToPath.get(cleanMod));
    for (const sym of importedNames) {
      const candidate = cleanMod ? `${cleanMod}.${sym}` : sym;
      if (dottedToPath.has(candidate)) targets.add(dottedToPath.get(candidate));
    }
  };

  for (const m of lines.matchAll(/^[ \t]*from[ \t]+(\.*[A-Za-z_][\w.]*|\.+)[ \t]+import[ \t]+(?:\(([^)]*)\)|([^\n#]+))/gm)) {
    const rawMod = m[1];
    const namesRaw = (m[2] ?? m[3] ?? '')
      .split(',')
      .map((part) => part.trim().split(/\s+as\s+/)[0].trim())
      .filter((n) => /^[A-Za-z_]\w*$/.test(n));
    const dotMatch = /^(\.+)(.*)$/.exec(rawMod);
    if (dotMatch) {
      const up = dotMatch[1].length - 1;
      const suffix = dotMatch[2];
      if (up <= effectiveDirParts.length) {
        const baseParts = effectiveDirParts.slice(0, effectiveDirParts.length - up);
        const fullDotted = [...baseParts, ...(suffix ? suffix.split('.') : [])].join('.');
        resolveDotted(fullDotted, namesRaw);
      }
    } else {
      resolveDotted(rawMod, namesRaw);
    }
  }

  for (const m of lines.matchAll(/^[ \t]*import[ \t]+([^\n#]+)/gm)) {
    for (const clause of m[1].split(',')) {
      const mod = clause.trim().split(/\s+as\s+/)[0].trim();
      if (/^[A-Za-z_][\w.]*$/.test(mod)) {
        resolveDotted(mod);
      }
    }
  }

  targets.delete(importerRel);
  return targets;
}

function isPyTestCoveredByVerified(testRel, verifiedTestFiles, hasUncheckedPy) {
  if (hasUncheckedPy) return false;
  if (verifiedTestFiles.has(testRel)) return true;
  const matches = path => path === '.' || testRel === path || testRel.startsWith(path + '/');
  for (const entry of verifiedTestFiles) {
    if (entry.directory && matches(entry.directory) && !entry.ignored.some(matches)) return true;
  }
  return false;
}

function isSlowPyIntegrationPath(rel) {
  return /(?:^|\/)(?:integration|functional|e2e|end_to_end|system|performance|benchmarks?)\//i.test(rel);
}

const GENERIC_PY_SYMBOL_NAMES = new Set([
  'main', 'init', 'setup', 'teardown', 'helper', 'helpers', 'parse', 'build', 'check',
  'apply', 'format', 'create', 'update', 'delete', 'remove', 'resolve', 'render',
  'values', 'items', 'keys', 'loads', 'dumps', 'write', 'read', 'close', 'validate',
]);

export function testSubsystemBucket(testRel) {
  const dir = posix.dirname(String(testRel ?? '').replace(/\\/g, '/'));
  if (!dir || dir === '.') return '.';
  const parts = dir.split('/').filter(Boolean);
  let start = 0;
  while (
    start < parts.length &&
    /^(?:test|tests|unittest|unittests|unit|__tests__|spec|specs|src|packages)$/i.test(parts[start])
  ) {
    start += 1;
  }
  const rem = parts.slice(start);
  if (rem.length === 0) return parts.join('/');
  return rem.slice(0, 2).join('/').toLowerCase();
}

function extractModifiedPythonSymbols(cwd, seeds) {
  const symbols = new Set();
  const classSymbols = new Set();
  if (!cwd || !seeds.length) return { symbols: [], classSymbols: [] };

  const addSym = (raw, isClass = false) => {
    const name = String(raw ?? '').trim();
    if (!name || name.startsWith('_')) return;
    if (name.length < (isClass ? 5 : 6)) return;
    if (GENERIC_PY_SYMBOL_NAMES.has(name.toLowerCase())) return;
    symbols.add(name);
    if (isClass) classSymbols.add(name);
  };

  try {
    const diffOut = execFileSync('git', ['diff', '-U1', 'HEAD', '--', ...seeds.slice(0, 40)], {
      cwd,
      encoding: 'utf8',
      timeout: 1200,
      maxBuffer: 2 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    for (const line of diffOut.split(/\r?\n/)) {
      if (line.startsWith('@@')) {
        const ctx = /^@@[^@]*@@\s*(?:class|def)\s+([A-Za-z_]\w*)/.exec(line);
        if (ctx) addSym(ctx[1], /\bclass\s+/.test(line));
        continue;
      }
      if ((!line.startsWith('+') && !line.startsWith('-')) || line.startsWith('+++') || line.startsWith('---')) {
        continue;
      }
      for (const m of line.matchAll(/\bclass\s+([A-Z][A-Za-z0-9_]{4,})\b/g)) addSym(m[1], true);
      for (const m of line.matchAll(/\bdef\s+([A-Za-z][A-Za-z0-9_]{5,})\s*\(/g)) addSym(m[1], false);
      for (const m of line.matchAll(/\bgetattr\s*\([^,]+,\s*['"]([a-z][a-z0-9_]{5,})['"]/g)) addSym(m[1], false);
    }
  } catch {
    // Non-git or initial unborn HEAD fallback below.
  }

  for (const seed of seeds.slice(0, 30)) {
    const src = readBounded(cwd, seed);
    if (!src) continue;
    const head = src.slice(0, MAX_PY_SCAN_SLICE_CHARS);
    for (const m of head.matchAll(/^[ \t]*class\s+([A-Z][A-Za-z0-9_]{4,})\b/gm)) {
      addSym(m[1], true);
      if (classSymbols.size >= 24) break;
    }
    if (symbols.size < 24) {
      for (const m of head.matchAll(/^def\s+([a-z][A-Za-z0-9_]{5,})\s*\(/gm)) {
        addSym(m[1], false);
        if (symbols.size >= 32) break;
      }
    }
  }

  return {
    symbols: [...symbols].slice(0, 32),
    classSymbols: [...classSymbols].slice(0, 20),
  };
}

function selectSubsystemDiverseCandidates(sortedEntries, { maxFast = 8, maxSlow = 5 } = {}) {
  if (sortedEntries.length === 0) return { selected: [], evicted: [] };
  const hasFast = sortedEntries.some((e) => !e.isSlow);
  const limit = hasFast ? maxFast : maxSlow;
  const maxSlowInMixedBatch = 2;

  const buckets = new Map();
  for (const entry of sortedEntries) {
    const b = entry.bucket || '.';
    if (!buckets.has(b)) buckets.set(b, []);
    buckets.get(b).push(entry);
  }

  const bucketKeys = [...buckets.keys()];
  const selected = [];
  const selectedSet = new Set();
  let slowChosen = 0;
  let round = 0;
  let progressed = true;

  while (selected.length < limit && progressed) {
    progressed = false;
    for (const bk of bucketKeys) {
      if (selected.length >= limit) break;
      const list = buckets.get(bk);
      if (round >= list.length) continue;
      progressed = true;
      const cand = list[round];
      if (cand.isSlow && hasFast && slowChosen >= maxSlowInMixedBatch) continue;
      if (cand.isSlow) slowChosen += 1;
      selected.push(cand);
      selectedSet.add(cand.testFile);
    }
    round += 1;
  }

  // If slow-in-mixed cap skipped slots while fast candidates remain in deeper rounds, top up cleanly.
  if (selected.length < limit) {
    for (const cand of sortedEntries) {
      if (selected.length >= limit) break;
      if (selectedSet.has(cand.testFile)) continue;
      if (cand.isSlow && hasFast && slowChosen >= maxSlowInMixedBatch) continue;
      if (cand.isSlow) slowChosen += 1;
      selected.push(cand);
      selectedSet.add(cand.testFile);
    }
  }

  const evicted = sortedEntries.filter((e) => !selectedSet.has(e.testFile));
  return { selected, evicted };
}

export function explainAffectedPythonTestSelection({
  cwd,
  uncheckedPy = [],
  allModifiedPy = [],
  verifiedTestFiles = new Set(),
  maxFastResults = 8,
  maxSlowResults = 5,
} = {}) {
  const seeds = uncheckedPy.length > 0 ? uncheckedPy : allModifiedPy;
  const empty = {
    seeds,
    totalPySources: 0,
    totalPyTests: 0,
    scannedFilesCount: 0,
    truncatedFromScanCount: 0,
    modifiedSymbols: [],
    candidates: [],
    selected: [],
    evictedByCap: [],
  };
  if (!cwd || seeds.length === 0) return empty;
  const hasUncheckedPy = uncheckedPy.length > 0;
  if (!hasUncheckedPy && verifiedTestFiles.has('__PYTHON_FULL__')) return empty;

  const allPy = listRepositoryPythonFiles(cwd);
  if (allPy.length === 0) return empty;

  const pyTests = [];
  const pySources = [];
  for (const rel of allPy) {
    if (isRunnablePythonTestFile(rel)) pyTests.push(rel);
    else if (!isTestFilePath(rel)) pySources.push(rel);
  }
  if (pyTests.length === 0) {
    return { ...empty, totalPySources: pySources.length };
  }

  const candidateMap = new Map();
  const recordHit = (testRel, { score, depth = score, reason, rootSeed, hopPath }) => {
    const prev = candidateMap.get(testRel);
    if (!prev || score < prev.score) {
      candidateMap.set(testRel, {
        testFile: testRel,
        score,
        depth,
        reason,
        rootSeed,
        hopPath,
        bucket: testSubsystemBucket(testRel),
        symbolCallerHits: prev?.symbolCallerHits ?? 0,
        isSlow: isSlowPyIntegrationPath(testRel),
      });
    }
  };

  for (const seed of seeds) {
    const stem = posix.basename(seed, '.py').toLowerCase();
    const dirSegments = posix.dirname(seed).split('/').filter((s) => s && s !== '.');
    const domainSegments = dirSegments.slice(1).filter((s) => !GENERIC_PY_SEGMENTS.has(s.toLowerCase()));
    const parentSeg = dirSegments.at(-1)?.toLowerCase() ?? '';
    const specificStem = !GENERIC_PY_STEMS.has(stem) && stem.length >= 4;

    for (const testRel of pyTests) {
      const testBase = posix.basename(testRel).toLowerCase();
      const testDirLower = posix.dirname(testRel).toLowerCase();
      const matchesStemName =
        testBase === `test_${stem}.py` ||
        testBase === `${stem}_test.py` ||
        testBase === `${stem}_tests.py` ||
        testBase === `${stem}tests.py` ||
        testBase === `test${stem}.py`;

      if (matchesStemName) {
        if (specificStem) {
          recordHit(testRel, { score: 0, depth: 0, reason: 'stem_match', rootSeed: seed, hopPath: [seed, testRel] });
          continue;
        }
        if (parentSeg && !GENERIC_PY_SEGMENTS.has(parentSeg) && testDirLower.split('/').includes(parentSeg)) {
          recordHit(testRel, { score: 0, depth: 0, reason: 'scoped_stem_match', rootSeed: seed, hopPath: [seed, testRel] });
          continue;
        }
      }

      if (domainSegments.length >= 2) {
        const subSuffix = domainSegments.slice(0, 2).join('/').toLowerCase();
        if (testDirLower.endsWith(`/${subSuffix}`) || testDirLower.includes(`/${subSuffix}/`)) {
          recordHit(testRel, { score: 1, depth: 1, reason: 'domain_dir_match', rootSeed: seed, hopPath: [seed, testRel] });
        }
      }
    }
  }

  const dottedToPath = new Map();
  for (const srcRel of [...pySources, ...seeds]) {
    for (const key of pythonModuleKeysForFile(srcRel)) {
      if (!dottedToPath.has(key)) dottedToPath.set(key, srcRel);
    }
  }

  // CRITICAL FIX (Conan T96 starvation fix): scan `prioritizedSources` and `fastUnitTests` BEFORE
  // `slowIntegrationTests` across up to 2,200 files so intermediate consumer modules (`conan/tools/cmake/*`)
  // and alphabetically late unit tests (`test/unittests/tools/cmake/test_cmaketoolchain.py`) are NEVER starved out!
  const seedTopPkgs = new Set(seeds.map((s) => s.split('/')[0]).filter(Boolean));
  const prioritizedSources = pySources.filter((s) => seedTopPkgs.has(s.split('/')[0]));
  const otherSources = pySources.filter((s) => !seedTopPkgs.has(s.split('/')[0]));
  const fastUnitTests = pyTests.filter((t) => !isSlowPyIntegrationPath(t));
  const slowTests = pyTests.filter((t) => isSlowPyIntegrationPath(t));
  const fullOrderedScan = [
    ...new Set([...seeds, ...prioritizedSources, ...fastUnitTests, ...otherSources, ...slowTests]),
  ];
  const scanList = fullOrderedScan.slice(0, MAX_PY_SCAN_FILES);

  const { symbols: modifiedSymbols, classSymbols } = extractModifiedPythonSymbols(cwd, seeds);
  const fastUnitTestSet = new Set(fastUnitTests);

  const reverseImporters = new Map();
  const symbolHitsByTest = new Map();
  const mockCallerTests = new Set();

  for (const rel of scanList) {
    const raw = readBounded(cwd, rel);
    if (!raw) continue;
    const slice = raw.length > MAX_PY_SCAN_SLICE_CHARS ? raw.slice(0, MAX_PY_SCAN_SLICE_CHARS) : raw;
    for (const target of extractPythonImports(slice, rel, dottedToPath)) {
      if (!reverseImporters.has(target)) reverseImporters.set(target, new Set());
      reverseImporters.get(target).add(rel);
    }
    if (fastUnitTestSet.has(rel)) {
      if (/\b(?:Mock|MagicMock|SimpleNamespace)\b/.test(slice)) {
        mockCallerTests.add(rel);
      }
      if (modifiedSymbols.length > 0) {
        let symHits = 0;
        let classHit = null;
        for (const sym of modifiedSymbols) {
          if (slice.includes(sym)) {
            symHits += 1;
            if (!classHit && classSymbols.includes(sym)) classHit = sym;
          }
        }
        if (symHits > 0) {
          symbolHitsByTest.set(rel, { symHits, classHit });
        }
      }
    }
  }

  const pyTestSet = new Set(pyTests);
  const visited = new Map(seeds.map((s) => [s, { depth: 0, rootSeed: s, path: [s] }]));
  const queue = [...seeds];
  while (queue.length > 0) {
    const cur = queue.shift();
    const meta = visited.get(cur);
    if (!meta || meta.depth >= 3) continue;
    const importers = reverseImporters.get(cur);
    if (!importers) continue;
    for (const imp of importers) {
      const nextDepth = meta.depth + 1;
      const nextPath = [...meta.path, imp];
      if (pyTestSet.has(imp)) {
        // Allow up to 3-hop discovery for fast unit tests and 2-hop for slow integration suites.
        if (nextDepth <= 2 || !isSlowPyIntegrationPath(imp)) {
          recordHit(imp, {
            score: nextDepth,
            depth: nextDepth,
            reason: `reverse_import_hop_${nextDepth}`,
            rootSeed: meta.rootSeed,
            hopPath: nextPath,
          });
        }
      } else if (!visited.has(imp) && nextDepth < 3) {
        visited.set(imp, { depth: nextDepth, rootSeed: meta.rootSeed, path: nextPath });
        queue.push(imp);
      }
    }
  }

  // Apply direct edited-symbol caller boost on fast unit tests (catches Mock/fixture callers of edited classes).
  for (const [testRel, { symHits, classHit }] of symbolHitsByTest.entries()) {
    const existing = candidateMap.get(testRel);
    if (existing) {
      existing.symbolCallerHits = symHits;
    } else if (classHit || symHits >= 2) {
      candidateMap.set(testRel, {
        testFile: testRel,
        score: 2.5,
        depth: 3,
        reason: 'edited_symbol_caller',
        rootSeed: seeds[0],
        hopPath: [seeds[0], `symbol:${classHit ?? modifiedSymbols[0]}`, testRel],
        bucket: testSubsystemBucket(testRel),
        symbolCallerHits: symHits,
        isSlow: false,
      });
    }
  }

  const compareCandidates = (a, b) => {
    const slowDiff = Number(a.isSlow) - Number(b.isSlow);
    if (slowDiff !== 0) return slowDiff;
    if (a.score !== b.score) return a.score - b.score;
    if (a.symbolCallerHits !== b.symbolCallerHits) return b.symbolCallerHits - a.symbolCallerHits;
    const aMock = Number(a.depth >= 2 && mockCallerTests.has(a.testFile));
    const bMock = Number(b.depth >= 2 && mockCallerTests.has(b.testFile));
    if (aMock !== bMock) return bMock - aMock;
    return a.testFile.localeCompare(b.testFile);
  };

  const uncoveredCandidates = [...candidateMap.values()]
    .filter((c) => !isPyTestCoveredByVerified(c.testFile, verifiedTestFiles, hasUncheckedPy))
    .sort(compareCandidates);

  const { selected, evicted } = selectSubsystemDiverseCandidates(uncoveredCandidates, {
    maxFast: maxFastResults,
    maxSlow: maxSlowResults,
  });

  return {
    seeds,
    totalPySources: pySources.length,
    totalPyTests: pyTests.length,
    scannedFilesCount: scanList.length,
    truncatedFromScanCount: Math.max(0, fullOrderedScan.length - scanList.length),
    modifiedSymbols,
    candidates: uncoveredCandidates,
    selected: selected.map((c) => c.testFile),
    evictedByCap: evicted.map((c) => c.testFile),
  };
}

function collectPythonAffectedTests({ cwd, uncheckedPy, allModifiedPy, verifiedTestFiles }) {
  return explainAffectedPythonTestSelection({
    cwd,
    uncheckedPy,
    allModifiedPy,
    verifiedTestFiles,
  }).selected;
}

export function sourceChangedSinceCheck(cwd, rel, previous) {
  if (!SOURCE_EXTS.has(extname(rel).toLowerCase()) || isTestFilePath(rel)) return false;
  const current = readBounded(cwd, rel);
  if (current == null || current === previous) return false;
  return previous === undefined || !/\.[cm]?[jt]sx?$/i.test(rel) ||
    normalizeExecutableJs(current) !== normalizeExecutableJs(previous);
}

export function evaluateRothermelVerifyGate({
  cwd,
  editedSinceCheck,
  lastCheckedContent,
  allEditedSources,
  verifiedTestFiles,
}) {
  if (!cwd) return null;

  const uncheckedSemantic = [...editedSinceCheck]
    .filter(rel => sourceChangedSinceCheck(cwd, rel, lastCheckedContent.get(rel)))
    .sort();

  const allModifiedNonTest = [...allEditedSources].filter(
    (rel) => SOURCE_EXTS.has(extname(rel).toLowerCase()) && !isTestFilePath(rel),
  );
  if (uncheckedSemantic.length === 0 && allModifiedNonTest.every(rel =>
    verifiedTestFiles.has(rel.endsWith('.py') ? '__PYTHON_FULL__' : '__FULL__'))) {
    return null;
  }

  const jsFiles = collectJsFiles(cwd);
  const fileSet = new Set(jsFiles.keys());
  const staticIssues = [];

  for (const rel of uncheckedSemantic) {
    if (/\.[cm]?js$/i.test(rel) && jsFiles.has(rel)) {
      const syn = checkInProcessEsmSyntax(rel, jsFiles.get(rel), join(cwd, rel));
      if (syn) staticIssues.push(syn);
    }
  }

  // Build reverse-import graph across JS/TS files
  const reverseImporters = new Map();
  const edges = [];
  for (const [p, src] of jsFiles.entries()) {
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of code.matchAll(LOCAL_FROM)) {
      const target = resolveRelJs(p, m[2].trim(), fileSet);
      if (!target) continue;
      if (!reverseImporters.has(target)) reverseImporters.set(target, new Set());
      reverseImporters.get(target).add(p);
      // A declaration file can supply types absent from the JS runtime.
      // Keep the dependency edge, but check only value bindings.
      const clause = m[1].trim();
      if (/^type\s+\{/.test(clause)) continue;
      const named = [];
      const bIdx = clause.indexOf('{');
      if (!clause.startsWith('*') && bIdx >= 0) {
        const cIdx = clause.indexOf('}', bIdx);
        const inside = cIdx >= 0 ? clause.slice(bIdx + 1, cIdx) : '';
        for (const part of inside.split(',').map((x) => x.trim()).filter(Boolean)) {
          const [orig] = part.split(/\s+as\s+/).map((x) => x.trim());
          if (orig && orig !== 'default' && !/^type\s/.test(orig)) named.push(orig);
        }
      }
      edges.push({ fromFile: p, target, named });
    }
  }

  const semanticSet = new Set(uncheckedSemantic);
  for (const e of edges) {
    if (!semanticSet.has(e.fromFile) && !semanticSet.has(e.target)) continue;
    if (!/\.[cm]?js$/i.test(e.target) || !jsFiles.has(e.target)) continue;
    const targetSrc = jsFiles.get(e.target);
    // Skip files with wildcard re-exports (`export * from`) to avoid false ImportError
    if (/^\s*export\s+\*\s+from\b/m.test(targetSrc)) continue;
    const exports = extractEsmExports(targetSrc);
    if (exports.size === 0) continue; // skip CJS files
    for (const sym of e.named) {
      if (!exports.has(sym)) {
        staticIssues.push(
          `ImportError: ${e.fromFile} imports '${sym}' from '${e.target}', which exports [${[...exports].slice(0, 6).join(', ')}]`,
        );
      }
    }
  }

  // BFS reverse-import cone from modified JS/TS files
  const seeds = uncheckedSemantic.length > 0 ? uncheckedSemantic : allModifiedNonTest;
  const visited = new Set(seeds);
  const queue = [...seeds];
  const affectedTests = new Set();
  while (queue.length > 0) {
    const cur = queue.shift();
    if (isRunnableJsTestFile(cur)) affectedTests.add(cur);
    const parents = reverseImporters.get(cur);
    if (!parents) continue;
    for (const p of parents) {
      if (!visited.has(p)) {
        visited.add(p);
        queue.push(p);
      }
    }
  }

  const jsCandidates =
    verifiedTestFiles.has('__FULL__') && uncheckedSemantic.length === 0
      ? []
      : [...affectedTests]
          .filter((t) => uncheckedSemantic.length > 0 || !verifiedTestFiles.has(t))
          .sort()
          .map((t) => ({
            testFile: t,
            score: 1,
            symbolCallerHits: 0,
            isSlow: false,
            bucket: testSubsystemBucket(t),
          }));
  const unrunJsAffected = selectSubsystemDiverseCandidates(jsCandidates, { maxFast: 8, maxSlow: 5 })
    .selected.map((c) => c.testFile);

  const unrunPyAffected = collectPythonAffectedTests({
    cwd,
    uncheckedPy: uncheckedSemantic.filter((rel) => rel.endsWith('.py')),
    allModifiedPy: allModifiedNonTest.filter((rel) => rel.endsWith('.py')),
    verifiedTestFiles,
  });

  // Stay silent unless static pre-screen caught a real syntax/import error OR a concrete
  // reverse-imported downstream test file remains unrun after semantic edits.
  if (staticIssues.length === 0 && unrunJsAffected.length === 0 && unrunPyAffected.length === 0) {
    return null;
  }

  const lines = ['[Rothermel post-edit verification]'];
  if (staticIssues.length > 0) {
    lines.push('Static pre-screen caught error(s) in your unchecked edits:');
    for (const issue of staticIssues.slice(0, 4)) lines.push(`  - ${issue}`);
  }
  if (uncheckedSemantic.length > 0) {
    lines.push(`Semantically modified source file(s) not checked since last edit: ${uncheckedSemantic.slice(0, 5).join(', ')}`);
  }
  if (unrunJsAffected.length > 0) {
    const hasTs = unrunJsAffected.some((t) => /\.[cm]?tsx?$/i.test(t) || /\.jsx$/i.test(t));
    if (hasTs) {
      lines.push(`Run affected downstream regression test(s) (using the repository test runner) before finishing: ${unrunJsAffected.join(' ')}`);
    } else {
      lines.push(`Run affected downstream regression test(s) before finishing: node --test ${unrunJsAffected.join(' ')}`);
    }
  }
  if (unrunPyAffected.length > 0) {
    lines.push(`Run affected downstream regression test(s) (using pytest) before finishing: ${unrunPyAffected.join(' ')}`);
  }
  return lines.join('\n');
}
