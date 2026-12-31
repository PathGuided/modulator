// $0-LLM (<3ms) Rothermel Scoped Post-Edit Verification & RDEPS Affected Test Cone Gate.
// Combines comment/whitespace-normalized executable JS diffing, in-process ESM syntax
// and named-import pre-screening, and reverse-import affected test-cone detection to catch
// real syntax/import breaks and unrun downstream regression tests before build completion.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, posix } from 'node:path';
import vm from 'node:vm';
import { checkoutRoot, isPathOutsideCheckout, resolveInsideCheckout } from './observations.mjs';
import { normalizeTestFileArg, npxCommandIndex, parseShellCommand, pytestInvocation, pythonToolInvocation, readTestSummary, splitShellCommand } from '../../shell-command.mjs';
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
const ANY_IMPORT_FROM =
  /(?:^[ \t]*(?:import|export)\s+(?:[\s\S]{0,240}?)\s+from\s+['"]([^'"]+)['"]|\brequire\s*\(\s*['"]([^'"]+)['"]\s*\))/gmu;
const MAX_SCAN_FILES = 900;
const MAX_JS_SCAN_FILES = 2400;
const MAX_PY_SCAN_FILES = 2200;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_PY_SCAN_SLICE_CHARS = 48 * 1024;
const MAX_JS_SCAN_SLICE_CHARS = 48 * 1024;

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
    .split(/(?:^|\/)(?:__(?:fixtures?|helpers?|mocks?|stubs?)__|(?:fixtures?|helpers?|mocks?|stubs?|testdata)(?:[-_][^/]*)?)\//i)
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
function pythonTestScope({ tool, args, project, launcher }, testPaths, prefix, cwd = null, filteredTargets = null) {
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
  let hasPositionalTarget = false;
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
    hasPositionalTarget = true;
    const file = normalizeTestFileArg(arg, prefix);
    if (file?.endsWith('.py')) {
      if (filteredTargets && pytest && arg.includes('::')) filteredTargets.add(file);
      else targets.push(file);
    } else if (pytest) {
      const directory = pytestPath(arg, prefix);
      if (directory) targets.push({ directory, ignored });
    } else if (cwd) {
      const resolved = resolveUnittestModule(arg, prefix, cwd);
      if (resolved) targets.push(resolved);
    }
  }
  // A node ID selects a case even though it adds no whole-file target.
  if (filteredTargets && pytest && !filtered && !hasPositionalTarget && (prefix || ignored.length > 0)) {
    const directory = pytestPath('.', prefix);
    if (directory) targets.push({ directory, ignored });
  }
  // A marker, keyword or other selection can skip every test in a target.
  for (const target of targets) {
    if (!filtered) testPaths.add(target);
    else if (typeof target === 'string') filteredTargets?.add(target);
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

function classifyTestCommand(command, cwd, filteredTargets = null) {
  const testPaths = new Set();
  const fullSuites = new Set();
  let isTestRun = false;
  let directory = '';
  const parsed = parseShellCommand(command) ?? loggedNodeTest(command, cwd);
  for (const segment of parsed?.segments ?? []) {
    const { tokens, masked, expands, dynamicPath } = segment;
    const start = tokens.findIndex(token => !/^[A-Za-z_][A-Za-z0-9_]*=/.test(token));
    if (start < 0) continue;
    if (['cd', 'pushd', 'popd'].includes(tokens[start])) {
      directory = testDirectoryAfterChange(directory, cwd, segment, start);
      continue;
    }
    if (masked || expands || dynamicPath) continue;
    const run = testInvocation(tokens, start);
    if (!run) continue;
    if (directory && cwd && !resolveInsideCheckout(cwd, directory).ok) directory = null;
    if (directory === null && run.tool !== 'pytest' && run.tool !== 'unittest') continue;
    isTestRun = true;
    const { args, tool } = run;
    const node = tool === 'node';
    const vitest = tool === 'vitest';
    if (tool === 'pytest' || tool === 'unittest') {
      if (!pythonTestScope(run, testPaths, directory, cwd, filteredTargets)) fullSuites.add(tool);
      continue;
    }
    let scoped = Boolean(directory);
    let filtered = false;
    const files = [];
    for (let i = 0; i < args.length; i++) {
      const arg = args[i];
      if (TEST_FILTER.test(arg)) {
        filtered = true;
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
      const file = node ? normalizeTestFileArg(arg, directory) : TEST_PATH.exec(arg)?.[1];
      if (file || node || vitest || tool === 'jest' || tool === 'mocha' || tool === 'cargo' || tool === 'go' || tool === 'mix') {
        scoped = true;
      }
      if (file) files.push(node ? file : posix.join(directory, file));
    }
    for (const file of files) {
      if (filtered && filteredTargets) filteredTargets.add(file);
      else testPaths.add(file);
    }
    if (!scoped) fullSuites.add(tool);
  }
  if (fullSuites.size) {
    return { isTestRun, isFullSuite: true, fullSuites: [...fullSuites], testPaths: [...testPaths] };
  }
  return { isTestRun, isFullSuite: false, testPaths: [...testPaths] };
}

export function classifyVerifiedTestsFromCommand(command, cwd) {
  return classifyTestCommand(command, cwd);
}

// Keep the existing target classifier's public shape. Module credit additionally
// distinguishes node IDs and name filters from whole files and directory runs.
export function classifyModuleVerificationScope(command, cwd) {
  const filtered = new Set();
  const { isTestRun, isFullSuite, fullSuites = [], testPaths } = classifyTestCommand(command, cwd, filtered);
  const unfilteredTestPaths = testPaths.filter(path => typeof path === 'string');
  for (const path of unfilteredTestPaths) filtered.delete(path);
  return {
    isTestRun,
    isFullSuite,
    fullSuites,
    unfilteredTestPaths,
    directories: testPaths.filter(path => typeof path !== 'string'),
    filteredTargetPaths: [...filtered],
  };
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

export function moduleCoveredByVerification(testRel, verifiedTestFiles) {
  if (!testRel.endsWith('.py')) return verifiedTestFiles.has('__FULL__') || verifiedTestFiles.has(testRel);
  if (verifiedTestFiles.has('__PYTHON_FULL__')) return true;
  if (verifiedTestFiles.has(testRel)) return true;
  const matches = path => path === '.' || testRel === path || testRel.startsWith(path + '/');
  for (const entry of verifiedTestFiles) {
    if (entry.directory && matches(entry.directory) && !entry.ignored.some(matches)) return true;
  }
  return false;
}

function isSlowIntegrationPath(rel) {
  return /(?:^|\/)(?:integration|functional|e2e|end_to_end|system|performance|benchmarks?)\//i.test(rel);
}

const isSlowPyIntegrationPath = isSlowIntegrationPath;
const OPAQUE_ISSUE_BASENAME_RE = /^(?:test[_-]?)?(?:gh|issue|bug|pr|ticket)[-_]?\d+(?:[._-]|$)/i;

function isOpaqueIssueTestPath(rel) {
  return OPAQUE_ISSUE_BASENAME_RE.test(posix.basename(String(rel ?? '')));
}

function stemTokensForPath(filePath) {
  const rawStem = posix.basename(String(filePath ?? ''))
    .replace(/\.(?:test|spec|py|[cm]?[jt]sx?|go)$/gi, '')
    .toLowerCase();
  const parts = rawStem
    .replace(/^test[_-]?/i, '')
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !['test', 'tests', 'spec', 'unit', 'index', 'main', 'mod', 'core', 'src', 'pkg', 'lib'].includes(w));
  if (rawStem.length >= 3 && !['index', 'main', '__init__', 'mod'].includes(rawStem)) parts.push(rawStem);
  return [...new Set(parts)];
}

export function extractDiffBodySignaturesFromSource(addedText = '', modifiedSources = []) {
  const added = String(addedText ?? '');
  const symbols = new Set();
  for (const m of added.matchAll(/\b(?:function|def|class|export\s+(?:async\s+)?function|export\s+(?:abstract\s+)?class)\s+([A-Za-z_][A-Za-z0-9_]{3,})/g)) {
    symbols.add(m[1]);
  }
  for (const m of added.matchAll(/^[ \t]+(?:(?:public|protected|private|async|static)\s+)*([a-zA-Z_][A-Za-z0-9_]{3,})\s*(?:<[^>{]*>)?\s*\([^)]*\)\s*(?::[^{;\n]+)?(?:\{|:)/gm)) {
    if (!['if', 'for', 'while', 'switch', 'catch', 'return', 'super', 'constructor'].includes(m[1])) {
      symbols.add(m[1]);
    }
  }
  for (const src of modifiedSources) {
    for (const tok of stemTokensForPath(src)) symbols.add(tok);
  }

  const shapes = [];
  if (/(?:\.map\s*\([^)]*=>|Array\.isArray\s*\(|isinstance\s*\([^,]+,\s*(?:tuple|list)\)|composite|primaryKeys|pk\s*\[|__primaryKeys)/i.test(added)) {
    shapes.push({
      id: 'composite_key_array',
      testRe: /\b(?:composite|primaryKey|PrimaryKey|tuple_key|compound_key|\[[^\]]*,\s*(?:undefined|None|null)\]|\[[^\]]+,\s*[^\]]+\]\s*as|two_part_id|multi_key)\b/i,
    });
  }
  if (/\b(?:undefined|None|null)\b/.test(added) && /\b(?:id|key|pk|identifier|snapshot|restore|rollback|journal)\b/i.test(added)) {
    shapes.push({
      id: 'nullable_snapshot_key',
      testRe: /\b(?:undefined|None|null)\b[\s\S]{0,160}\b(?:rollback|restore|flush|snapshot|pk|id|key)\b|\b(?:rollback|restore|flush|snapshot)\b[\s\S]{0,160}\b(?:undefined|None|null)\b/i,
    });
  }
  if (/\b(?:graph|edge|node|requires|dependency|deps|alias|override|resolve)\b/i.test(added)) {
    shapes.push({
      id: 'shared_graph_resolution',
      testRe: /\b(?:graph|dependency|requires|resolve|override|alias|tool_requires|platform|preset)\b/i,
    });
  }

  return {
    symbols: [...symbols].slice(0, 36),
    shapes,
  };
}

function extractDiffBodySignaturesForSeeds(cwd, seeds, readFileText) {
  if (!cwd || !seeds.length) return { symbols: [], shapes: [] };
  const addedChunks = [];
  try {
    const diffOut = execFileSync('git', ['diff', '-U0', 'HEAD', '--', ...seeds.slice(0, 40)], {
      cwd,
      encoding: 'utf8',
      timeout: 1200,
      maxBuffer: 2 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    for (const line of diffOut.split(/\r?\n/)) {
      if (line.startsWith('+') && !line.startsWith('+++')) addedChunks.push(line.slice(1));
    }
  } catch {
    // non-git fallback below
  }
  if (addedChunks.length === 0) {
    for (const seed of seeds.slice(0, 20)) {
      const txt = readFileText(seed);
      if (txt) addedChunks.push(txt.slice(0, MAX_JS_SCAN_SLICE_CHARS));
    }
  }
  return extractDiffBodySignaturesFromSource(addedChunks.join('\n'), seeds);
}

function scoreOpaqueIssueBody(bodySlice, signatures) {
  if (!bodySlice || !signatures) return 0;
  let score = 0;
  for (const sym of signatures.symbols ?? []) {
    if (sym.length >= 4 && new RegExp(`\\b${sym.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(bodySlice)) {
      score += 6;
    }
  }
  for (const sh of signatures.shapes ?? []) {
    if (sh.testRe.test(bodySlice)) score += 12;
  }
  return score;
}

export function extractSearchTestHitPaths(cwd, outputText) {
  const hits = new Set();
  if (!cwd || typeof outputText !== 'string' || !outputText.trim()) return hits;
  const grepLineRe = /^(?:\.\/)?([^\s:\0][^:\0]{1,220}?)(?::\d{1,7}(?::|$)|$)/;
  for (const rawLine of outputText.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.length > 1000) continue;
    const m = grepLineRe.exec(trimmed);
    if (!m) continue;
    const cand = m[1].trim().replace(/^['"`]|['"`,;]+$/g, '');
    if (!cand || cand.startsWith('-')) continue;
    const resolved = resolveInsideCheckout(cwd, cand);
    if (!resolved.ok || !resolved.relPath) continue;
    const rel = resolved.relPath.replaceAll('\\', '/');
    if (isRunnablePythonTestFile(rel) || isRunnableJsTestFile(rel)) {
      hits.add(rel);
      if (hits.size >= 200) break;
    }
  }
  return hits;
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

function selectSubsystemDiverseCandidates(
  sortedEntries,
  {
    maxFast = 8,
    maxSlow = 5,
    isSharedCore = false,
    seeds = [],
    searchHitPaths = null,
    previouslyPassedTestFiles,
  } = {},
) {
  if (sortedEntries.length === 0) return { selected: [], evicted: [] };
  const hasFast = sortedEntries.some((e) => !e.isSlow);
  const limit = hasFast ? maxFast : maxSlow;
  // Fast single-module edits (`!isSharedCore`) never pull slow integration suites when fast unit tests exist.
  const maxSlowInMixedBatch = isSharedCore ? 2 : 0;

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

  let evicted = sortedEntries.filter((e) => !selectedSet.has(e.testFile));
  const protectedIndices = new Set([0, 1]);

  // Shared-core high-fan-in reservation (`>= 12` affected candidates across `>= 3` buckets):
  //   1. Ensure 1 integration slot (prioritizing session search hits) when >= 8 unit buckets would starve it.
  //   2. Ensure 1 alternate-feature / search-surfaced subsystem slot without displacing top-2 primary suites.
  if (isSharedCore && selected.length >= 3 && evicted.length > 0) {
    const searchSet = searchHitPaths instanceof Set ? searchHitPaths : new Set(searchHitPaths ?? []);
    const swapIntoTailSlot = (incoming, preferReplacingSlow = false) => {
      if (!incoming || selectedSet.has(incoming.testFile)) return false;
      let targetIdx = -1;
      if (preferReplacingSlow) {
        for (let i = selected.length - 1; i >= 2; i -= 1) {
          if (!protectedIndices.has(i) && selected[i].isSlow) {
            targetIdx = i;
            break;
          }
        }
      }
      if (targetIdx === -1) {
        for (let i = selected.length - 1; i >= 2; i -= 1) {
          if (protectedIndices.has(i)) continue;
          if (incoming.isSlow && !selected[i].isSlow && slowChosen >= maxSlowInMixedBatch) continue;
          targetIdx = i;
          break;
        }
      }
      if (targetIdx === -1) return false;
      const outgoing = selected[targetIdx];
      if (outgoing.isSlow) slowChosen -= 1;
      if (incoming.isSlow) slowChosen += 1;
      selectedSet.delete(outgoing.testFile);
      selected[targetIdx] = incoming;
      selectedSet.add(incoming.testFile);
      protectedIndices.add(targetIdx);
      evicted = sortedEntries.filter((e) => !selectedSet.has(e.testFile));
      return true;
    };

    const isHealthyIntegration = (c) =>
      !c.isUnavailableDriver && Boolean(c.isIntegrationPath ?? isSlowIntegrationPath(c.testFile));
    // Reserve one integration and one alternate, including suites already
    // chosen by the bucket pass. A listing must not lock every search hit.
    const isSearchHit = (c) => searchSet.has(c.testFile);
    const searchedIntegration = selected.findIndex((c) => isHealthyIntegration(c) && isSearchHit(c));
    const integration = searchedIntegration >= 0 ? searchedIntegration : selected.findIndex(isHealthyIntegration);
    const searchedAlternate = selected.findIndex((c, i) => i !== integration && isSearchHit(c));
    if (searchedAlternate >= 0) protectedIndices.add(searchedAlternate);

    const preferred = searchedIntegration < 0 && evicted.find((c) => isHealthyIntegration(c) && isSearchHit(c));
    if (preferred) {
      swapIntoTailSlot(preferred, slowChosen >= maxSlowInMixedBatch);
    } else if (integration < 0) {
      swapIntoTailSlot(evicted.find(isHealthyIntegration));
    }
    const reservedIntegration = selected.findIndex((c) => isHealthyIntegration(c) && isSearchHit(c));
    if (reservedIntegration >= 0) protectedIndices.add(reservedIntegration);
    else if (integration >= 0) protectedIndices.add(integration);

    const seedStems = new Set(seeds.flatMap((s) => stemTokensForPath(s)));
    const isAltBucket = (bucket) => {
      const parts = String(bucket || '').split(/[^a-z0-9]+/).filter(Boolean);
      return parts.length > 0 && !parts.some((p) => seedStems.has(p));
    };
    const selectedBuckets = new Set(selected.map((c) => c.bucket || '.'));

    const altPool = evicted
      .filter((c) => !c.isUnavailableDriver && (searchSet.has(c.testFile) || (isAltBucket(c.bucket) && !selectedBuckets.has(c.bucket || '.'))))
      .sort((a, b) => {
        const hitDiff = Number(searchSet.has(b.testFile)) - Number(searchSet.has(a.testFile));
        if (hitDiff !== 0) return hitDiff;
        const bucketNovelty = Number(!selectedBuckets.has(b.bucket || '.')) - Number(!selectedBuckets.has(a.bucket || '.'));
        if (bucketNovelty !== 0) return bucketNovelty;
        return Number(a.isSlow) - Number(b.isSlow);
      });

    if (altPool.length > 0 && (searchedAlternate < 0 || !selectedBuckets.has(altPool[0].bucket || '.'))) {
      swapIntoTailSlot(altPool[0], altPool[0].isSlow && slowChosen >= maxSlowInMixedBatch);
    }
  }

  return rotateRepeatedSelectionForNovelty(selected, evicted, previouslyPassedTestFiles, protectedIndices);
}

export function explainAffectedPythonTestSelection({
  cwd,
  uncheckedPy = [],
  allModifiedPy = [],
  verifiedTestFiles = new Set(),
  previouslyPassedTestFiles = new Set(),
  unfilteredPassedTestFiles = new Set(),
  narrowedModules = new Set(),
  unavailableSuites = new Set(),
  searchHitPaths = new Set(),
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
    invalidatedPriorModules: [],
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

  const allPyCandidates = [...candidateMap.values()];
  const distinctPyBuckets = new Set(allPyCandidates.map((c) => c.bucket || '.'));
  const isSharedCorePy = allPyCandidates.length >= 12 && distinctPyBuckets.size >= 3;
  const pyBodySigs = allPyCandidates.some((c) => isOpaqueIssueTestPath(c.testFile))
    ? extractDiffBodySignaturesForSeeds(cwd, seeds, (rel) => readBounded(cwd, rel))
    : null;
  // Decide which suites are eligible before crediting passed tests. A passing
  // unit suite still provides fast coverage on the next finish attempt.
  const pyPool = !isSharedCorePy && allPyCandidates.some((c) => !c.isSlow)
    ? allPyCandidates.filter((c) => !c.isSlow)
    : allPyCandidates;
  const hasDescriptivePyCandidate = pyPool.some((c) => !isOpaqueIssueTestPath(c.testFile));

  const unfilteredSet =
    unfilteredPassedTestFiles instanceof Set ? unfilteredPassedTestFiles : new Set(unfilteredPassedTestFiles ?? []);
  const narrowedSet = narrowedModules instanceof Set ? narrowedModules : new Set(narrowedModules ?? []);
  const unavailableSuiteSet =
    unavailableSuites instanceof Set ? unavailableSuites : new Set(unavailableSuites ?? []);

  for (const cand of pyPool) {
    cand.isIntegrationPath = cand.isSlow;
    cand.isUnavailableDriver = unavailableSuiteSet.has(cand.testFile);
    if (cand.isUnavailableDriver) cand.isSlow = true;
    cand.isOpaqueIssue = isOpaqueIssueTestPath(cand.testFile);
    cand.opaqueBodyScore = 0;
    cand.previouslyGreenInvalidated = Boolean(
      !cand.isUnavailableDriver &&
        !verifiedTestFiles.has(cand.testFile) &&
        unfilteredSet.has(cand.testFile) &&
        (narrowedSet.has(cand.testFile) || cand.depth <= 2),
    );
    if (cand.isOpaqueIssue && pyBodySigs && (isSharedCorePy || !cand.isSlow)) {
      const body = readBounded(cwd, cand.testFile) ?? '';
      cand.opaqueBodyScore = scoreOpaqueIssueBody(body.slice(0, MAX_PY_SCAN_SLICE_CHARS), pyBodySigs);
      if (cand.opaqueBodyScore >= 12) {
        cand.score = Math.min(cand.score, 0.5);
        cand.symbolCallerHits += Math.floor(cand.opaqueBodyScore / 6);
      }
    }
  }

  const compareCandidates = (a, b) => {
    const slowDiff = Number(a.isSlow) - Number(b.isSlow);
    if (slowDiff !== 0) return slowDiff;
    const invDiff = Number(Boolean(b.previouslyGreenInvalidated)) - Number(Boolean(a.previouslyGreenInvalidated));
    if (invDiff !== 0) return invDiff;
    const aZeroOpaque = Number(hasDescriptivePyCandidate && a.isOpaqueIssue && a.opaqueBodyScore < 12 && a.symbolCallerHits === 0);
    const bZeroOpaque = Number(hasDescriptivePyCandidate && b.isOpaqueIssue && b.opaqueBodyScore < 12 && b.symbolCallerHits === 0);
    if (aZeroOpaque !== bZeroOpaque) return aZeroOpaque - bZeroOpaque;
    if (a.score !== b.score) return a.score - b.score;
    if (a.isOpaqueIssue && b.isOpaqueIssue && b.opaqueBodyScore !== a.opaqueBodyScore) {
      return b.opaqueBodyScore - a.opaqueBodyScore;
    }
    if (a.symbolCallerHits !== b.symbolCallerHits) return b.symbolCallerHits - a.symbolCallerHits;
    const aMock = Number(a.depth >= 2 && mockCallerTests.has(a.testFile));
    const bMock = Number(b.depth >= 2 && mockCallerTests.has(b.testFile));
    if (aMock !== bMock) return bMock - aMock;
    return a.testFile.localeCompare(b.testFile);
  };

  let uncoveredCandidates = pyPool
    .filter((c) => hasUncheckedPy || !moduleCoveredByVerification(c.testFile, verifiedTestFiles))
    .filter((c) => !(hasDescriptivePyCandidate && c.isOpaqueIssue && c.opaqueBodyScore < 12 && c.symbolCallerHits === 0));
  if (uncoveredCandidates.some((c) => !c.isUnavailableDriver)) {
    uncoveredCandidates = uncoveredCandidates.filter((c) => !c.isUnavailableDriver);
  }
  uncoveredCandidates.sort(compareCandidates);

  const invalidatedPriorModules = uncoveredCandidates
    .filter((c) => c.previouslyGreenInvalidated)
    .map((c) => c.testFile);

  const { selected, evicted } = selectSubsystemDiverseCandidates(
    uncoveredCandidates,
    {
      maxFast: maxFastResults,
      maxSlow: maxSlowResults,
      isSharedCore: isSharedCorePy,
      seeds,
      searchHitPaths,
      previouslyPassedTestFiles,
    },
  );

  return {
    seeds,
    totalPySources: pySources.length,
    totalPyTests: pyTests.length,
    scannedFilesCount: scanList.length,
    truncatedFromScanCount: Math.max(0, fullOrderedScan.length - scanList.length),
    modifiedSymbols,
    isSharedCore: isSharedCorePy,
    invalidatedPriorModules,
    candidates: uncoveredCandidates,
    selected: selected.map((c) => c.testFile),
    evictedByCap: evicted.map((c) => c.testFile),
  };
}

function collectPythonAffectedTests({
  cwd,
  uncheckedPy,
  allModifiedPy,
  verifiedTestFiles,
  previouslyPassedTestFiles = new Set(),
  searchHitPaths = new Set(),
}) {
  return explainAffectedPythonTestSelection({
    cwd,
    uncheckedPy,
    allModifiedPy,
    verifiedTestFiles,
    previouslyPassedTestFiles,
    searchHitPaths,
  }).selected;
}

export function sourceChangedSinceCheck(cwd, rel, previous) {
  if (!SOURCE_EXTS.has(extname(rel).toLowerCase()) || isTestFilePath(rel)) return false;
  const current = readBounded(cwd, rel);
  if (current == null || current === previous) return false;
  return previous === undefined || !/\.[cm]?[jt]sx?$/i.test(rel) ||
    normalizeExecutableJs(current) !== normalizeExecutableJs(previous);
}

const GENERIC_JS_METHOD_NAMES = new Set([
  'get', 'set', 'has', 'add', 'delete', 'clear', 'keys', 'values', 'entries', 'forEach',
  'map', 'filter', 'reduce', 'find', 'findIndex', 'some', 'every', 'includes', 'slice',
  'splice', 'push', 'pop', 'shift', 'unshift', 'concat', 'join', 'split', 'trim', 'replace',
  'match', 'test', 'exec', 'from', 'assign', 'freeze', 'clone', 'copy', 'create', 'init',
  'setup', 'teardown', 'run', 'call', 'apply', 'bind', 'then', 'catch', 'finally',
  'toString', 'valueOf', 'toJSON', 'constructor', 'parse', 'stringify', 'log', 'warn', 'error',
]);

const EXTERNAL_DB_DRIVERS = ['mongo', 'postgres', 'mysql', 'mariadb', 'mssql', 'oracle', 'redis', 'docker'];

function normalizeDriverName(raw) {
  const s = String(raw ?? '').toLowerCase();
  if (s.startsWith('mongo')) return 'mongo';
  if (s.startsWith('postgre') || s === 'pg') return 'postgres';
  if (s === 'mariadb') return 'mariadb';
  if (s === 'mysql') return 'mysql';
  if (s === 'mssql') return 'mssql';
  if (s === 'oracle') return 'oracle';
  if (s === 'redis') return 'redis';
  if (s === 'docker') return 'docker';
  return null;
}

export function jsTestDriverTag(testRel, contentSlice = '') {
  const raw = String(testRel ?? '');
  const lower = raw.toLowerCase();
  if (/(?:^|[./_-])(?:sqlite|better-sqlite|in-?memory)(?:[./_-]|$)/.test(lower)) return 'sqlite';
  const camelMatch = /(?:^|[./_-])(Mongo(?:DB)?|Postgre(?:SQL|s)?|MySQL|MySql|MariaDB|MSSQL|Oracle|Redis)(?=[A-Z]|[./_-]|$)/.exec(
    raw,
  );
  if (camelMatch?.[1]) return normalizeDriverName(camelMatch[1]);
  const extMatch = /(?:^|[./_-])(mongo(?:db)?|postgresql|postgre|postgres|mysql|mariadb|mssql|oracle|redis)(?:[./_-]|$)/.exec(
    lower,
  );
  if (extMatch?.[1]) return normalizeDriverName(extMatch[1]);

  if (contentSlice) {
    const src = String(contentSlice);
    const hasSqlite =
      /from\s+['"][^'"]*(?:sqlite|better-sqlite|libsql)[^'"]*['"]|\b(?:initORMSqlite|SqliteDriver|BetterSqliteDriver)\b|\bdbName\s*:\s*['"]:memory:['"]|\btype\s*:\s*['"](?:sqlite|better-sqlite)['"]/i.test(
        src,
      );
    const extDrivers = new Set();
    for (const m of src.matchAll(
      /from\s+['"](?:@[\w.-]+\/)?(mongodb|mongoose|postgresql|postgres|pg|mysql2?|mariadb|mssql|oracledb|ioredis|redis)(?:\/[^'"]*)?['"]/gi,
    )) {
      const d = normalizeDriverName(m[1]);
      if (d) extDrivers.add(d);
    }
    for (const m of src.matchAll(
      /\binitORM(Mongo|PostgreSql|MySql|MariaDb)\b|\b(Mongo|PostgreSql|MySql|MariaDb|MsSql|Oracle)Driver\b|\btype\s*:\s*['"](mongo(?:db)?|postgresql|postgres|mysql|mariadb|mssql|oracle)['"]/gi,
    )) {
      const d = normalizeDriverName(m[1] ?? m[2] ?? m[3]);
      if (d) extDrivers.add(d);
    }
    if (hasSqlite && extDrivers.size === 0) return 'sqlite';
    if (!hasSqlite && extDrivers.size === 1) return [...extDrivers][0];
  }
  return null;
}

function stripAnsiCodes(text) {
  return String(text ?? '').replace(/\u001b\[[0-9;]*m/g, '');
}

const SERVICE_CONNECT_FAILURE_RE =
  /\b(?:MongoServerSelectionError|MongoNetworkError|MongoParseError|MongoMemoryServer|MONGOMS_|ECONNREFUSED|EHOSTUNREACH|ConnectionRefusedError|Cannot connect to the Docker daemon)\b|(?:could not connect to server|Can't connect to MySQL server|connect ETIMEDOUT\s+\d+\.\d+\.\d+\.\d+)/i;

export function detectUnavailableTestServices(command = '', outputText = '', cwd = null) {
  const cleanOut = stripAnsiCodes(outputText);
  const out = cleanOut.replace(/^\s*(?:✓|✔|PASS\b).*$/gim, '');
  const cmd = String(command ?? '');
  if (!out || !SERVICE_CONNECT_FAILURE_RE.test(out)) {
    return { drivers: [], suites: [] };
  }

  const drivers = new Set();
  if (/\b(?:MongoServerSelectionError|MongoNetworkError|MongoExceptionConverter|MongoDriver|MongoMemoryServer|MONGOMS_|27017)\b/i.test(out)) {
    drivers.add('mongo');
  }
  if (/(?:5432\b|PostgreSQL|PGHOST|could not connect to server.*postgres)/i.test(out)) {
    drivers.add('postgres');
  }
  if (/(?:3306\b|Can't connect to MySQL server|ECONNREFUSED[^\n]*3306)/i.test(out)) {
    drivers.add('mysql');
  }
  if (/(?:3307\b|MariaDB)/i.test(out)) {
    drivers.add('mariadb');
  }
  if (/(?:1433\b| tedious |MSSQL)/i.test(out)) {
    drivers.add('mssql');
  }
  if (/(?:6379\b|Redis[^\n]*ECONNREFUSED)/i.test(out)) {
    drivers.add('redis');
  }
  if (/Cannot connect to the Docker daemon/i.test(out)) {
    drivers.add('docker');
  }

  // Pair explicit failed suite blocks (`FAIL ... path/to/suite.test.ts` followed by the service error)
  // so opaque filenames like `GH6994.test.ts` are recorded as unavailable-service suites.
  const suites = new Set();
  const suitePathRe = /([\w./-]+\.(?:test|spec)\.[cm]?[jt]sx?|[\w./-]+\/test_[\w.-]+\.py|[\w./-]+_tests?\.py)\b/gi;
  const failLineMatches = [...out.matchAll(/^\s*(?:×|✕|✖|FAIL(?:ED)?)\b([^\n]*)$/gim)];
  for (let idx = 0; idx < failLineMatches.length; idx += 1) {
    const cur = failLineMatches[idx];
    const nextIdx = idx + 1 < failLineMatches.length ? failLineMatches[idx + 1].index : out.length;
    const blockText = out.slice(cur.index, Math.min(nextIdx, cur.index + 3200));
    if (!SERVICE_CONNECT_FAILURE_RE.test(blockText)) continue;
    for (const sm of cur[1].matchAll(suitePathRe)) {
      const cand = sm[1].replace(/^\.\//, '');
      if (cwd) {
        const res = resolveInsideCheckout(cwd, cand);
        if (res.ok && res.relPath) suites.add(res.relPath.replaceAll('\\', '/'));
      } else {
        suites.add(cand);
      }
    }
  }

  if (drivers.size === 0) {
    const suite = /[\w./-]+\.(?:test|spec)\.[cm]?[jt]sx?\b/gi;
    const failed = out.split(/\r?\n/).filter((line) => /\bFAIL(?:ED)?\b/i.test(line)).join('\n').match(suite);
    const targets = failed ?? cmd.match(suite) ?? [];
    if (failed || targets.length === 1) {
      for (const target of targets) {
        const driver = jsTestDriverTag(target);
        if (driver && driver !== 'sqlite') drivers.add(driver);
      }
    }
  }

  return {
    drivers: [...drivers],
    suites: [...suites],
  };
}

/**
 * Detect external database/service connectivity failures in test runner output
 * (`MongoServerSelectionError`, `ECONNREFUSED`, missing daemon/binary) so affected-test
 * selection can demote unavailable external-service buckets while retaining local/SQLite suites.
 */
export function detectUnavailableTestDrivers(command = '', outputText = '') {
  return detectUnavailableTestServices(command, outputText).drivers;
}

function stripJsonCommentsAndTrailingCommas(raw) {
  let out = '';
  let i = 0;
  const s = String(raw ?? '');
  while (i < s.length) {
    const c = s[i];
    const next = s[i + 1];
    if (c === '"') {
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
        if (ch === '"') break;
      }
      continue;
    }
    if (c === '/' && next === '/') {
      i += 2;
      while (i < s.length && s[i] !== '\n') i += 1;
      continue;
    }
    if (c === '/' && next === '*') {
      i += 2;
      while (i < s.length && !(s[i] === '*' && s[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    out += c;
    i += 1;
  }
  return out.replace(/,\s*([}\]])/g, '$1');
}

function parseJsoncBounded(cwd, relPath) {
  const raw = readBounded(cwd, relPath);
  if (!raw) return null;
  try {
    return JSON.parse(stripJsonCommentsAndTrailingCommas(raw));
  } catch {
    return null;
  }
}

function listRepositoryJsFiles(cwd) {
  if (!cwd) return [];
  try {
    const tracked = execFileSync('git', ['-c', 'core.quotepath=false', 'ls-files', '-z'], {
      cwd,
      encoding: 'utf8',
      timeout: 1500,
      maxBuffer: 8 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const untracked = execFileSync(
      'git',
      ['-c', 'core.quotepath=false', 'ls-files', '--others', '--exclude-standard', '-z'],
      {
        cwd,
        encoding: 'utf8',
        timeout: 1500,
        maxBuffer: 4 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      },
    );
    const out = new Set();
    for (const entry of `${tracked}\0${untracked}`.split('\0')) {
      const rel = entry.trim().replaceAll('\\', '/');
      if (!rel || !JS_EXTS.has(extname(rel).toLowerCase())) continue;
      if (rel.split('/').some((seg) => SKIP_DIRS.has(seg))) continue;
      out.add(rel);
    }
    if (out.size > 0) return [...out].sort();
  } catch {
    // Fallback to directory walk
  }
  return [...collectJsFiles(cwd).keys()].sort();
}

function resolveCandidateEntryInSet(baseRel, fileSet) {
  const clean = posix.normalize(String(baseRel ?? '').replaceAll('\\', '/').replace(/^\.\//, ''));
  if (!clean || clean.startsWith('..')) return null;
  const distMapped = clean.replace(/(^|\/)(?:dist|lib|build|esm|cjs)\/(.+?)\.(?:[cm]?js|d\.ts)$/i, '$1src/$2.ts');
  const candidates = [
    clean,
    distMapped,
    `${clean}.ts`,
    `${clean}.tsx`,
    `${clean}.mts`,
    `${clean}.mjs`,
    `${clean}.js`,
    `${clean}.cjs`,
    `${clean}/src/index.ts`,
    `${clean}/src/index.tsx`,
    `${clean}/src/index.mts`,
    `${clean}/src/index.mjs`,
    `${clean}/src/index.js`,
    `${clean}/index.ts`,
    `${clean}/index.tsx`,
    `${clean}/index.mjs`,
    `${clean}/index.js`,
  ];
  return candidates.find((c) => fileSet.has(c)) ?? null;
}

/**
 * Discover verified local package aliases (`workspaces`, `tsconfig.json` `paths`, static
 * `vitest`/`jest` aliases) and inter-workspace package dependency links strictly inside `cwd`.
 */
export function discoverVerifiedLocalJsAliases(cwd, fileSetInput = null) {
  const allJs = fileSetInput ? [...fileSetInput] : listRepositoryJsFiles(cwd);
  const fileSet = fileSetInput instanceof Set ? fileSetInput : new Set(allJs);
  const exactAliases = new Map(); // specifier -> targetFile
  const prefixAliases = []; // { prefix, targetPrefix }
  const packageDirToEntry = new Map(); // 'packages/core' -> 'packages/core/src/index.ts'
  const workspaceReverseDeps = new Map(); // depEntry -> Set<consumerEntry>

  // 1. Workspace packages (`package.json` `workspaces` + `pnpm-workspace.yaml` patterns)
  const rootPkg = parseJsoncBounded(cwd, 'package.json');
  const rawWorkspaces = Array.isArray(rootPkg?.workspaces)
    ? rootPkg.workspaces
    : Array.isArray(rootPkg?.workspaces?.packages)
      ? rootPkg.workspaces.packages
      : [];
  const pnpmYaml = readBounded(cwd, 'pnpm-workspace.yaml');
  if (pnpmYaml) {
    for (const m of pnpmYaml.matchAll(/^\s*-\s*['"]?([A-Za-z0-9_./*-]+)['"]?\s*$/gm)) {
      rawWorkspaces.push(m[1]);
    }
  }

  const candidatePkgDirs = new Set();
  for (const pat of rawWorkspaces) {
    const clean = String(pat ?? '').trim().replace(/\/+$/, '');
    if (!clean || clean.startsWith('!')) continue;
    if (clean.endsWith('/*')) {
      const parent = clean.slice(0, -2);
      const res = resolveInsideCheckout(cwd, parent);
      if (res.ok) {
        try {
          for (const ent of readdirSync(res.absPath, { withFileTypes: true })) {
            if (ent.isDirectory() && !ent.name.startsWith('.')) {
              candidatePkgDirs.add(`${parent}/${ent.name}`);
            }
          }
        } catch {
          // ignore unreadable dir
        }
      }
    } else if (!clean.includes('*')) {
      candidatePkgDirs.add(clean);
    }
  }

  const pkgRecords = [];
  for (const pkgDir of [...candidatePkgDirs].sort()) {
    const manifest = parseJsoncBounded(cwd, `${pkgDir}/package.json`);
    if (!manifest || typeof manifest.name !== 'string' || !manifest.name.trim()) continue;
    const pkgName = manifest.name.trim();
    const rawMain =
      (typeof manifest.source === 'string' && manifest.source) ||
      (typeof manifest.exports?.['.'] === 'string' && manifest.exports['.']) ||
      (typeof manifest.exports?.['.']?.import === 'string' && manifest.exports['.'].import) ||
      (typeof manifest.exports?.['.']?.default === 'string' && manifest.exports['.'].default) ||
      (typeof manifest.module === 'string' && manifest.module) ||
      (typeof manifest.main === 'string' && manifest.main) ||
      '';
    const entry =
      (rawMain && resolveCandidateEntryInSet(posix.join(pkgDir, rawMain), fileSet)) ||
      resolveCandidateEntryInSet(pkgDir, fileSet);
    if (!entry) continue;

    exactAliases.set(pkgName, entry);
    prefixAliases.push({ prefix: `${pkgName}/`, targetPrefix: `${pkgDir}/src/` });
    prefixAliases.push({ prefix: `${pkgName}/`, targetPrefix: `${pkgDir}/` });
    packageDirToEntry.set(pkgDir, entry);
    pkgRecords.push({ pkgName, pkgDir, entry, manifest });
  }

  for (const rec of pkgRecords) {
    const deps = {
      ...(rec.manifest.dependencies ?? {}),
      ...(rec.manifest.peerDependencies ?? {}),
    };
    for (const depName of Object.keys(deps)) {
      const depEntry = exactAliases.get(depName);
      if (depEntry && depEntry !== rec.entry) {
        if (!workspaceReverseDeps.has(depEntry)) workspaceReverseDeps.set(depEntry, new Set());
        workspaceReverseDeps.get(depEntry).add(rec.entry);
      }
    }
  }

  // 2. `tsconfig.json` / `tsconfig.base.json` `compilerOptions.paths`
  for (const tsName of ['tsconfig.json', 'tsconfig.base.json', 'tsconfig.build.json']) {
    const tsJson = parseJsoncBounded(cwd, tsName);
    const pathsObj = tsJson?.compilerOptions?.paths;
    if (!pathsObj || typeof pathsObj !== 'object') continue;
    const baseUrl = String(tsJson?.compilerOptions?.baseUrl ?? '.').replace(/^\.\//, '').replace(/\/+$/, '');
    for (const [aliasKey, targets] of Object.entries(pathsObj)) {
      if (!Array.isArray(targets) || targets.length === 0 || typeof targets[0] !== 'string') continue;
      const firstTarget = posix.normalize(
        baseUrl && baseUrl !== '.' ? `${baseUrl}/${targets[0]}` : targets[0],
      ).replace(/^\.\//, '');
      if (firstTarget.startsWith('..') || firstTarget.includes('node_modules')) continue;
      if (aliasKey.endsWith('/*') && firstTarget.endsWith('/*')) {
        prefixAliases.push({
          prefix: aliasKey.slice(0, -1),
          targetPrefix: firstTarget.slice(0, -1),
        });
      } else if (!aliasKey.includes('*')) {
        const resolved = resolveCandidateEntryInSet(firstTarget.replace(/\/\*$/, ''), fileSet);
        if (resolved && !exactAliases.has(aliasKey)) exactAliases.set(aliasKey, resolved);
      }
    }
  }

  // 3. Static `vitest.config.*` / `jest.config.*` local aliases
  for (const cfgName of [
    'vitest.config.ts', 'vitest.config.mts', 'vitest.config.js', 'vitest.config.mjs',
    'jest.config.ts', 'jest.config.js', 'jest.config.mjs', 'jest.config.cjs',
  ]) {
    const cfgText = readBounded(cwd, cfgName);
    if (!cfgText) continue;
    // Object-style `'@scope/pkg': resolve(__dirname, 'packages/core/src')` or `'@scope/pkg': './packages/core/src'`
    for (const m of cfgText.matchAll(
      /['"](@?[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)?)['"]\s*:\s*(?:(?:path\.)?resolve\s*\([^,)]*,\s*)?['"](\.?\/?[A-Za-z0-9_./-]+)['"]/g,
    )) {
      const [, spec, rawTarget] = m;
      if (spec.startsWith('.') || rawTarget.includes('node_modules')) continue;
      const resolved = resolveCandidateEntryInSet(rawTarget, fileSet);
      if (resolved && !exactAliases.has(spec)) exactAliases.set(spec, resolved);
    }
  }

  function resolveAliasSpecifier(spec) {
    const clean = String(spec ?? '').trim();
    if (!clean || clean.startsWith('.')) return null;
    if (exactAliases.has(clean)) return exactAliases.get(clean);
    for (const { prefix, targetPrefix } of prefixAliases) {
      if (clean.startsWith(prefix)) {
        const rest = clean.slice(prefix.length);
        const hit = resolveCandidateEntryInSet(`${targetPrefix}${rest}`, fileSet);
        if (hit) return hit;
      }
    }
    return null;
  }

  return {
    exactAliases,
    prefixAliases,
    packageDirToEntry,
    workspaceReverseDeps,
    resolveAliasSpecifier,
  };
}

const STDLIB_JS_TYPES = new Set([
  'Array', 'Object', 'String', 'Number', 'Boolean', 'Promise', 'Error', 'TypeError',
  'RangeError', 'SyntaxError', 'ReferenceError', 'RegExp', 'Symbol', 'BigInt', 'Buffer',
  'WeakMap', 'WeakSet', 'WeakRef', 'Record', 'Partial', 'Readonly', 'Required', 'Pick',
  'Omit', 'Exclude', 'Extract', 'NonNullable', 'ReturnType', 'Parameters', 'InstanceType',
  'PropertyDescriptor', 'Function', 'Uint8Array', 'ArrayBuffer',
]);

const STDLIB_JS_ACCESSORS = new Set([
  'length', 'prototype', 'constructor', 'hasOwnProperty', 'getOwnPropertyDescriptor',
  'getOwnPropertyDescriptors', 'getOwnPropertyNames', 'getOwnPropertySymbols',
  'defineProperty', 'defineProperties', 'getPrototypeOf', 'setPrototypeOf',
  'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', 'startsWith', 'endsWith',
  'replaceAll', 'indexOf', 'lastIndexOf', 'flatMap', 'fromEntries', 'isArray',
  'message', 'stack', 'cause', 'value', 'writable', 'enumerable', 'configurable',
]);

const GENERIC_STEM_TOKENS = new Set([
  'async', 'await', 'const', 'class', 'export', 'import', 'return', 'function',
  'object', 'string', 'number', 'boolean', 'undefined', 'value', 'values', 'entry',
  'entries', 'result', 'results', 'target', 'source', 'options', 'config', 'params',
  'state', 'items', 'array', 'index', 'count', 'error', 'check', 'update', 'change',
]);

function collectAssumptionTokensFromLines(lines, excludedSymbols = new Set(), { includeWordStems = false } = {}) {
  const out = new Set();
  for (const rawLine of lines) {
    const line = String(rawLine ?? '');
    if (!line.trim()) continue;
    for (const m of line.matchAll(/\b(__[A-Za-z][A-Za-z0-9_]{2,})\b/g)) {
      out.add(m[1]);
    }
    for (const m of line.matchAll(/\b([A-Z][A-Za-z0-9]{4,})\b/g)) {
      const sym = m[1];
      if (!STDLIB_JS_TYPES.has(sym) && !excludedSymbols.has(sym)) out.add(sym);
    }
    for (const m of line.matchAll(/\.([a-z][A-Za-z0-9_]{5,})\b/g)) {
      const prop = m[1];
      if (!GENERIC_JS_METHOD_NAMES.has(prop) && !STDLIB_JS_ACCESSORS.has(prop)) {
        out.add(prop);
      }
    }
    if (includeWordStems) {
      for (const m of line.matchAll(/\b([A-Za-z_][A-Za-z0-9_]{5,})\b/g)) {
        const ident = m[1].replace(/^_+/, '');
        const parts = ident
          .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
          .toLowerCase()
          .split(/[\s_]+/)
          .filter((p) => p.length >= 6 && !GENERIC_STEM_TOKENS.has(p) && !GENERIC_JS_METHOD_NAMES.has(p));
        for (const p of parts) out.add(`stem:${p}`);
      }
    }
    if (out.size >= 40) break;
  }
  return [...out].slice(0, 40);
}

function rotateRepeatedSelectionForNovelty(selected, evicted, previouslyPassedTestFiles, protectedIndices) {
  if (
    !previouslyPassedTestFiles ||
    previouslyPassedTestFiles.size === 0 ||
    selected.length < 3 ||
    evicted.length === 0
  ) {
    return { selected, evicted };
  }

  const alreadyPassedCount = selected.filter((c) => previouslyPassedTestFiles.has(c.testFile)).length;
  if (alreadyPassedCount < Math.ceil(selected.length / 2)) {
    return { selected, evicted };
  }

  const unseenCandidates = evicted.filter(
    (e) =>
      !previouslyPassedTestFiles.has(e.testFile) &&
      !e.isSlow &&
      ((e.incrementalHits ?? 0) > 0 || (e.assumptionHits ?? 0) > 0 || (e.symbolCallerHits ?? 0) > 0),
  );
  if (unseenCandidates.length === 0) {
    return { selected, evicted };
  }

  const maxSwaps = Math.min(2, Math.max(1, Math.floor(selected.length / 4)), unseenCandidates.length);
  const nextSelected = [...selected];
  const replaceIndices = [];
  // Keep the primary suites, invalidated prior full modules, shared-core reservations and all unrun tests.
  for (let i = nextSelected.length - 1; i >= 2 && replaceIndices.length < maxSwaps; i -= 1) {
    if (
      !protectedIndices.has(i) &&
      !nextSelected[i].previouslyGreenInvalidated &&
      previouslyPassedTestFiles.has(nextSelected[i].testFile)
    ) {
      replaceIndices.push(i);
    }
  }
  if (replaceIndices.length === 0) {
    return { selected, evicted };
  }

  const replaceIdxSet = new Set(replaceIndices);
  const keptBuckets = new Set(
    nextSelected.filter((_, idx) => !replaceIdxSet.has(idx)).map((c) => c.bucket || '.'),
  );

  const rankedUnseen = [...unseenCandidates].sort((a, b) => {
    const incDiff = (b.incrementalHits ?? 0) - (a.incrementalHits ?? 0);
    if (incDiff !== 0) return incDiff;
    const bucketNoveltyDiff =
      Number(!keptBuckets.has(b.bucket || '.')) - Number(!keptBuckets.has(a.bucket || '.'));
    if (bucketNoveltyDiff !== 0) return bucketNoveltyDiff;
    const assumpDiff = (b.assumptionHits ?? 0) - (a.assumptionHits ?? 0);
    if (assumpDiff !== 0) return assumpDiff;
    const symDiff = (b.symbolCallerHits ?? 0) - (a.symbolCallerHits ?? 0);
    if (symDiff !== 0) return symDiff;
    if ((a.depth ?? 0) !== (b.depth ?? 0)) return (a.depth ?? 0) - (b.depth ?? 0);
    return a.testFile.localeCompare(b.testFile);
  });

  const promotedSet = new Set();
  const displaced = [];
  let cursor = 0;
  for (const slotIdx of [...replaceIndices].sort((a, b) => a - b)) {
    while (cursor < rankedUnseen.length && promotedSet.has(rankedUnseen[cursor].testFile)) {
      cursor += 1;
    }
    if (cursor >= rankedUnseen.length) break;
    const incoming = rankedUnseen[cursor];
    cursor += 1;
    promotedSet.add(incoming.testFile);
    keptBuckets.add(incoming.bucket || '.');
    displaced.push(nextSelected[slotIdx]);
    nextSelected[slotIdx] = incoming;
  }

  if (promotedSet.size === 0) {
    return { selected, evicted };
  }

  const nextEvicted = [
    ...displaced,
    ...evicted.filter((e) => !promotedSet.has(e.testFile)),
  ];
  return { selected: nextSelected, evicted: nextEvicted };
}

function extractModifiedJsSymbols(cwd, seeds, readFileText, priorHoldContent = null) {
  const classOrFnSymbols = new Set();
  const methodSymbols = new Set();
  const diffAddedLines = [];
  const diffSeenSeeds = new Set();
  if (!cwd || !seeds.length) {
    return { classOrFnSymbols: [], methodSymbols: [], assumptionTokens: [], incrementalTokens: [] };
  }

  const addClassOrFn = (raw) => {
    const name = String(raw ?? '').trim();
    if (!name || name.length < 5 || name.startsWith('_')) return;
    if (GENERIC_JS_METHOD_NAMES.has(name) || GENERIC_PY_SYMBOL_NAMES.has(name.toLowerCase())) return;
    classOrFnSymbols.add(name);
  };
  const addMethod = (raw) => {
    const name = String(raw ?? '').trim();
    if (!name || name.length < 4 || name.startsWith('_')) return;
    if (GENERIC_JS_METHOD_NAMES.has(name)) return;
    methodSymbols.add(name);
  };
  const scanAddedBodyLine = (body) => {
    diffAddedLines.push(body);
    for (const cm of body.matchAll(/\b(?:export\s+)?(?:abstract\s+)?(?:class|function)\s+([A-Za-z_$][A-Za-z0-9_$]{4,})\b/g)) {
      addClassOrFn(cm[1]);
    }
    const methodDecl =
      /^\s*(?:(?:public|protected|async|static)\s+)*([a-z][A-Za-z0-9_]{3,})\s*(?:<[^>{]*>)?\s*\([^)]*\)\s*(?::[^{;]+)?\{/.exec(
        body,
      );
    if (methodDecl && !/^(?:if|for|while|switch|catch|return)$/.test(methodDecl[1])) {
      addMethod(methodDecl[1]);
    }
  };

  try {
    const diffOut = execFileSync('git', ['diff', '-U0', 'HEAD', '--', ...seeds.slice(0, 40)], {
      cwd,
      encoding: 'utf8',
      timeout: 1200,
      maxBuffer: 2 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    let curSeed = null;
    let curLines = null;
    for (const line of diffOut.split(/\r?\n/)) {
      const fm = /^\+\+\+\s+b\/(.+)$/.exec(line);
      if (fm) {
        curSeed = fm[1].trim().replaceAll('\\', '/');
        diffSeenSeeds.add(curSeed);
        const txt = readFileText(curSeed);
        curLines = txt ? txt.split(/\r?\n/) : null;
        continue;
      }
      if (line.startsWith('@@')) {
        const hunkM = /^@@\s*-\d+(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s*@@\s*(.*)$/.exec(line);
        const plusLine = hunkM ? Number(hunkM[1]) : 0;
        const hdr = hunkM?.[2] ?? '';
        for (const cm of hdr.matchAll(/\b(?:class|function)\s+([A-Z][A-Za-z0-9_]{4,})\b/g)) addClassOrFn(cm[1]);
        const mm = /\b(?:async\s+)?([a-z][A-Za-z0-9_]{3,})\s*\(/.exec(hdr);
        if (mm) addMethod(mm[1]);
        // Walk backward from modified line in on-disk JS/TS source so enclosing method (`async rollback()`)
        // is captured even when git's `@@` header shows only `export class UnitOfWork {`.
        if (curLines && plusLine > 0) {
          const startIdx = Math.min(curLines.length - 1, plusLine - 1);
          const stopIdx = Math.max(0, startIdx - 90);
          for (let i = startIdx; i >= stopIdx; i -= 1) {
            const mDecl =
              /^\s*(?:(?:public|protected|async|static)\s+)*([a-z][A-Za-z0-9_]{3,})\s*(?:<[^>{]*>)?\s*\([^)]*\)\s*(?::[^{;]+)?\{/.exec(
                curLines[i],
              );
            if (mDecl && !/^(?:if|for|while|switch|catch|return)$/.test(mDecl[1])) {
              addMethod(mDecl[1]);
              break;
            }
          }
        }
        continue;
      }
      if ((!line.startsWith('+') && !line.startsWith('-')) || line.startsWith('+++') || line.startsWith('---')) {
        continue;
      }
      const body = line.slice(1);
      if (line.startsWith('+')) {
        scanAddedBodyLine(body);
      } else {
        for (const cm of body.matchAll(/\b(?:export\s+)?(?:abstract\s+)?(?:class|function)\s+([A-Za-z_$][A-Za-z0-9_$]{4,})\b/g)) {
          addClassOrFn(cm[1]);
        }
      }
    }
  } catch {
    // non-git fallback below
  }

  for (const seed of seeds.slice(0, 30)) {
    const src = readFileText(seed);
    if (!src) continue;
    const head = src.slice(0, MAX_JS_SCAN_SLICE_CHARS);
    for (const cm of head.matchAll(/\bexport\s+(?:abstract\s+)?(?:class|function)\s+([A-Za-z_$][A-Za-z0-9_$]{4,})\b/g)) {
      addClassOrFn(cm[1]);
      if (classOrFnSymbols.size >= 24) break;
    }
    // Untracked new helper modules (`RollbackJournal.ts`) do not appear in `git diff HEAD`;
    // treat their lines as added source so their methods and domain assumptions are indexed too.
    if (!diffSeenSeeds.has(seed)) {
      for (const body of head.split(/\r?\n/)) {
        scanAddedBodyLine(body);
      }
    }
  }

  const incrementalLines = [];
  if (priorHoldContent instanceof Map && priorHoldContent.size > 0) {
    for (const seed of seeds.slice(0, 30)) {
      const curText = readFileText(seed);
      if (!curText) continue;
      const prevText = priorHoldContent.get(seed);
      if (typeof prevText === 'string') {
        const prevTrimmed = new Set(
          prevText
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean),
        );
        for (const rawLine of curText.slice(0, MAX_JS_SCAN_SLICE_CHARS).split(/\r?\n/)) {
          const trimmed = rawLine.trim();
          if (trimmed && !prevTrimmed.has(trimmed)) incrementalLines.push(rawLine);
        }
      } else {
        incrementalLines.push(...curText.slice(0, MAX_JS_SCAN_SLICE_CHARS).split(/\r?\n/));
      }
    }
  }

  const assumptionTokens = collectAssumptionTokensFromLines(diffAddedLines, classOrFnSymbols, {
    includeWordStems: false,
  });
  const incrementalTokens = collectAssumptionTokensFromLines(incrementalLines, classOrFnSymbols, {
    includeWordStems: true,
  });

  return {
    classOrFnSymbols: [...classOrFnSymbols].slice(0, 24),
    methodSymbols: [...methodSymbols].slice(0, 24),
    assumptionTokens,
    incrementalTokens,
  };
}

/**
 * Multi-hop JS/TS reverse-import & verified workspace-alias affected test selection
 * with facade-method call-site ranking and unavailable external-driver demotion.
 */
export function explainAffectedJsTestSelection({
  cwd,
  uncheckedJs = [],
  allModifiedJs = [],
  verifiedTestFiles = new Set(),
  previouslyPassedTestFiles = new Set(),
  unfilteredPassedTestFiles = new Set(),
  narrowedModules = new Set(),
  priorHoldContent = null,
  unavailableDrivers = new Set(),
  unavailableSuites = new Set(),
  searchHitPaths = new Set(),
  maxFastResults = 8,
  maxSlowResults = 5,
} = {}) {
  const seeds = (uncheckedJs.length > 0 ? uncheckedJs : allModifiedJs).filter((rel) =>
    JS_EXTS.has(extname(rel).toLowerCase()),
  );
  const empty = {
    seeds,
    totalJsSources: 0,
    totalJsTests: 0,
    scannedFilesCount: 0,
    modifiedSymbols: [],
    modifiedMethods: [],
    invalidatedPriorModules: [],
    candidates: [],
    selected: [],
    evictedByCap: [],
  };
  if (!cwd || seeds.length === 0) return empty;
  const hasUncheckedJs = uncheckedJs.some((rel) => JS_EXTS.has(extname(rel).toLowerCase()));
  if (!hasUncheckedJs && verifiedTestFiles.has('__FULL__')) return empty;

  const unavailableSet = new Set(
    [...(unavailableDrivers || [])].map(normalizeDriverName).filter(Boolean),
  );
  const unavailableSuiteSet =
    unavailableSuites instanceof Set ? unavailableSuites : new Set(unavailableSuites ?? []);
  const unfilteredSet =
    unfilteredPassedTestFiles instanceof Set ? unfilteredPassedTestFiles : new Set(unfilteredPassedTestFiles ?? []);
  const narrowedSet = narrowedModules instanceof Set ? narrowedModules : new Set(narrowedModules ?? []);

  const allJs = listRepositoryJsFiles(cwd);
  if (allJs.length === 0) return empty;
  const fileSet = new Set(allJs);

  const jsTests = [];
  const jsSources = [];
  for (const rel of allJs) {
    if (isRunnableJsTestFile(rel)) jsTests.push(rel);
    else jsSources.push(rel);
  }
  if (jsTests.length === 0) return { ...empty, totalJsSources: jsSources.length };

  const aliases = discoverVerifiedLocalJsAliases(cwd, fileSet);

  // Order scan so modified packages and local/SQLite/driverless tests are never starved out by 2400-file cap
  const seedTopPrefixes = new Set(
    seeds.map((s) => s.split('/').slice(0, 2).join('/')).filter(Boolean),
  );
  const prioritizedSources = jsSources.filter((s) =>
    seedTopPrefixes.has(s.split('/').slice(0, 2).join('/')),
  );
  const otherSources = jsSources.filter(
    (s) => !seedTopPrefixes.has(s.split('/').slice(0, 2).join('/')),
  );
  const localOrUnitTests = [];
  const externalDriverTests = [];
  for (const t of jsTests) {
    const drv = jsTestDriverTag(t);
    if (!drv || drv === 'sqlite') localOrUnitTests.push(t);
    else externalDriverTests.push(t);
  }
  const orderedScan = [
    ...new Set([
      ...seeds,
      ...prioritizedSources,
      ...localOrUnitTests,
      ...otherSources,
      ...externalDriverTests,
    ]),
  ].slice(0, MAX_JS_SCAN_FILES);

  const textCache = new Map();
  const getText = (rel) => {
    if (!textCache.has(rel)) textCache.set(rel, readBounded(cwd, rel));
    return textCache.get(rel);
  };

  const {
    classOrFnSymbols,
    methodSymbols,
    assumptionTokens,
    incrementalTokens,
  } = extractModifiedJsSymbols(cwd, seeds, getText, priorHoldContent);

  // Build reverse importers: target -> Map<importer, 'relative' | 'alias'>
  const reverseEdges = new Map();
  const addReverseEdge = (target, importer, kind) => {
    if (!target || target === importer) return;
    if (!reverseEdges.has(target)) reverseEdges.set(target, new Map());
    const inner = reverseEdges.get(target);
    if (!inner.has(importer) || kind === 'relative') inner.set(importer, kind);
  };

  for (const [depEntry, consumers] of aliases.workspaceReverseDeps.entries()) {
    for (const consumerEntry of consumers) {
      addReverseEdge(depEntry, consumerEntry, 'alias');
    }
  }

  for (const rel of orderedScan) {
    const raw = getText(rel);
    if (!raw) continue;
    const slice = raw.length > MAX_JS_SCAN_SLICE_CHARS ? raw.slice(0, MAX_JS_SCAN_SLICE_CHARS) : raw;
    const code = slice.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of code.matchAll(ANY_IMPORT_FROM)) {
      const spec = (m[1] ?? m[2] ?? '').trim();
      if (!spec) continue;
      if (spec.startsWith('.')) {
        const target = resolveRelJs(rel, spec, fileSet);
        if (target) addReverseEdge(target, rel, 'relative');
      } else {
        const target = aliases.resolveAliasSpecifier(spec);
        if (target) addReverseEdge(target, rel, 'alias');
      }
    }
  }

  // Also link each modified source inside a workspace package (`packages/core/src/...`) to its owning
  // package barrel (`packages/core/src/index.ts`) and learn 1-hop intra-package facade method callers
  // (e.g. `EntityManager.rollback` / `EntityManager.transactional` calling `UnitOfWork` / `RollbackJournal`).
  const facadeMethods = new Set(methodSymbols);
  for (const seed of seeds) {
    for (const [pkgDir, entry] of aliases.packageDirToEntry.entries()) {
      if (seed !== entry && seed.startsWith(`${pkgDir}/`)) {
        addReverseEdge(seed, entry, 'alias');
      }
    }
    const directCallers = reverseEdges.get(seed);
    if (directCallers) {
      for (const [callerPath, kind] of directCallers.entries()) {
        if (kind !== 'relative' || isTestFilePath(callerPath)) continue;
        const callerSrc = getText(callerPath);
        if (!callerSrc) continue;
        for (const mm of callerSrc.slice(0, MAX_JS_SCAN_SLICE_CHARS).matchAll(
          /^\s*(?:(?:public|async)\s+)+([a-z][A-Za-z0-9_]{3,})\s*(?:<[^>{]*>)?\s*\([^)]*\)\s*(?::[^{;]+)?\{/gm,
        )) {
          if (!GENERIC_JS_METHOD_NAMES.has(mm[1])) facadeMethods.add(mm[1]);
          if (facadeMethods.size >= 30) break;
        }
      }
    }
  }

  // Identify broad alias barrels (> 10 test importers) so generic `@pkg/core` bystanders can be pruned
  const broadBarrels = new Set();
  const jsTestSet = new Set(jsTests);
  for (const [target, importers] of reverseEdges.entries()) {
    let testCount = 0;
    for (const imp of importers.keys()) {
      if (jsTestSet.has(imp)) testCount += 1;
    }
    if (testCount > 10) broadBarrels.add(target);
  }

  // BFS up to 4 hops across relative + verified local workspace edges
  const visited = new Map(
    seeds.map((s) => [s, { depth: 0, viaAlias: false, viaBroadBarrel: false, rootSeed: s, path: [s] }]),
  );
  const queue = [...seeds];
  const rawHits = new Map();

  while (queue.length > 0) {
    const cur = queue.shift();
    const meta = visited.get(cur);
    if (!meta || meta.depth >= 4) continue;
    const importers = reverseEdges.get(cur);
    if (!importers) continue;
    const curIsBroad = meta.viaBroadBarrel || broadBarrels.has(cur);

    for (const [imp, kind] of importers.entries()) {
      const nextDepth = meta.depth + 1;
      const nextViaAlias = meta.viaAlias || kind === 'alias';
      const nextViaBroad = curIsBroad || broadBarrels.has(imp);
      const nextPath = [...meta.path, imp];

      if (jsTestSet.has(imp)) {
        const prev = rawHits.get(imp);
        if (
          !prev ||
          Number(nextViaAlias) < Number(prev.viaAlias) ||
          (nextViaAlias === prev.viaAlias && nextDepth < prev.depth)
        ) {
          rawHits.set(imp, {
            testFile: imp,
            depth: nextDepth,
            viaAlias: nextViaAlias,
            viaBroadBarrel: nextViaBroad,
            rootSeed: meta.rootSeed,
            hopPath: nextPath,
          });
        }
      } else if (!visited.has(imp) && nextDepth < 4) {
        visited.set(imp, {
          depth: nextDepth,
          viaAlias: nextViaAlias,
          viaBroadBarrel: nextViaBroad,
          rootSeed: meta.rootSeed,
          path: nextPath,
        });
        queue.push(imp);
      }
    }
  }

  // Score test files on edited symbol & facade method call-sites (`.rollback(`, `.transactional(`, etc.)
  const facadeMethodRes = [...facadeMethods].slice(0, 28).map((m) => ({
    name: m,
    re: new RegExp(`\\.${m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\(`),
  }));
  const seedDomainTokens = new Set(
    seeds
      .flatMap((s) => s.toLowerCase().split(/[/.\\_-]+/))
      .filter((tok) => tok.length >= 4 && !/^(?:packages|src|lib|core|index|ts|js|mjs|test|tests)$/.test(tok)),
  );

  const jsBodySigs = [...rawHits.keys()].some((tf) => isOpaqueIssueTestPath(tf))
    ? extractDiffBodySignaturesForSeeds(cwd, seeds, getText)
    : null;

  const scored = [];
  for (const hit of rawHits.values()) {
    const src = getText(hit.testFile) ?? '';
    const slice = src.length > MAX_JS_SCAN_SLICE_CHARS ? src.slice(0, MAX_JS_SCAN_SLICE_CHARS) : src;

    let symbolHits = 0;
    for (const sym of classOrFnSymbols) {
      if (slice.includes(sym)) symbolHits += 1;
    }
    let methodHits = 0;
    for (const { re } of facadeMethodRes) {
      if (re.test(slice)) methodHits += 1;
    }
    const lowerPath = hit.testFile.toLowerCase();
    let domainPathHits = 0;
    for (const tok of seedDomainTokens) {
      if (lowerPath.includes(tok)) domainPathHits += 1;
    }

    const lowerSlice =
      assumptionTokens.length > 0 || incrementalTokens.length > 0 ? slice.toLowerCase() : '';
    let assumptionHits = 0;
    for (const tok of assumptionTokens) {
      if (slice.includes(tok) || lowerPath.includes(tok.toLowerCase())) {
        assumptionHits += 1;
      }
    }
    let incrementalHits = 0;
    for (const tok of incrementalTokens) {
      if (tok.startsWith('stem:')) {
        const stem = tok.slice(5);
        if (lowerPath.includes(stem)) incrementalHits += 2;
        else if (lowerSlice.includes(stem)) incrementalHits += 1;
      } else if (slice.includes(tok) || lowerPath.includes(tok.toLowerCase())) {
        incrementalHits += 2;
      }
    }

    const driver = jsTestDriverTag(hit.testFile, slice);
    const isUnavailableDriver = Boolean(
      unavailableSuiteSet.has(hit.testFile) || (driver && unavailableSet.has(driver)),
    );
    const isExternalDbDriver = Boolean(
      unavailableSuiteSet.has(hit.testFile) ||
        (driver && driver !== 'sqlite' && EXTERNAL_DB_DRIVERS.includes(driver)),
    );
    const isIntegrationPath = isSlowIntegrationPath(hit.testFile);
    const isOpaqueIssue = isOpaqueIssueTestPath(hit.testFile);
    const opaqueBodyScore = isOpaqueIssue && jsBodySigs ? scoreOpaqueIssueBody(slice, jsBodySigs) : 0;
    const previouslyGreenInvalidated = Boolean(
      !isUnavailableDriver &&
        !verifiedTestFiles.has(hit.testFile) &&
        unfilteredSet.has(hit.testFile) &&
        (narrowedSet.has(hit.testFile) || !hit.viaBroadBarrel || methodHits + symbolHits + domainPathHits > 0),
    );

    scored.push({
      ...hit,
      driver,
      isUnavailableDriver,
      isExternalDbDriver,
      isIntegrationPath,
      isOpaqueIssue,
      opaqueBodyScore,
      previouslyGreenInvalidated,
      symbolHits,
      methodHits,
      domainPathHits,
      assumptionHits,
      incrementalHits,
      totalSignalHits: methodHits * 2 + symbolHits + domainPathHits + (opaqueBodyScore >= 12 ? 1 : 0),
      bucket: testSubsystemBucket(hit.testFile),
    });
  }

  // Choose the driver pool before pruning or crediting passed tests. A verified
  // local suite still provides coverage, and Mongo-only hits cannot displace it.
  const local = scored.filter((c) => !c.isExternalDbDriver);
  const available = scored.filter((c) => !c.isUnavailableDriver);
  let filtered = local.length ? local : available.length ? available : scored;
  if (filtered.some((c) => c.viaBroadBarrel && c.totalSignalHits > 0)) {
    filtered = filtered.filter((c) => !c.viaBroadBarrel || c.totalSignalHits > 0);
  }

  const distinctJsBuckets = new Set(filtered.map((c) => c.bucket || '.'));
  const isSharedCoreJs = filtered.length >= 12 && distinctJsBuckets.size >= 3;
  // As in Python, choose the small-edit pool before removing verified tests.
  const fastJs = filtered.filter((c) => !c.isUnavailableDriver && !c.isIntegrationPath);
  if (!isSharedCoreJs && fastJs.length) filtered = fastJs;
  const hasNonOpaqueOrMatchedOpaque = filtered.some(
    (c) => (!c.isOpaqueIssue && (isSharedCoreJs || !c.isIntegrationPath)) || (c.isOpaqueIssue && c.opaqueBodyScore >= 12 && (isSharedCoreJs || !c.isIntegrationPath)),
  );
  if (hasNonOpaqueOrMatchedOpaque) {
    filtered = filtered.filter(
      (c) =>
        !c.isOpaqueIssue ||
        c.opaqueBodyScore >= 12 ||
        c.assumptionHits > 0 ||
        c.incrementalHits > 0 ||
        c.methodHits > 0,
    );
  }

  const candidates = filtered
    .filter((c) => hasUncheckedJs || !verifiedTestFiles.has(c.testFile))
    .map((c) => {
      const isSlow = c.isUnavailableDriver || c.isIntegrationPath;
      const rescuedOpaque = c.isOpaqueIssue && c.opaqueBodyScore >= 12 && (isSharedCoreJs || !isSlow);
      const baseScore = rescuedOpaque ? 1 : c.viaAlias ? 2 : 1;
      return {
        ...c,
        isSlow,
        score: baseScore,
        symbolCallerHits: c.totalSignalHits,
      };
    })
    .sort((a, b) => {
      const slowDiff = Number(a.isSlow) - Number(b.isSlow);
      if (slowDiff !== 0) return slowDiff;
      const invDiff = Number(Boolean(b.previouslyGreenInvalidated)) - Number(Boolean(a.previouslyGreenInvalidated));
      if (invDiff !== 0) return invDiff;
      if (a.score !== b.score) return a.score - b.score;
      if (a.isOpaqueIssue && b.isOpaqueIssue && b.opaqueBodyScore !== a.opaqueBodyScore) {
        return b.opaqueBodyScore - a.opaqueBodyScore;
      }
      if (a.symbolCallerHits !== b.symbolCallerHits) return b.symbolCallerHits - a.symbolCallerHits;
      if (a.depth !== b.depth) return a.depth - b.depth;
      return a.testFile.localeCompare(b.testFile);
    });

  const invalidatedPriorModules = candidates
    .filter((c) => c.previouslyGreenInvalidated)
    .map((c) => c.testFile);

  const { selected, evicted } = selectSubsystemDiverseCandidates(
    candidates,
    {
      maxFast: maxFastResults,
      maxSlow: maxSlowResults,
      isSharedCore: isSharedCoreJs,
      seeds,
      searchHitPaths,
      previouslyPassedTestFiles,
    },
  );

  return {
    seeds,
    totalJsSources: jsSources.length,
    totalJsTests: jsTests.length,
    scannedFilesCount: orderedScan.length,
    modifiedSymbols: classOrFnSymbols,
    modifiedMethods: [...facadeMethods],
    isSharedCore: isSharedCoreJs,
    invalidatedPriorModules,
    candidates,
    selected: selected.map((c) => c.testFile),
    evictedByCap: evicted.map((c) => c.testFile),
  };
}

export function explainRothermelVerifyGate({
  cwd,
  editedSinceCheck,
  lastCheckedContent,
  allEditedSources,
  verifiedTestFiles,
  previouslyPassedTestFiles = new Set(),
  unfilteredPassedTestFiles = new Set(),
  narrowedModules = new Set(),
  priorHoldContent = null,
  unavailableDrivers = new Set(),
  unavailableSuites = new Set(),
  searchHitPaths = new Set(),
}) {
  if (!cwd) {
    return { reason: null, invalidatedPriorModules: [], selectedJs: [], selectedPy: [], staticIssues: [] };
  }

  const uncheckedSemantic = [...editedSinceCheck]
    .filter(rel => sourceChangedSinceCheck(cwd, rel, lastCheckedContent.get(rel)))
    .sort();

  const allModifiedNonTest = [...allEditedSources].filter(
    (rel) => SOURCE_EXTS.has(extname(rel).toLowerCase()) && !isTestFilePath(rel),
  );
  if (uncheckedSemantic.length === 0 && allModifiedNonTest.every(rel =>
    verifiedTestFiles.has(rel.endsWith('.py') ? '__PYTHON_FULL__' : '__FULL__'))) {
    return { reason: null, invalidatedPriorModules: [], selectedJs: [], selectedPy: [], staticIssues: [] };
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

  // Relative ESM named-import static pre-screen
  const edges = [];
  for (const [p, src] of jsFiles.entries()) {
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of code.matchAll(LOCAL_FROM)) {
      const target = resolveRelJs(p, m[2].trim(), fileSet);
      if (!target) continue;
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

  const jsSelection = explainAffectedJsTestSelection({
    cwd,
    uncheckedJs: uncheckedSemantic,
    allModifiedJs: allModifiedNonTest,
    verifiedTestFiles,
    previouslyPassedTestFiles,
    unfilteredPassedTestFiles,
    narrowedModules,
    priorHoldContent,
    unavailableDrivers,
    unavailableSuites,
    searchHitPaths,
    maxFastResults: 8,
    maxSlowResults: 5,
  });
  const unrunJsAffected = jsSelection.selected;

  const pySelection = explainAffectedPythonTestSelection({
    cwd,
    uncheckedPy: uncheckedSemantic.filter((rel) => rel.endsWith('.py')),
    allModifiedPy: allModifiedNonTest.filter((rel) => rel.endsWith('.py')),
    verifiedTestFiles,
    previouslyPassedTestFiles,
    unfilteredPassedTestFiles,
    narrowedModules,
    unavailableSuites,
    searchHitPaths,
    maxFastResults: 8,
    maxSlowResults: 5,
  });
  const unrunPyAffected = pySelection.selected;

  const invalidatedPriorModules = [
    ...new Set([...(jsSelection.invalidatedPriorModules ?? []), ...(pySelection.invalidatedPriorModules ?? [])]),
  ];

  // Stay silent unless static pre-screen caught a real syntax/import error OR a concrete
  // reverse-imported downstream test file remains unrun after semantic edits.
  if (staticIssues.length === 0 && unrunJsAffected.length === 0 && unrunPyAffected.length === 0) {
    return {
      reason: null,
      invalidatedPriorModules: [],
      selectedJs: [],
      selectedPy: [],
      staticIssues: [],
    };
  }

  const lines = ['[Rothermel post-edit verification]'];
  if (staticIssues.length > 0) {
    lines.push('Static pre-screen caught error(s) in your unchecked edits:');
    for (const issue of staticIssues.slice(0, 4)) lines.push(`  - ${issue}`);
  }
  if (uncheckedSemantic.length > 0) {
    lines.push(`Semantically modified source file(s) not checked since last edit: ${uncheckedSemantic.slice(0, 5).join(', ')}`);
  }
  if (invalidatedPriorModules.length > 0) {
    lines.push(
      `Previously passing full test module(s) were invalidated by later source edits and cannot be replaced by a narrow name filter — rerun the full module(s): ${invalidatedPriorModules.slice(0, 4).join(' ')}`,
    );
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
  return {
    reason: lines.join('\n'),
    invalidatedPriorModules,
    selectedJs: unrunJsAffected,
    selectedPy: unrunPyAffected,
    staticIssues,
  };
}

export function evaluateRothermelVerifyGate(options) {
  return explainRothermelVerifyGate(options ?? {}).reason;
}

const SELECTION_SOURCE_EXTS = new Set([
  ...SOURCE_EXTS,
  '.java', '.kt', '.cs', '.rb', '.php', '.swift', '.c', '.h', '.cc', '.cpp', '.hpp',
]);
const MAX_SNAPSHOT_FILE_BYTES = 2 * 1024 * 1024;
const MAX_NORMALIZED_JS_BYTES = 512 * 1024;

function readGitHeadFingerprint(cwd, normRel) {
  if (!cwd || !normRel) return null;
  try {
    const headText = execFileSync('git', ['show', `HEAD:${normRel}`], {
      cwd,
      encoding: 'utf8',
      timeout: 800,
      maxBuffer: MAX_SNAPSHOT_FILE_BYTES,
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    return computeFingerprintFromText(normRel, headText);
  } catch {
    return null;
  }
}

function computeFingerprintFromText(normRel, text) {
  if (typeof text !== 'string' || text.includes('\u0000')) return null;
  if (/\.[cm]?[jt]sx?$/i.test(normRel) && Buffer.byteLength(text, 'utf8') <= MAX_NORMALIZED_JS_BYTES) {
    const normalized = normalizeExecutableJs(text);
    return `js:${createHash('sha256').update(normalized).digest('hex')}`;
  }
  const normalized = text.replace(/\r\n/g, '\n');
  return `raw:${createHash('sha256').update(normalized).digest('hex')}`;
}

function computeSelectionSourceFingerprint(cwd, relPath) {
  const normRel = String(relPath ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
  if (!cwd || !normRel || isTestFilePath(normRel)) return null;
  if (!SELECTION_SOURCE_EXTS.has(extname(normRel).toLowerCase())) return null;
  const res = resolveInsideCheckout(cwd, normRel);
  if (!res.ok) return null;
  try {
    const st = lstatSync(res.absPath, { throwIfNoEntry: false });
    if (!st || !st.isFile()) return null;
    if (st.size > MAX_SNAPSHOT_FILE_BYTES) {
      return `stat:${st.size}:${Math.trunc(st.mtimeMs)}`;
    }
    const text = readFileSync(res.absPath, 'utf8');
    if (text.includes('\u0000')) return `stat:${st.size}:${Math.trunc(st.mtimeMs)}`;
    return computeFingerprintFromText(normRel, text);
  } catch {
    return null;
  }
}

function stripHeredocBodies(command) {
  const lines = String(command ?? '').split(/\r?\n/);
  if (lines.length <= 1) return String(command ?? '');
  const out = [];
  let delim = null;
  let stripTabs = false;
  for (const line of lines) {
    if (delim !== null) {
      const check = stripTabs ? line.replace(/^\t+/, '').trim() : line.trim();
      if (check === delim) {
        delim = null;
        stripTabs = false;
      }
      continue;
    }
    const m = /<<(-?)\s*(?:(['"])([A-Za-z_][A-Za-z0-9_]*)\2|([A-Za-z_][A-Za-z0-9_]*))/.exec(line);
    if (m) {
      stripTabs = m[1] === '-';
      delim = m[3] || m[4];
      const before = line.slice(0, m.index).trim();
      if (before) out.push(before);
      continue;
    }
    out.push(line);
  }
  return out.join('\n');
}

function splitTopLevelShellClauses(command) {
  const s = stripHeredocBodies(command);
  const clauses = [];
  let start = 0;
  let quote = null;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (quote) {
      if (ch === '\\' && quote !== "'" && i + 1 < s.length) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === '\n' || ch === ';') {
      const piece = s.slice(start, i).trim();
      if (piece) clauses.push(piece);
      start = i + 1;
      continue;
    }
    if (ch === '&' && s[i + 1] === '&') {
      const piece = s.slice(start, i).trim();
      if (piece) clauses.push(piece);
      i += 1;
      start = i + 1;
    }
  }
  const tail = s.slice(start).trim();
  if (tail) clauses.push(tail);
  return clauses;
}

function tokenizeSimpleShellClause(clause) {
  const tokens = [];
  let cur = '';
  let quote = null;
  let hasToken = false;
  for (let i = 0; i < clause.length; i += 1) {
    const ch = clause[i];
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < clause.length) {
        const nxt = clause[i + 1];
        if (nxt === '"' || nxt === '\\' || nxt === '$' || nxt === '`') {
          cur += nxt;
          i += 1;
          continue;
        }
      }
      if (ch === quote) {
        quote = null;
        continue;
      }
      cur += ch;
      hasToken = true;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
      continue;
    }
    if (ch === '\\' && i + 1 < clause.length) {
      cur += clause[i + 1];
      hasToken = true;
      i += 1;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(cur);
        cur = '';
        hasToken = false;
      }
      continue;
    }
    cur += ch;
    hasToken = true;
  }
  if (quote) return null;
  if (hasToken) tokens.push(cur);
  return tokens;
}

const NODE_RUNTIME_VALUE_FLAGS = new Set([
  '-r', '--require', '--import', '--loader', '--experimental-loader', '--env-file', '-C', '--conditions',
]);

function selectionTestInvocation(tokens) {
  let i = 0;
  while (i < tokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i])) i += 1;
  while (i < tokens.length) {
    const base = posix.basename(tokens[i] ?? '');
    if (base === 'env') {
      i += 1;
      while (i < tokens.length) {
        if (tokens[i] === '-i' || tokens[i] === '--ignore-environment') i += 1;
        else if ((tokens[i] === '-u' || tokens[i] === '--unset') && i + 1 < tokens.length) i += 2;
        else if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i])) i += 1;
        else break;
      }
      continue;
    }
    if (base === 'timeout' || base === 'gtimeout') {
      i += 1;
      while (i < tokens.length && tokens[i].startsWith('-')) {
        if ((tokens[i] === '-k' || tokens[i] === '-s') && i + 1 < tokens.length) i += 2;
        else i += 1;
      }
      if (i < tokens.length && /^\d+(?:\.\d+)?[smhd]?$/i.test(tokens[i])) i += 1;
      continue;
    }
    break;
  }
  if (i >= tokens.length) return null;

  const firstBase = posix.basename(tokens[i]);
  if (firstBase === 'node') {
    const rest = tokens.slice(i + 1);
    if (rest.includes('--test')) {
      return { runner: 'node', args: rest, displayTokens: tokens.slice(i) };
    }
    let j = i + 1;
    while (j < tokens.length) {
      const tok = tokens[j];
      if (tok === '-e' || tok === '--eval' || tok === '-p' || tok === '--print' || tok === '--check' || tok === '-c') {
        return null;
      }
      if (NODE_RUNTIME_VALUE_FLAGS.has(tok)) {
        j += 2;
        continue;
      }
      if (tok.startsWith('-')) {
        j += 1;
        continue;
      }
      break;
    }
    if (j < tokens.length) {
      const scriptBase = posix.basename(tokens[j]);
      const runnerMatch = /^(jest|vitest|mocha)(?:\.[cm]?js)?$/i.exec(scriptBase);
      if (runnerMatch) {
        return {
          runner: runnerMatch[1].toLowerCase(),
          args: tokens.slice(j + 1),
          displayTokens: tokens.slice(i),
        };
      }
    }
    return null;
  }

  const inv = testInvocation(tokens, i);
  if (!inv) return null;
  return {
    runner: inv.tool,
    args: inv.args,
    displayTokens: tokens.slice(i),
  };
}

function normalizeSuiteTarget(raw, directory = '') {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/^<rootDir>\//i, '')
    .replaceAll('\\', '/')
    .replace(/^\.\//, '')
    .replace(/\/+$/, '');
  if (!cleaned) return null;
  if (!directory) return cleaned;
  return posix.join(directory, cleaned).replace(/^\.\//, '');
}

function unwrapOuterGroup(expr) {
  let s = String(expr ?? '').trim();
  while (s.length >= 2) {
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
      s = s.slice(1, -1).trim();
      continue;
    }
    if (s.startsWith('^')) s = s.slice(1);
    if (s.endsWith('$') && !s.endsWith('\\$')) s = s.slice(0, -1);
    if (s.startsWith('(') && s.endsWith(')')) {
      let depth = 0;
      let wrapsAll = true;
      for (let i = 0; i < s.length; i += 1) {
        if (s[i] === '\\') {
          i += 1;
          continue;
        }
        if (s[i] === '(') depth += 1;
        else if (s[i] === ')') {
          depth -= 1;
          if (depth === 0 && i < s.length - 1) {
            wrapsAll = false;
            break;
          }
        }
      }
      if (wrapsAll && depth === 0) {
        s = s.slice(1, -1);
        if (s.startsWith('?:')) s = s.slice(2);
        s = s.trim();
        continue;
      }
    }
    break;
  }
  return s;
}

function splitSelectorTerms(filterExpr, runner) {
  if (!filterExpr || !String(filterExpr).trim()) {
    return { terms: [], isExclusionOnly: false };
  }
  const inner = unwrapOuterGroup(filterExpr);
  if (!inner) return { terms: [], isExclusionOnly: false };

  if (runner === 'pytest' || runner === 'unittest') {
    if (/^not\s+[A-Za-z0-9_]+(?:\s+and\s+not\s+[A-Za-z0-9_]+)*$/i.test(inner)) {
      return { terms: [], isExclusionOnly: true };
    }
    const parts = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < inner.length; i += 1) {
      if (inner[i] === '(') depth += 1;
      else if (inner[i] === ')') depth = Math.max(0, depth - 1);
      else if (depth === 0 && /^\s+or\s+/i.test(inner.slice(i))) {
        const m = /^\s+or\s+/i.exec(inner.slice(i))[0];
        const piece = unwrapOuterGroup(inner.slice(start, i)).toLowerCase();
        if (piece) parts.push(piece);
        i += m.length - 1;
        start = i + 1;
      }
    }
    const last = unwrapOuterGroup(inner.slice(start)).toLowerCase();
    if (last) parts.push(last);
    return { terms: [...new Set(parts)], isExclusionOnly: false };
  }

  const parts = [];
  let depth = 0;
  let bracket = 0;
  let start = 0;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (bracket > 0) {
      if (ch === ']') bracket = 0;
      continue;
    }
    if (ch === '[') {
      bracket = 1;
      continue;
    }
    if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === '|' && depth === 0) {
      const piece = unwrapOuterGroup(inner.slice(start, i)).toLowerCase();
      if (piece) parts.push(piece);
      start = i + 1;
    }
  }
  const last = unwrapOuterGroup(inner.slice(start)).toLowerCase();
  if (last) parts.push(last);
  return { terms: [...new Set(parts)], isExclusionOnly: false };
}

const JEST_VALUE_OPTIONS = new Set([
  '-c', '--config', '--maxWorkers', '-w', '--reporter', '--reporters', '--selectProjects',
  '--shard', '--testSequencer', '--testEnvironment', '--env', '--testTimeout', '--roots',
]);
const MOCHA_VALUE_OPTIONS = new Set([
  '-R', '--reporter', '-O', '--reporter-option', '--reporter-options', '-t', '--timeout',
  '-s', '--slow', '-r', '--require', '--config', '--package', '--extension', '--file', '--ignore',
]);

function extractRunnerTargetsAndFilters(runner, args, directory = '') {
  const suiteTargets = [];
  const filterExprs = [];
  let hasFilter = false;

  const readOptVal = (arg, idx, names) => {
    for (const name of names) {
      if (arg === name && idx + 1 < args.length) return { val: args[idx + 1], consumed: 1 };
      if (arg.startsWith(`${name}=`)) return { val: arg.slice(name.length + 1), consumed: 0 };
    }
    return null;
  };

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--') continue;

    if (runner === 'jest' || runner === 'vitest' || runner === 'node' || runner === 'mocha') {
      const matchTarget = readOptVal(arg, i, ['--testMatch', '--testPathPattern', '--testPathPatterns']);
      if (matchTarget) {
        i += matchTarget.consumed;
        const norm = normalizeSuiteTarget(matchTarget.val, directory);
        if (norm) suiteTargets.push(norm);
        continue;
      }
      const nameFilter = readOptVal(
        arg,
        i,
        runner === 'mocha'
          ? ['-g', '--grep', '-f', '--fgrep']
          : ['--testNamePattern', '-t', '--test-name-pattern', '--grep'],
      );
      if (nameFilter) {
        i += nameFilter.consumed;
        hasFilter = true;
        if (nameFilter.val) filterExprs.push(nameFilter.val);
        continue;
      }
      const ignoreOpt = readOptVal(arg, i, ['--testPathIgnorePatterns', '--test-skip-pattern']);
      if (ignoreOpt) {
        i += ignoreOpt.consumed;
        continue;
      }
      if (
        (runner === 'jest' && JEST_VALUE_OPTIONS.has(arg)) ||
        (runner === 'vitest' && VITEST_VALUE_OPTIONS.has(arg)) ||
        (runner === 'node' && NODE_VALUE_OPTIONS.has(arg)) ||
        (runner === 'mocha' && MOCHA_VALUE_OPTIONS.has(arg))
      ) {
        i += 1;
        continue;
      }
      if (arg.startsWith('-') || (runner === 'vitest' && i === 0 && arg === 'run')) continue;
      const norm = normalizeSuiteTarget(arg, directory);
      if (norm) suiteTargets.push(norm);
      continue;
    }

    if (runner === 'pytest' || runner === 'unittest') {
      const kFilter = readOptVal(arg, i, ['-k']);
      if (kFilter) {
        i += kFilter.consumed;
        hasFilter = true;
        if (kFilter.val) filterExprs.push(kFilter.val);
        continue;
      }
      const mFilter = readOptVal(arg, i, ['-m']);
      if (mFilter) {
        i += mFilter.consumed;
        hasFilter = true;
        if (mFilter.val) filterExprs.push(`marker:${mFilter.val}`);
        continue;
      }
      const ignoreOpt = readOptVal(arg, i, ['--ignore', '--ignore-glob', '--deselect']);
      if (ignoreOpt) {
        i += ignoreOpt.consumed;
        continue;
      }
      if (runner === 'pytest' && PYTEST_VALUE_OPTIONS.has(arg)) {
        i += 1;
        continue;
      }
      if (arg.startsWith('-')) continue;
      if (runner === 'pytest' && arg.includes('::')) {
        const [filePart, ...nodeParts] = arg.split('::');
        const norm = normalizeSuiteTarget(filePart, directory);
        if (norm) suiteTargets.push(norm);
        hasFilter = true;
        if (nodeParts.length > 0) filterExprs.push(nodeParts.join('::'));
      } else {
        const norm = normalizeSuiteTarget(arg, directory);
        if (norm) suiteTargets.push(norm);
      }
      continue;
    }

    if (runner === 'go') {
      const runFilter = readOptVal(arg, i, ['-run', '--run']);
      if (runFilter) {
        i += runFilter.consumed;
        hasFilter = true;
        if (runFilter.val) filterExprs.push(runFilter.val);
        continue;
      }
      if ((arg === '-timeout' || arg === '-count' || arg === '-p' || arg === '-tags') && i + 1 < args.length) {
        i += 1;
        continue;
      }
      if (arg.startsWith('-')) continue;
      const norm = normalizeSuiteTarget(arg, directory);
      if (norm) suiteTargets.push(norm);
      continue;
    }

    if (runner === 'cargo') {
      const pkgOrTest = readOptVal(arg, i, ['--test', '-p', '--package']);
      if (pkgOrTest) {
        i += pkgOrTest.consumed;
        const norm = normalizeSuiteTarget(pkgOrTest.val, '');
        if (norm) suiteTargets.push(norm);
        continue;
      }
      if (arg.startsWith('-')) continue;
      hasFilter = true;
      filterExprs.push(arg);
      continue;
    }

    if (runner === 'mix') {
      const onlyOpt = readOptVal(arg, i, ['--only', '--include']);
      if (onlyOpt) {
        i += onlyOpt.consumed;
        hasFilter = true;
        if (onlyOpt.val) filterExprs.push(onlyOpt.val);
        continue;
      }
      if (arg.startsWith('-')) continue;
      const lineMatch = /^(.+?):(\d+)$/.exec(arg);
      if (lineMatch) {
        const norm = normalizeSuiteTarget(lineMatch[1], directory);
        if (norm) suiteTargets.push(norm);
        hasFilter = true;
        filterExprs.push(`:${lineMatch[2]}`);
      } else {
        const norm = normalizeSuiteTarget(arg, directory);
        if (norm) suiteTargets.push(norm);
      }
    }
  }

  const filterExpr = filterExprs.length > 0 ? filterExprs.join('|') : null;
  const { terms, isExclusionOnly } = splitSelectorTerms(filterExpr, runner);
  return {
    suiteTargets: suiteTargets.length > 0 ? [...new Set(suiteTargets)] : ['*'],
    hasFilter,
    isExclusionOnlyFilter: isExclusionOnly,
    filterExpr,
    selectorTerms: terms,
  };
}

function parsePassedCountsFromOutput(outputText) {
  const clean = String(outputText ?? '').replace(/\x1b\[[0-9;]*m/g, '');
  const lines = clean.split(/\r?\n/);
  const counts = [];
  const hasUnittestOk = lines.some((l) => /^OK(?: \([^)]*\))?$/.test(l.trim()));
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.length > 512) continue;
    // Jest prints "Tests:" and Vitest prints "Tests" without a colon.
    let m = /^Tests:?\s+(?:[^|\n]*?,\s*)?(\d+)\s+passed\b/i.exec(line);
    if (m) {
      counts.push(Number(m[1]));
      continue;
    }
    m = /^=+\s*(?:[^=\n]*?\b)?(\d+)\s+passed\b/i.exec(line) || /^(\d+)\s+passed(?:,\s*\d+\s+\w+)*\s+in\s+[\d.]+s\b/i.exec(line);
    if (m) {
      counts.push(Number(m[1]));
      continue;
    }
    m = /^[#ℹ]\s*pass\s+(\d+)\s*$/i.exec(line);
    if (m) {
      counts.push(Number(m[1]));
      continue;
    }
    m = /^(\d+)\s+passing\s*\(/i.exec(line);
    if (m) {
      counts.push(Number(m[1]));
      continue;
    }
    m = /^test result:\s+ok\.\s+(\d+)\s+passed;\s+0\s+failed\b/i.exec(line);
    if (m) {
      counts.push(Number(m[1]));
      continue;
    }
    m = /^(\d+)\s+tests?,\s+0\s+failures\b/i.exec(line);
    if (m) {
      counts.push(Number(m[1]));
      continue;
    }
    if (hasUnittestOk) {
      m = /^Ran\s+(\d+)\s+tests?\s+in\s+[\d.]+s$/i.exec(line);
      if (m) counts.push(Number(m[1]));
    }
  }
  return counts;
}

function formatDisplayCommand(tokens) {
  const rendered = tokens
    .map((t) => (/[\s|()'"<>]/.test(t) ? `"${t.replaceAll('"', '\\"')}"` : t))
    .join(' ');
  return rendered.length <= 280 ? rendered : `${rendered.slice(0, 277)}...`;
}

/**
 * Parse passing targeted test runner selections from a shell command and its captured output.
 * Piped `| tail -N` commands are accepted ONLY when `summaryVerifiedPass` or `readTestSummary`
 * confirms an explicit passing runner summary in `outputText`.
 */
export function parsePassingTestSelections(
  command,
  outputText = '',
  cwd = null,
  { summaryVerifiedPass = null } = {},
) {
  const rawCmd = String(command ?? '').trim();
  if (!rawCmd) return [];
  const cleanOut = String(outputText ?? '').replace(/\x1b\[[0-9;]*m/g, '');
  const outLines = cleanOut.split(/\r?\n/);
  const explicitSummary = readTestSummary(outLines);
  if (explicitSummary === false) return [];
  const verifiedSummary = summaryVerifiedPass === true || explicitSummary === true;

  const clauses = splitTopLevelShellClauses(rawCmd);
  let directory = '';
  const parsedInvocations = [];

  for (const rawClause of clauses) {
    let clause = rawClause.trim();
    if (!clause) continue;

    if (clause.includes('|')) {
      // Quoted selector alternatives belong to the runner, not the shell.
      const parts = splitShellCommand(clause)?.commands;
      if (!parts?.length) continue;
      if (parts.length > 1) {
        if (parts.length !== 2 || parts[0].operator !== '|' || !verifiedSummary ||
            !/^tail(?:\s+-(?:n\s*)?\d+)?$/.test(parts[1].text)) continue;
        clause = parts[0].text;
      }
    }
    clause = clause.replace(/(?:\s+(?:2>&1|>[/A-Za-z0-9_.-]+))+\s*$/, '').trim();
    if (!clause) continue;

    const tokens = tokenizeSimpleShellClause(clause);
    if (!tokens || tokens.length === 0) continue;

    if (tokens[0] === 'cd' && tokens.length === 2) {
      const dirArg = tokens[1].replaceAll('\\', '/');
      if (cwd && posix.isAbsolute(dirArg) && dirArg === cwd) directory = '';
      else if (!dirArg.startsWith('/') && !dirArg.startsWith('~') && !dirArg.split('/').includes('..')) {
        const next = posix.join(directory, dirArg);
        directory = next === '.' || next === './' ? '' : next;
      }
      continue;
    }

    const inv = selectionTestInvocation(tokens);
    if (!inv) continue;
    const extracted = extractRunnerTargetsAndFilters(inv.runner, inv.args, directory);
    parsedInvocations.push({
      runner: inv.runner,
      displayCommand: formatDisplayCommand(inv.displayTokens),
      ...extracted,
    });
  }

  if (parsedInvocations.length === 0) return [];
  const counts = parsePassedCountsFromOutput(cleanOut);
  return parsedInvocations.map((sel, idx) => {
    let passedCount = null;
    if (counts.length === parsedInvocations.length) passedCount = counts[idx];
    else if (parsedInvocations.length === 1 && counts.length > 0) passedCount = counts.at(-1);
    else if (idx === parsedInvocations.length - 1 && counts.length > 0) passedCount = counts.at(-1);
    return {
      ...sel,
      passedCount,
    };
  });
}

function isTermCovered(oldTerm, newTerms) {
  return newTerms.some((newT) => oldTerm === newT || oldTerm.includes(newT));
}

function coversPriorSelection(prior, candidate) {
  if (!candidate.hasFilter || candidate.isExclusionOnlyFilter) return true;
  if (prior.hasFilter && !prior.isExclusionOnlyFilter && prior.selectorTerms.length > 0) {
    const allTermsCovered = prior.selectorTerms.every((oldT) => isTermCovered(oldT, candidate.selectorTerms));
    const countCompatible =
      prior.passedCount == null ||
      candidate.passedCount == null ||
      prior.passedCount < 30 ||
      candidate.passedCount >= prior.passedCount * 0.6;
    if (allTermsCovered && countCompatible) return true;
  }
  if (
    candidate.suiteTargets.length === 1 &&
    prior.passedCount != null &&
    prior.passedCount >= 30 &&
    candidate.passedCount != null &&
    candidate.passedCount >= prior.passedCount * 0.8
  ) {
    return true;
  }
  return false;
}

function isBroadRetainableSelection(sel) {
  return (sel.passedCount !== null && sel.passedCount >= 30) || sel.selectorTerms.length >= 4;
}

function builderExplainsUncoveredSelection(entry, _summary = '', notes = '') {
  const noteText = typeof notes === 'string' ? notes.trim() : '';
  if (!noteText) return false;
  const mentionsTestScope =
    /\b(?:tests?|suites?|cases?|selection|selector|testNamePattern|rerun|re-run|uncovered)\b/i.test(
      noteText,
    );
  if (!mentionsTestScope) return false;
  const hasRationale =
    /\b(?:unaffected|does not affect|do not affect|cannot affect|unrelated|not applicable|excluded because|skipped because|not rerun)\b/i.test(
      noteText,
    );
  if (!hasRationale) return false;
  const lower = noteText.toLowerCase();
  const dropped = entry.latestNarrowRun?.droppedTerms ?? entry.selectorTerms ?? [];
  if (dropped.some((term) => term.length >= 3 && lower.includes(term))) return true;
  const targetBase = posix.basename(entry.target || '').toLowerCase();
  if (targetBase && targetBase !== '*' && lower.includes(targetBase)) return true;
  return /\b(?:broader selection|uncovered cases|dropped selector)\b/i.test(noteText);
}

function isMaterialSelectionDrop(entry, narrowRun) {
  if (!narrowRun) return false;
  if ((narrowRun.droppedTerms?.length ?? 0) >= 3) return true;
  if (
    entry.passedCount != null &&
    entry.passedCount >= 30 &&
    narrowRun.passedCount != null &&
    narrowRun.passedCount < entry.passedCount * 0.4
  ) {
    return true;
  }
  return entry.passedCount == null && (narrowRun.droppedTerms?.length ?? 0) >= 2;
}

/**
 * Track broader passing test selections across edits to shared production files so a repair
 * that narrows its selector on shared code retains the earlier broader selection until an
 * equivalent run covers it or the builder explicitly explains the uncovered cases.
 */
export function createPassingSelectionRetentionTracker() {
  const retainedByKey = new Map();
  const heldSignatures = new Set();

  function refreshInvalidatingEdits(cwd) {
    if (!cwd) return;
    for (const entry of retainedByKey.values()) {
      for (const [rel, prevFp] of entry.sourceFingerprints.entries()) {
        const curFp = computeSelectionSourceFingerprint(cwd, rel);
        if (curFp && curFp !== prevFp) {
          entry.invalidatingEdits.add(rel);
        } else if (curFp && curFp === prevFp) {
          entry.invalidatingEdits.delete(rel);
        }
      }
      if (entry.invalidatingEdits.size === 0) {
        entry.latestNarrowRun = null;
        entry.maxPassedCountSinceInvalidation = 0;
      }
    }
  }

  function snapshotEditedSources(cwd, editedSources) {
    const map = new Map();
    for (const raw of editedSources ?? []) {
      const rel = String(raw ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
      const fp = computeSelectionSourceFingerprint(cwd, rel);
      if (fp) map.set(rel, fp);
    }
    return map;
  }

  function collectPendingCandidates(cwd, summary = '', notes = '') {
    refreshInvalidatingEdits(cwd);
    const out = [];
    for (const entry of retainedByKey.values()) {
      if (entry.invalidatingEdits.size === 0) continue;
      const narrowedOnSameTarget = isMaterialSelectionDrop(entry, entry.latestNarrowRun);
      const unverifiedLargeSelection =
        (entry.passedCount ?? 0) >= 100 && entry.maxPassedCountSinceInvalidation < 50;
      if (!narrowedOnSameTarget && !unverifiedLargeSelection) continue;

      const edits = [...entry.invalidatingEdits].sort();
      // A multi-file run has one entry per target but needs only one reminder.
      const holdSignature = JSON.stringify([
        entry.runner,
        entry.suiteTargets,
        entry.filterExpr ?? '',
        edits,
      ]);
      if (heldSignatures.has(holdSignature)) continue;
      if (builderExplainsUncoveredSelection(entry, summary, notes)) {
        heldSignatures.add(holdSignature);
        continue;
      }
      out.push({ entry, edits, holdSignature });
    }
    out.sort((a, b) => (b.entry.passedCount ?? 0) - (a.entry.passedCount ?? 0));
    return out;
  }

  return {
    reset() {
      retainedByKey.clear();
      heldSignatures.clear();
    },

    observeSourcesEdited({ cwd, pathVal = null, prevContent = null, editedPaths = [] } = {}) {
      if (retainedByKey.size > 0) {
        const candidates = new Set(editedPaths ?? []);
        if (pathVal) candidates.add(pathVal);
        for (const raw of candidates) {
          const normRel = String(raw ?? '').replaceAll('\\', '/').replace(/^\.\//, '');
          if (!normRel || isTestFilePath(normRel) || !SELECTION_SOURCE_EXTS.has(extname(normRel).toLowerCase())) {
            continue;
          }
          const needsBaseline = [...retainedByKey.values()].some((e) => !e.sourceFingerprints.has(normRel));
          if (!needsBaseline) continue;
          const prevFp =
            (raw === pathVal && typeof prevContent === 'string'
              ? computeFingerprintFromText(normRel, prevContent)
              : null) ?? readGitHeadFingerprint(cwd, normRel);
          if (prevFp) {
            for (const entry of retainedByKey.values()) {
              if (!entry.sourceFingerprints.has(normRel)) {
                entry.sourceFingerprints.set(normRel, prevFp);
              }
            }
          }
        }
      }
      refreshInvalidatingEdits(cwd);
    },

    observePassingCommand({
      cwd,
      command,
      outputText = '',
      editedSources = [],
      summaryVerifiedPass = null,
      turn = 0,
    }) {
      if (!cwd) return;
      refreshInvalidatingEdits(cwd);
      const selections = parsePassingTestSelections(command, outputText, cwd, { summaryVerifiedPass });
      if (selections.length === 0) return;

      const sourceSnaps = snapshotEditedSources(cwd, editedSources);

      for (const sel of selections) {
        if (sel.passedCount != null) {
          for (const entry of retainedByKey.values()) {
            if (entry.invalidatingEdits.size > 0) {
              entry.maxPassedCountSinceInvalidation = Math.max(
                entry.maxPassedCountSinceInvalidation,
                sel.passedCount,
              );
            }
          }
        }

        if (sel.suiteTargets.length === 1 && sel.suiteTargets[0] === '*' && (!sel.hasFilter || sel.isExclusionOnlyFilter)) {
          for (const entry of retainedByKey.values()) {
            if (entry.runner !== sel.runner) continue;
            for (const [rel, fp] of sourceSnaps.entries()) entry.sourceFingerprints.set(rel, fp);
            entry.invalidatingEdits.clear();
            entry.latestNarrowRun = null;
            entry.maxPassedCountSinceInvalidation = 0;
          }
          // Full runs cover existing selections without requiring a full rerun.
          continue;
        }

        for (const target of sel.suiteTargets) {
          const key = `${sel.runner}::${target}`;
          const existing = retainedByKey.get(key);

          if (existing) {
            if (coversPriorSelection(existing, sel)) {
              const mergedFingerprints = new Map(existing.sourceFingerprints);
              for (const [rel, fp] of sourceSnaps.entries()) mergedFingerprints.set(rel, fp);
              const keepBroaderMeta =
                isBroadRetainableSelection(sel) &&
                ((sel.passedCount ?? 0) >= (existing.passedCount ?? 0) || !sel.hasFilter);
              retainedByKey.set(key, {
                ...(keepBroaderMeta
                  ? {
                      runner: sel.runner,
                      target,
                      suiteTargets: sel.suiteTargets,
                      displayCommand: sel.displayCommand,
                      hasFilter: sel.hasFilter,
                      isExclusionOnlyFilter: sel.isExclusionOnlyFilter,
                      filterExpr: sel.filterExpr,
                      selectorTerms: sel.selectorTerms,
                      passedCount: sel.passedCount ?? existing.passedCount,
                      recordedTurn: turn,
                    }
                  : existing),
                sourceFingerprints: mergedFingerprints,
                invalidatingEdits: new Set(),
                latestNarrowRun: null,
                maxPassedCountSinceInvalidation: 0,
              });
              continue;
            }

            if (existing.invalidatingEdits.size > 0) {
              const droppedTerms = existing.selectorTerms.filter(
                (oldT) => !isTermCovered(oldT, sel.selectorTerms),
              );
              existing.latestNarrowRun = {
                displayCommand: sel.displayCommand,
                filterExpr: sel.filterExpr,
                selectorTerms: sel.selectorTerms,
                passedCount: sel.passedCount,
                droppedTerms,
                turn,
              };
            }
            continue;
          }

          if (sourceSnaps.size > 0 && isBroadRetainableSelection(sel)) {
            retainedByKey.set(key, {
              runner: sel.runner,
              target,
              suiteTargets: sel.suiteTargets,
              displayCommand: sel.displayCommand,
              hasFilter: sel.hasFilter,
              isExclusionOnlyFilter: sel.isExclusionOnlyFilter,
              filterExpr: sel.filterExpr,
              selectorTerms: sel.selectorTerms,
              passedCount: sel.passedCount,
              recordedTurn: turn,
              sourceFingerprints: new Map(sourceSnaps),
              invalidatingEdits: new Set(),
              latestNarrowRun: null,
              maxPassedCountSinceInvalidation: 0,
            });
          }
        }
      }
    },

    hasPendingHoldCandidate({ cwd, summary = '', notes = '' } = {}) {
      return collectPendingCandidates(cwd, summary, notes).length > 0;
    },

    evaluateFinishHold({ cwd, summary = '', notes = '' } = {}) {
      const candidates = collectPendingCandidates(cwd, summary, notes);
      if (candidates.length === 0) return null;
      const top = candidates[0];
      const { entry, edits, holdSignature } = top;
      const priorCountPart = entry.passedCount != null ? ` (${entry.passedCount} passed)` : '';
      const lines = [
        '[Rothermel post-edit verification]',
        `Previously passing broader test selection went stale after edits to shared production file(s): ${edits.slice(0, 5).join(', ')}.`,
        `  - Dropped passing selection${priorCountPart}: \`${entry.displayCommand}\``,
      ];
      if (entry.latestNarrowRun) {
        const narrowCountPart =
          entry.latestNarrowRun.passedCount != null ? ` (${entry.latestNarrowRun.passedCount} passed)` : '';
        const droppedPart =
          entry.latestNarrowRun.droppedTerms.length > 0
            ? ` — dropped selector coverage: ${entry.latestNarrowRun.droppedTerms.slice(0, 8).join(', ')}`
            : '';
        const narrowLabel = entry.latestNarrowRun.filterExpr
          ? `filter "${entry.latestNarrowRun.filterExpr}"`
          : `\`${entry.latestNarrowRun.displayCommand}\``;
        lines.push(`  - Subsequent narrower run${narrowCountPart}: ${narrowLabel}${droppedPart}`);
      }
      lines.push(
        'Re-run your broader targeted selection on the updated code (respecting repository targeted-test instructions rather than running an unfiltered full suite), or explain in `notes` why the uncovered cases are unaffected by those edits.',
      );
      return {
        reason: lines.join('\n'),
        holdSignature,
        invalidatingEdits: edits,
        droppedSelection: entry.displayCommand,
        droppedTerms: entry.latestNarrowRun?.droppedTerms ?? entry.selectorTerms,
      };
    },

    markHoldDelivered(holdSignature) {
      if (holdSignature) heldSignatures.add(holdSignature);
    },

    getState() {
      return {
        retainedCount: retainedByKey.size,
        heldCount: heldSignatures.size,
        entries: [...retainedByKey.values()].map((e) => ({
          runner: e.runner,
          target: e.target,
          filterExpr: e.filterExpr,
          passedCount: e.passedCount,
          invalidatingEdits: [...e.invalidatingEdits],
          hasNarrowRun: Boolean(e.latestNarrowRun),
        })),
      };
    },
  };
}
