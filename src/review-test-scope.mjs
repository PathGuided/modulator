// Reviewers may run a reproduction or select affected tests. Inspect invocations
// before execution, including the parts whose output or exit status is discarded.
// The guard sees command arguments. Programs can still start their own commands.
import { lstatSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { commandAndArgs, splitCommands, tokenizeShell } from './habit-guards.mjs';
import {
  exposeCommandSubstitutions, normalizeTestFileArg, npxCommandIndex, parseNpmArgs,
  pythonToolInvocation, withoutToolExtension,
} from './shell-command.mjs';

const REFUSAL = 'Review command blocked before execution. Run only tests affected by this change. Select an individual test file or case with the underlying runner, or use a small standalone reproduction. Leave the full suite to CI.';
const TYPE_TEST_REFUSAL = REFUSAL + ' For tsd, use tsd --files <affected-test-file.ts> with the actual type-test path. Run it separately from runtime tests.';
const FILE_RUNNERS = new Set(['jest', 'vitest', 'mocha', 'ava', 'tsd', 'tap', 'rspec', 'phpunit', 'pytest', 'playwright', 'cypress']);
const SCRIPT = /^(?:t|tst|tests?|spec|check|ci|verify|e2e)(?:$|[:_-])/i;
const VALUE_FLAGS = new Set([
  '-c', '-r', '-o', '-p', '-n', '-m', '-j', '--config', '--require', '--import', '--preload', '--loader', '--env-file',
  '--environment', '--reporter', '--test-reporter', '--test-reporter-destination', '--test-timeout', '--test-concurrency',
  '--package', '--features', '--profile', '--target', '--target-dir', '--manifest-path', '--jobs', '--color',
  '-count', '-tags', '-timeout', '-cpu', '-coverprofile', '-coverpkg', '-parallel', '-bench', '-benchtime',
  '--setupFiles', '--setupFilesAfterEnv', '--junit-xml', '--junitxml', '--output', '--rootdir', '--project',
  '--testsuite', '--bootstrap', '--spec', '--exclude', '--ignore', '--test-skip-pattern',
]);
const SELECTORS = {
  node: ['--test-name-pattern'], jest: ['-t', '--testNamePattern', '--test-name-pattern'],
  vitest: ['-t', '--testNamePattern'], mocha: ['-g', '--grep', '-f', '--fgrep'], ava: ['-m', '--match'],
  pytest: ['-k'], unittest: ['-k'], rspec: ['-e', '--example'], phpunit: ['--filter'], mix: ['--only'],
  playwright: ['-g', '--grep'], cypress: ['--spec'], deno: ['--filter'], bun: ['-t', '--test-name-pattern'],
  flutter: ['--name', '--plain-name'], dart: ['--name', '--plain-name'], dotnet: ['--filter'], swift: ['--filter'],
  go: ['-run', '--run', '-test.run'], gradle: ['--tests'], mvn: ['-Dtest'], cargo: ['--test'], ctest: ['-R', '--tests-regex'],
};

// tsd treats a positional argument as a project directory. Only --files
// narrows discovery, and every occurrence adds another glob.
function selectedTypeTests(args) {
  if (args.length === 1 && ['--help', '--version'].includes(args[0])) return true;
  let selected = false;
  for (let i = 0; i < args.length && args[i] !== '--'; i++) {
    const [flag] = args[i].split('=', 1);
    if (flag !== '--files' && flag !== '-f') continue;
    const file = args[i].includes('=') ? args[i].slice(flag.length + 1) : args[++i];
    if (!normalizeTestFileArg(file) || /[!$()|]/.test(file) || !/\.[cm]?tsx?$/.test(file)) return false;
    selected = true;
  }
  return selected;
}

function typeTestRefusal(args) {
  return selectedTypeTests(args) ? false : TYPE_TEST_REFUSAL;
}

function selected(tool, args) {
  const targets = [];
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    const [flag] = word.split('=', 1);
    if (SELECTORS[tool]?.includes(flag)) {
      const value = word.includes('=') ? word.slice(flag.length + 1) : args[++i];
      // A wildcard or empty pattern can select the entire suite.
      if (value && /[\p{L}\d]/u.test(value) && !/^(?:-|!|not\s)|\$[\w({]|\|$/.test(value)) {
        if (flag === '--spec') return Boolean(normalizeTestFileArg(value));
        return true;
      }
      continue;
    }
    if (VALUE_FLAGS.has(word)) { i++; continue; }
    if (word.startsWith('-')) continue;
    if (i === 0 && (tool === 'vitest' || tool === 'cypress') && word === 'run') continue;
    targets.push(word);
  }
  if (!targets.length || targets.some(value => /[$*?{}[\]]/.test(value))) return false;
  if (tool === 'go') return targets.every(value =>
    !['.', './', 'all', 'std', 'cmd'].includes(value) && !value.includes('...'));
  if (tool === 'cargo') return targets.length === 1 && /^[\w:]+$/.test(targets[0]);
  if (tool === 'unittest') return targets.every(value => value.includes('.'));
  return targets.every(value => normalizeTestFileArg(value) || /\.dart(?::\d+)?$/.test(value));
}

// Broad commands return true or a runner-specific refusal. A selected test
// returns false. Keep null for unknown commands so an opaque test script
// cannot become trusted just by appending a path.
function invocation(words, cwd, depth) {
  if (!words.length) return null;
  if (depth > 8) return true;
  const [head, ...args] = words;
  const tool = posix.basename(withoutToolExtension(head).replaceAll('\\', '/')).replace(/@[^@]+$/, '');
  const inner = next => invocation(next, cwd, depth + 1);
  const script = body => typeof body === 'string' ? broadCommand(body, cwd, depth + 1) : null;
  if (/^(?:(?:ba|da|z|k)?sh|powershell|pwsh|cmd)$/.test(tool)) {
    const i = args.findIndex(arg => /^(?:-[a-z]*c[a-z]*|\/c)$/i.test(arg));
    if (i < 0) return null;
    return script(/sh$/.test(tool) && tool !== 'pwsh' ? args[i + 1] : args.slice(i + 1).join(' '));
  }
  if (/^\w+=/.test(tool) || ['if', 'while', 'until', 'corepack', 'bundle', 'cross-env', 'uvx'].includes(tool)) {
    let i = 0;
    while (args[i] === 'exec' || /^\w+=/.test(args[i])) i++;
    return inner(args.slice(i));
  }
  if (tool === 'npx' || tool === 'bunx') {
    if (['-c', '--call'].includes(args[0])) return script(args[1]);
    return inner(words.slice(npxCommandIndex([tool, ...args])));
  }
  if (['npm', 'yarn', 'pnpm', 'bun'].includes(tool)) {
    let i = 0;
    let run = false;
    while (args[i]?.startsWith('-') || (!run && ['run', 'run-script'].includes(args[i]))) {
      if (!args[i].startsWith('-')) { run = true; i++; continue; }
      if (tool === 'bun' && /^(-e|--eval|-p|--print)$/.test(args[i])) return null;
      if (/^(?:--prefix|-C|--cwd|--filter|-F|--workspace|-w|--dir)(?:=|$)/.test(args[i])) cwd = null;
      if (/^(?:--prefix|-C|--cwd|--filter|-F|--workspace|-w|--dir|--loglevel)$/.test(args[i])) i++;
      i++;
    }
    if (tool === 'yarn' && args[i] === 'workspace') return invocation(['yarn', ...args.slice(i + 2)], null, depth + 1);
    if (!run && tool === 'bun' && args[i] === 'test') return !selected(tool, args.slice(i + 1));
    if (['exec', 'x', 'dlx'].includes(args[i])) {
      if (tool === 'npm' && ['-c', '--call'].includes(args[i + 1])) return script(args[i + 2]);
      return inner(args.slice(i + 1 + Number(args[i + 1] === '--')));
    }
    const name = args[i];
    if (!name || (tool === 'npm' && !run && name === 'ci')) return null;
    if (FILE_RUNNERS.has(name) && !run) return inner(args.slice(i));
    if (!SCRIPT.test(name) && !run) return null;
    // npm forwards extra arguments only to the last command in a script.
    // A file after "--" cannot narrow an earlier suite or a pretest hook.
    const key = tool === 'npm' && ['t', 'tst'].includes(name) ? 'test' : name;
    const scripts = packageScripts(cwd);
    if (!scripts || typeof scripts[key] !== 'string') return SCRIPT.test(name) ? true : null;
    // Resolve a single manifest only. A cyclic chain must not repeatedly
    // parse an untrusted package.json or read scripts in a different project.
    const hookRefusal = prefix => {
      const hook = scripts[prefix + key];
      return typeof hook === 'string' && broadCommand(hook, null, depth + 1);
    };
    const pre = hookRefusal('pre');
    if (pre) return pre;
    const extra = args.slice(i + 1);
    const forwarded = tool === 'npm'
      ? parseNpmArgs(extra)?.forwarded ?? []
      : extra[0] === '--' ? extra.slice(1) : extra;
    const main = broadCommand(scripts[key], null, depth + 1, forwarded) ?? SCRIPT.test(name);
    return main || hookRefusal('post') || false;
  }
  if (tool === 'node' || tool === 'nodejs' || tool === 'tsx') {
    const index = args.indexOf('--test');
    if (index >= 0) return !selected('node', args.filter((_, n) => n !== index));
    if (/(?:^|[\\/])tsd[\\/]dist[\\/]cli\.js$/.test(args[0])) return typeTestRefusal(args.slice(1));
    if (/\/(?:jest|vitest|mocha|ava|tsd)(?:\.[cm]?js)?$/.test(args[0])) {
      return inner([args[0].replace(/\.[cm]?js$/, ''), ...args.slice(1)]);
    }
    return null;
  }
  for (const py of ['pytest', 'unittest']) {
    const run = pythonToolInvocation(words, py);
    if (run) return !selected(py, run.args);
  }
  if (tool === 'py.test') return !selected('pytest', args);
  if (tool === 'ctest') return !selected(tool, args);
  if (tool === 'tox') return !args.some(arg => ['list', 'config', '--showconfig', '-l', '-a', '--version', '--help'].includes(arg));
  if (/^python[\d.]*$/.test(tool) && /(?:^|\/)manage\.py$/.test(args[0]) && args[1] === 'test') {
    return !selected('unittest', args.slice(2));
  }
  if (tool === 'cargo') {
    if (args[0] === 'nextest' && args[1] === 'run') return !selected(tool, args.slice(2));
    const action = args[0]?.startsWith('+') ? 1 : 0;
    return ['test', 't'].includes(args[action]) ? !selected(tool, args.slice(action + 1)) : null;
  }
  if (tool === 'playwright' || /^(?:go|mix|flutter|dart|deno|swift|dotnet)$/.test(tool)) {
    return args[0] === 'test' ? !selected(tool, args.slice(1)) : null;
  }
  if (/^(?:gradle|mvn)w?$/.test(tool) && args.some(arg => /(?:^|:)(?:test|check|verify|package|install)$/.test(arg))) {
    return !selected(tool.replace(/w$/, ''), args);
  }
  if (['make', 'rake', 'just'].includes(tool)) return args.some(arg => SCRIPT.test(arg)) ? true : null;
  if (tool === 'tsd') return typeTestRefusal(args);
  return FILE_RUNNERS.has(tool) ? !selected(tool, args) : null;
}

function packageScripts(cwd) {
  if (!cwd) return null;
  try {
    const path = join(cwd, 'package.json');
    const stat = lstatSync(path);
    if (stat.isFile() && stat.size <= 256 * 1024) return JSON.parse(readFileSync(path, 'utf8')).scripts;
  } catch { /* Unreadable manifest. */ }
  return null;
}

function broadCommand(command, cwd, depth, forwarded = []) {
  const commands = splitCommands(tokenizeShell(exposeCommandSubstitutions(command) ?? command));
  let result = null;
  for (const [i, tokens] of commands.entries()) {
    const parsed = commandAndArgs(tokens);
    if (!parsed) continue;
    const { cmd, args } = parsed;
    if (['cd', 'pushd', 'popd'].includes(cmd)) cwd = null;
    const broad = invocation([cmd, ...args, ...(i === commands.length - 1 ? forwarded : [])], cwd, depth);
    if (broad) return broad;
    if (broad === false) result = false;
  }
  return result;
}

export function reviewTestScopeRefusal(command, cwd) {
  if (typeof command !== 'string') return null;
  const result = broadCommand(command, cwd, 0);
  if (!result) return null;
  return result === true ? REFUSAL : result;
}
