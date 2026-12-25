// The strict profile observes only direct Flutter packages and commands.
// It never invokes Flutter, FVM or a package manager.
import { posix } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { flutterProject } from './flutter-project.mjs';

const excluded = /(?:^|\/)(?:example|examples|test|tests|integration_test|build|generated|vendor|\.dart_tool)\//;

// Every pubspec stops inheritance, including a plain Dart or malformed one.
// Include tests and configuration in the receipt digest, but keep them out
// of the per-package source comparison that decides which packages need work.
export function flutterScope(files, isInput, present, readConfig) {
  const roots = new Set();
  const owners = new Set();
  const supporting = new Set();
  const launchers = new Map();
  for (const file of files) {
    if (posix.basename(file) !== 'pubspec.yaml') continue;
    if (file.startsWith('/') || file.split('/').length > 32 || roots.size >= 200) return { incomplete: true };
    if (present(file)) roots.add(posix.dirname(file));
  }
  const nearest = file => {
    for (let dir = posix.dirname(file); ; dir = posix.dirname(dir)) {
      if (roots.has(dir)) return dir;
      if (dir === '.' || dir === '/') return null;
    }
  };
  const sources = new Map();
  const flutter = new Map();
  for (const file of files) {
    if (!isInput(file) || excluded.test(file)) continue;
    const dir = nearest(file);
    if (!dir || !posix.relative(dir, file).startsWith('lib/')) continue;
    if (!flutter.has(dir)) flutter.set(dir, flutterProject(readConfig(posix.join(dir, 'pubspec.yaml')) ?? ''));
    if (!flutter.get(dir)) continue;
    sources.set(file, dir);
    owners.add(dir);
  }

  const ancestors = new Map();
  for (const dir of owners) {
    let launcher = 'flutter';
    // FVM can pin a whole workspace or just one package. Include ignored
    // pins too: they still change which SDK a package uses.
    for (let here = dir; ; here = posix.dirname(here)) {
      if (!ancestors.has(here)) {
        const pin = ['.fvmrc', '.fvm/fvm_config.json'].map(name => posix.join(here, name)).find(present);
        if (pin) supporting.add(pin);
        ancestors.set(here, Boolean(pin));
      }
      if (ancestors.get(here)) launcher = 'fvm';
      if (here === '.') break;
    }
    launchers.set(dir, launcher);
  }
  for (const file of files) {
    if (ancestors.has(posix.dirname(file)) && /^(?:pubspec(?:_overrides)?\.yaml|pubspec\.lock|analysis_options\.yaml)$/.test(posix.basename(file))) {
      supporting.add(file);
    } else if (/(?:^|\/)test\/.+\.dart$/.test(file)) {
      const dir = nearest(file);
      if (owners.has(dir) && posix.relative(dir, file).startsWith('test/')) supporting.add(file);
    }
  }
  return { owners, supporting, launchers, owner: file => sources.get(file) };
}

// One unmasked result per receipt. A chain of checks cannot attribute a
// summary to one folder. The host's simple timeout wrapper is harmless.
export function flutterCommand(segments) {
  if (!segments.length || segments.length > 2 ||
      segments.some(s => s.expands || s.dynamicPath || s.masked || s.filters.length)) return false;
  if (segments.length === 2 && (segments[0].tokens[0] !== 'cd' || segments[0].tokens.length !== 2 ||
      !/^cd[ \t]/.test(segments[0].raw.trim()))) return false;
  return /^(?:g?timeout[ \t]+\d+(?:\.\d+)?[smhd]?[ \t]+)?(?:fvm[ \t]+)?flutter[ \t]+(?:analyze|test)(?:[ \t]+--no-pub)?$/.test(segments.at(-1).raw.trim());
}

export function flutterProof(tokens, output = '') {
  const last = stripVTControlCharacters(output.slice(-4096)).trim().split(/[\r\n]/).at(-1).trim();
  return tokens.includes('test')
    ? /^(?:[\d:]+\s+)?\+[1-9]\d*(?:\s+~\d+)?: All tests passed!$/.test(last)
    : /^No issues found!(?: \(ran in [^)]+\))?$/.test(last);
}

// No tests selected is neither a successful test nor a failed suite.
// A package with no tests can still run the analyzer.
export function flutterEmptySuite(output = '') {
  return /^(?:No tests (?:ran|were found|found)|Test directory "test" (?:not found|does not appear to contain any test files))\.?$/m.test(output.slice(-4096));
}
