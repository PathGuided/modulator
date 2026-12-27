import { isAbsolute, relative } from 'node:path';

// Exact, local JSON only. Decline options or paths outside the study's command grammar.
function enabled(files, name, visited = new Set()) {
  if (!Object.hasOwn(files, name) || visited.has(name)) return null;
  visited.add(name);
  const config = JSON.parse(files[name]);
  if (config.references) return null;
  let value = true;
  if (config.extends !== undefined) {
    if (typeof config.extends !== 'string' || !/^\.\/[\w-]+\.json$/.test(config.extends)) return null;
    value = enabled(files, config.extends.slice(2), visited);
    if (value === null) return null;
  }
  const setting = config.compilerOptions?.noCheck;
  return setting === undefined ? value : typeof setting === 'boolean' ? !setting : null;
}

export function checking(files, cli) {
  let active = enabled(files, 'tsconfig.json');
  if (active === null) return null;
  for (let i = 0; i < cli.length; i++) {
    if (cli[i] !== '--noCheck') return null;
    active = cli[i + 1] === 'false';
    if (['true', 'false'].includes(cli[i + 1])) i++;
  }
  return active;
}

// Restrict the experiment to single-line replacements. Treat unsupported edits
// as unknown. The line scan handles common comments, not arbitrary TS syntax.
function directives(old, current) {
  const lines = current.split(/\r?\n/), prior = old.split(/\r?\n/);
  const changed = lines.flatMap((s, i) => s === prior[i] ? [] : [i]);
  if (prior.length !== lines.length || changed.length !== 1) return null;
  let file = true;
  for (const line of lines) {
    const value = line.trim();
    if (!value || /^\/\*.*\*\/$/.test(value)) continue;
    if (!value.startsWith('//')) break;
    const pragma = /^\/\/\/?\s*@ts-(nocheck|check)(?=[:\s]|$)/i.exec(value);
    if (pragma) file = pragma[1].toLowerCase() === 'check';
  }
  for (let i = changed[0] - 1; i >= 0; i--) {
    const value = lines[i].trim();
    if (/^(?:\/\/\/?|\/\*)\s*@ts-(?:ignore|expect-error)\b/.test(value)) return { file, line: false };
    if (value && !value.startsWith('//')) break;
  }
  return { file, line: true };
}

export function listedPaths(cwd, output) {
  return new Set(output.split(/\r?\n/).filter(Boolean)
    .map(s => isAbsolute(s) ? relative(cwd, s) : s.replace(/^\.\//, '')));
}

export function predict({ files, changes, cli }, listed, config) {
  const paths = Object.keys(changes);
  const root = JSON.parse(files['tsconfig.json']);
  const active = checking(files, cli);
  const included = paths.every(p => listed.has(p));
  const shown = new Set(config.files.map(p => p.replace(/^\.\//, '')));
  const flags = paths.map(path => directives(files[path], changes[path]));
  const leading = flags.every(x => x?.file);
  const local = leading && flags.every(x => x.line);
  const settings = included && active === true;
  return {
    assumeAll: active === true && local,
    // Project roots in this study are either the default tree or files with include: [].
    staticRoots: active === true && local && paths.every(p => !root.files || root.files.includes(p)),
    shownRoots: config.compilerOptions.noCheck !== true && local && paths.every(p => shown.has(p)),
    included, settings, leading: settings && leading, lines: settings && local,
  };
}
