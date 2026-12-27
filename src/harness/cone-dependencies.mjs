// Python and Go half of the second look's interface cone: the definitions, in untouched
// files, of the local names that added lines import and use. JS/TS is in second-look.mjs.
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { goImports, goModuleList, listSources, pythonImports, RE_PY_NOT_CODE } from '../adapters/hub-topology.mjs';
import { closingIndex, indexLangDecls, langTokens } from '../adapters/lang-decls.mjs';

const MAX_LINES_PER_FILE = 10;
const MAX_SIGNATURE_LINES = 4;
const MAX_ENTRY_LINES = 6;
const RE_ONLY_CLOSERS = /^[)\]}]+[,;:]?$/;

/** New-file line numbers of the added lines, per path. */
function addedLines(diff) {
  const byPath = new Map();
  let added = null;
  let line = 0;
  for (const text of diff.split('\n')) {
    if (text.startsWith('diff --git ')) {
      added = new Set();
      byPath.set(/ b\/(.+?)$/.exec(text)?.[1].replace(/"$/, ''), added);
      line = 0;
    } else if (text.startsWith('@@')) line = Number(/\+(\d+)/.exec(text)?.[1] ?? 0);
    else if (added && line) {
      if (text[0] === '+') added.add(line);
      if (text[0] === '+' || text[0] === ' ') line += 1;
    }
  }
  return byPath;
}

// Files the breadth-first scan did not reach are read here. Names are matched against directory
// listings, so a path stays inside the checkout, follows no symlink and keeps its case.
function checkoutReader(cwd, fileMap, maxFileBytes) {
  const listings = new Map();
  const list = (dir) => {
    if (!listings.has(dir)) {
      let entries = [];
      try {
        entries = readdirSync(join(cwd, dir), { withFileTypes: true });
      } catch {
        // not a directory
      }
      listings.set(dir, new Map(entries.map((entry) => [entry.name, entry])));
    }
    return listings.get(dir);
  };
  const has = (rel) => {
    if (fileMap.has(rel)) return true;
    const parts = rel.split('/');
    const inside = parts.every((part, i) => {
      const entry = list(parts.slice(0, i).join('/')).get(part);
      return i === parts.length - 1 ? entry?.isFile() : entry?.isDirectory();
    });
    try {
      return inside && lstatSync(join(cwd, rel)).size <= maxFileBytes;
    } catch {
      return false;
    }
  };
  const read = (rel) => {
    if (fileMap.has(rel)) return fileMap.get(rel);
    try {
      return has(rel) ? readFileSync(join(cwd, rel), 'utf8') : null;
    } catch {
      return null;
    }
  };
  return { has, read, list };
}

// Fields the added lines read come first, so the limit cuts the others: `Owner.field`,
// then any `.field`, then the bare name.
const usedFirst = (lines, words, owner) => {
  const score = ([, text]) => {
    const field = /\w+/.exec(text)?.[0];
    if (words.has(`${owner}.${field}`)) return 3;
    if (words.has(`.${field}`)) return 2;
    return words.has(field) ? 1 : 0;
  };
  return [...lines].sort((a, b) => score(b) - score(a));
};
const byLine = (lines) => lines.sort((a, b) => a[0] - b[0]);

/** The non-blank lines `from`..`to` (0-based) that say more than a closing bracket. */
function entryLines(raw, from, to, max) {
  const out = [];
  for (let i = from; i <= to && out.length < max; i += 1) {
    const text = raw[i]?.trim();
    if (text && !RE_ONLY_CLOSERS.test(text)) out.push([i + 1, text.slice(0, 140)]);
  }
  return out;
}

// Python source with comments and strings blanked, f-string fields kept, split into logical
// statements. `scope` lists the enclosing `def` and `class` statements.
function pythonFile(src) {
  const open = new Set(); // lines that end inside a string
  let row = 0;
  let seen = 0;
  const code = src.replace(RE_PY_NOT_CODE, (match, offset) => {
    while (seen < offset) if (src[seen++] === '\n') row += 1;
    for (let i = 0, at = row; i < match.length; i += 1) if (match[i] === '\n') open.add(at++);
    const blank = (text) => text.replace(/[^\n]/g, ' ');
    if (match[0] === '#' || !/(?<!\w)(?:[rR]?[fF]|[fF][rR])$/.test(src.slice(Math.max(0, offset - 3), offset))) {
      return blank(match);
    }
    return match.replace(/\{\{|\}\}|\{([^{}]*)\}|[^\n]/g, (token, field) =>
      field === undefined ? blank(token) : ` ${field.replace(/'[^'\n]*'|"[^"\n]*"/g, blank)} `);
  });
  const lines = code.split('\n');
  const statements = [];
  const scope = [];
  let current = null;
  let depth = 0;
  lines.forEach((line, i) => {
    if (!current) {
      if (!line.trim()) return;
      const indent = line.search(/\S/);
      while (scope.length && scope.at(-1).indent >= indent) scope.pop();
      current = { start: i, indent, scope: [...scope], text: '' };
    }
    current.text += `${line}\n`;
    for (const ch of line) {
      if ('([{'.includes(ch)) depth += 1;
      else if (')]}'.includes(ch)) depth -= 1;
    }
    if (depth > 0 || open.has(i) || /\\\s*$/.test(line)) return;
    current.end = i;
    statements.push(current);
    if (/^\s*(?:async\s+)?(?:def|class)\b/.test(current.text)) scope.push(current);
    current = null;
    depth = 0;
  });
  return { raw: src.split('\n'), lines, statements };
}

/** The lines that define module-level `name`, or null. */
function pythonDefinition({ raw, statements }, name, words) {
  const top = statements.filter((s) => !s.scope.some((o) => /^\s*(?:async\s+)?(?:def|class)\b/.test(o.text)));
  const least = (found) => found.filter((s) => s.indent === Math.min(...found.map((f) => f.indent)));
  const declared = new RegExp(`^\\s*(?:async\\s+)?(?:def|class)\\s+${name}\\b`);
  const assigned = new RegExp(`^\\s*(?:\\w+\\s*,\\s*)*${name}(?:\\s*,\\s*\\w+)*\\s*(?::|=(?!=))`);
  // The last `def` wins over `@overload` stubs; the first assignment is the one that says most.
  const found = least(top.filter((s) => declared.test(s.text))).at(-1) ?? least(top.filter((s) => assigned.test(s.text)))[0];
  if (!found) return null;
  if (!/^\s*class\b/.test(found.text)) {
    return entryLines(raw, found.start, found.end, /^\s*(?:async\s+)?def\b/.test(found.text) ? MAX_SIGNATURE_LINES : MAX_ENTRY_LINES);
  }
  const body = statements.filter((s) => s.scope.at(-1) === found);
  const direct = body.filter((s) => s.indent === body[0].indent);
  const header = entryLines(raw, found.start, found.end, MAX_SIGNATURE_LINES);
  const init = direct.find((s) => /^\s*def\s+__init__\b/.test(s.text));
  const signature = init ? entryLines(raw, init.start, init.end, MAX_SIGNATURE_LINES) : [];
  const fields = direct.filter((s) => /^\s*(?!__)[A-Za-z_]\w*\s*(?::|=(?!=))/.test(s.text))
    .flatMap((s) => entryLines(raw, s.start, s.start, 1));
  // The constructor's parameters matter most, then the class-level fields.
  return byLine([...header, ...signature, ...usedFirst(fields, words, name)].slice(0, MAX_ENTRY_LINES));
}

/** Whether `owner` (a `def`, a `class`, or undefined for the module) gives `name` a value other than by importing it. */
function pythonBinds({ statements }, owner, name) {
  const binds = new RegExp([
    // An assignment, also after `if x:` on one line, in a chain, or to several targets.
    `^\\s*(?:(?:if|elif|else|for|while|with|try|except|finally)\\b.*:\\s*)?(?:[\\w.]+\\s*=\\s*)*[(\\[]?\\s*(?:\\*?\\w+\\s*,\\s*)*\\*?${name}\\b(?:\\s*,\\s*\\*?\\w+)*\\s*,?\\s*[)\\]]?\\s*(?::[^=\\n]*)?=(?!=)`,
    `^\\s*(?:async\\s+)?(?:def|class)\\s+${name}\\b`,
    `\\bfor\\s[^:]*?\\b${name}\\b[^:]*?\\sin\\b`,
    `\\bas\\s+${name}\\b`,
    `\\b${name}\\s*:=`,
  ].join('|'));
  const parameter = new RegExp(`(?:\\(|,)\\s*\\*{0,2}${name}\\s*(?=[,:=)])`);
  return Boolean(owner && isPythonFunction(owner) && parameter.test(owner.text)) || statements.some((s) =>
    s.scope.at(-1) === owner && !/^\s*(?:from|import)\b/.test(s.text) && binds.test(s.text));
}

const isPythonFunction = (statement) => /^\s*(?:async\s+)?def\b/.test(statement.text);

/** Answers `check(scope, name)` once per pair: a function can use one name thousands of times. */
function oncePerScope(check) {
  const byScope = new Map();
  return (scope, name) => {
    if (!byScope.has(scope)) byScope.set(scope, new Map());
    const known = byScope.get(scope);
    if (!known.has(name)) known.set(name, check(scope, name));
    return known.get(name);
  };
}

function pythonUses(rel, added, reader, parsed, words, report) {
  const file = parsed(rel);
  if (!file) return;
  const index = { fileSet: reader };
  const namesOf = (path, src) => {
    const names = new Map();
    const stars = [];
    pythonImports(path, src, index, (local, target, name) => {
      if (local === '*') {
        if (target) stars.push(target);
      } else names.set(local, { target, name });
    });
    return { names, stars };
  };
  // A function-local import binds in that function, and class imports bind in the class
  // body. Neither should replace a module import used elsewhere.
  const imports = new Map();
  for (const statement of file.statements) {
    if (!/\bimport\b/.test(statement.text)) continue;
    const { names } = namesOf(rel, statement.text);
    if (!names.size) continue;
    const scope = statement.scope.at(-1);
    if (!imports.has(scope)) imports.set(scope, new Map());
    for (const [local, binding] of names) {
      const known = imports.get(scope).get(local);
      // Two branches can import one name from different places; neither is certain.
      const same = !known || (known.target === binding.target && known.name === binding.name);
      imports.get(scope).set(local, same ? binding : { target: null, name: null });
    }
  }
  if (!imports.size) return;
  const roots = new Set([...imports.values()].flatMap((names) => [...names.keys()].map((local) => local.split('.')[0])));

  // `__init__.py` may only re-export the name; follow that one hop.
  const locate = (target, name) => {
    const lines = parsed(target) && pythonDefinition(parsed(target), name, words);
    if (lines) return { path: target, name, lines };
    if (posix.basename(target) !== '__init__.py' || !parsed(target)) return null;
    const { names, stars } = namesOf(target, reader.read(target));
    const hit = names.get(name);
    const places = hit ? [[hit.target, hit.name]] : stars.map((star) => [star, name]);
    for (const [path, original] of places) {
      const found = path && original && parsed(path) && pythonDefinition(parsed(path), original, words);
      if (found) return { path, name: original, lines: found };
    }
    return null;
  };

  const binds = oncePerScope((owner, name) => pythonBinds(file, owner, name));
  for (const statement of file.statements) {
    if (/^\s*(?:from|import)\b/.test(statement.text)) continue;
    // A class namespace is visible in its own body, but it does not enclose a method.
    const scope = [...statement.scope].reverse();
    const visible = [...scope.filter((owner, i) => i === 0 || isPythonFunction(owner)), undefined];
    for (let i = statement.start; i <= statement.end; i += 1) {
      if (!added.has(i + 1)) continue;
      for (const match of file.lines[i].matchAll(/(?<![\w.])[A-Za-z_]\w*(?:\s*\.\s*[A-Za-z_]\w*)*/g)) {
        const parts = match[0].split(/\s*\.\s*/);
        if (!roots.has(parts[0])) continue;
        const before = file.lines[i].slice(0, match.index);
        // A keyword argument, an assignment target and a new definition are not uses.
        if (/\b(?:def|class)\s+$/.test(before)) continue;
        if (parts.length === 1 && /^\s*=(?!=)/.test(file.lines[i].slice(match.index + match[0].length))) continue;
        if (isPythonFunction(statement) && binds(statement, parts[0])) continue;
        let binding;
        let length;
        for (const owner of visible) {
          // A reassignment can replace the import, so its signature may be the wrong one.
          if (binds(owner, parts[0])) break;
          const names = imports.get(owner);
          for (length = parts.length; names && length > 0; length -= 1) {
            binding = names.get(parts.slice(0, length).join('.'));
            if (binding) break;
          }
          if (binding) break;
        }
        if (!binding?.target) continue;
        let { target, name } = binding;
        if (name === null) {
          let rest = parts.slice(length);
          if (rest.length > 1 && posix.basename(target) === '__init__.py') {
            const submodule = posix.join(posix.dirname(target), `${rest[0]}.py`);
            if (reader.has(submodule)) [target, rest] = [submodule, rest.slice(1)];
          }
          [name] = rest;
        }
        if (name) report(locate(target, name));
      }
    }
  }
}

/** Top-level Go names (no methods) with the lines that declare them. */
function goDeclarations(src, words) {
  const raw = src.split('\n');
  const tokens = langTokens('.go', raw);
  const codeLines = new Set(tokens.map((token) => token.line));
  const source = raw.map((line, i) => (codeLines.has(i + 1) ? line : ''));
  const found = new Map();
  const add = (name, from, to, max) => {
    if (!found.has(name)) found.set(name, entryLines(source, tokens[from].line - 1, tokens[to].line - 1, max));
  };
  // Another package cannot use an unexported field, so only the others are listed.
  const addType = (name, from, to) => {
    const [header, ...body] = entryLines(source, tokens[from].line - 1, tokens[to].line - 1, Infinity);
    if (!found.has(name)) {
      const fields = body.filter(([, text]) => !/^[\p{Ll}_][\p{L}\p{N}_]*(?![\p{L}\p{N}_.])/u.test(text));
      found.set(name, byLine([header, ...usedFirst(fields, words, name).slice(0, MAX_ENTRY_LINES - 1)]));
    }
  };
  // Last token of the statement that starts at `i`.
  const statementEnd = (i) => {
    let depth = 0;
    for (let j = i; j < tokens.length; j += 1) {
      const { t, line } = tokens[j];
      if (t === '(' || t === '[' || t === '{') depth += 1;
      else if (t === ')' || t === ']' || t === '}') depth -= 1;
      if (depth <= 0 && tokens[j + 1]?.line !== line && !/^(?:[-+*/%&|^<>=!.,:]|<<|&&|\|\|)$/.test(t)) return j;
    }
    return tokens.length - 1;
  };
  const spec = (kind, keyword, from, to) => {
    if (kind === 'type') addType(tokens[from].t, keyword, to);
    else add(tokens[from].t, keyword, to, MAX_ENTRY_LINES);
    for (let j = from + 1; kind !== 'type' && tokens[j]?.t === ','; j += 2) add(tokens[j + 1].t, keyword, to, MAX_ENTRY_LINES);
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const { t, line } = tokens[i];
    if (tokens[i - 1]?.line === line || !/^(?:func|type|const|var)$/.test(t)) {
      if (t === '{') i = closingIndex(tokens, i, '{', '}');
      continue;
    }
    if (t === 'func') {
      let j = i + 1;
      const name = tokens[j]?.t === '(' ? null : tokens[j]?.t;
      if (!name) j = closingIndex(tokens, j, '(', ')') + 1;
      // Find the body's brace: parameter lists and `struct{}` results come before it.
      for (; j + 1 < tokens.length; j += 1) {
        const next = tokens[j + 1];
        if (next.t === '(' || next.t === '[') j = closingIndex(tokens, j + 1, next.t, next.t === '(' ? ')' : ']') - 1;
        else if (next.t === '{' && /^(?:struct|interface)$/.test(tokens[j].t)) j = closingIndex(tokens, j + 1, '{', '}') - 1;
        else if (next.t === '{' || next.line !== tokens[j].line) break;
      }
      const brace = tokens[j + 1]?.t === '{';
      if (name) add(name, i, brace ? j + 1 : j, MAX_SIGNATURE_LINES);
      i = brace ? closingIndex(tokens, j + 1, '{', '}') : j;
    } else if (tokens[i + 1]?.t === '(') {
      const close = closingIndex(tokens, i + 1, '(', ')');
      for (let j = i + 2; j < close; j += 1) {
        const end = statementEnd(j);
        spec(t, j, j, end);
        j = end;
      }
      i = close;
    } else if (tokens[i + 1]) {
      const end = statementEnd(i);
      spec(t, i, i + 1, end);
      i = end;
    }
  }
  return found;
}

function goUses(rel, added, reader, goModules, declarations, report) {
  const src = reader.read(rel);
  if (src === null) return;
  const sources = (dir) => [...reader.list(dir).keys()].sort()
    .filter((name) => name.endsWith('.go') && !name.endsWith('_test.go'))
    .map((name) => posix.join(dir, name))
    .filter((path) => !/^\/\/go:build ignore\b/m.test(reader.read(path) ?? '//go:build ignore'));
  const packageName = (dir) => {
    for (const path of sources(dir)) {
      const name = /^package\s+(\w+)/m.exec(reader.read(path).replace(/\/\*[\s\S]*?\*\//g, ''))?.[1];
      if (name) return name;
    }
    return null;
  };
  const packages = new Map();
  goImports(rel, src, { goModules }, (dir, index) => {
    const before = src.slice(src.lastIndexOf('\n', index) + 1, index);
    const alias = /([A-Za-z_]\w*|\.)[^\S\n]+$/.exec(before)?.[1];
    packages.set(alias && alias !== 'import' ? alias : packageName(dir), dir);
  });
  if (!packages.size) return;

  const lines = src.split('\n');
  const tokens = langTokens('.go', lines);
  const functions = indexLangDecls('.go', lines, tokens);
  // A package name is always followed by `.`; any other use in the function is a local.
  const isLocal = oncePerScope((fn, alias) => tokens.some((token, j) =>
    token.t === alias && token.line >= fn.startLine && token.line <= fn.endLine
      && tokens[j - 1]?.t !== '.' && tokens[j + 1]?.t !== '.' && !(tokens[j + 1]?.t === ':' && tokens[j + 2]?.t !== '=')));
  const definitionsByDir = new Map();
  const definition = (dir, name) => {
    if (!definitionsByDir.has(dir)) definitionsByDir.set(dir, new Map());
    const definitions = definitionsByDir.get(dir);
    if (!definitions.has(name)) {
      let match = null;
      for (const path of sources(dir)) {
        const text = reader.read(path);
        const lines = text.includes(name) && declarations(path, text).get(name);
        if (!lines) continue;
        if (match) {
          // Build constraints can select different contracts. An alphabetical choice
          // could show a declaration from a file that the caller cannot use.
          match = null;
          break;
        }
        match = { path, name, lines };
      }
      definitions.set(name, match);
    }
    return definitions.get(name);
  };
  for (let i = 0; i < tokens.length; i += 1) {
    const alias = tokens[i].t;
    const member = tokens[i + 2];
    if (!packages.has(alias) || tokens[i - 1]?.t === '.' || tokens[i + 1]?.t !== '.') continue;
    if (!member || !added.has(member.line) || !/^\p{Lu}/u.test(member.t)) continue;
    const fn = functions.find((d) => d.startLine <= member.line && d.endLine >= member.line);
    if (fn && isLocal(fn, alias)) continue;
    report(definition(packages.get(alias), member.t));
  }
}

/**
 * One entry per wanted definition in an untouched file, as { path, name, uses, lines },
 * ordered by path and then by use count. `lines` holds [line number, text] pairs.
 */
export function findConeDependencies(cwd, diff, { changedPaths, fileMap, maxFileBytes }) {
  const sources = changedPaths.filter((path) => /\.(?:py|go)$/i.test(path));
  if (!sources.length) return [];
  const reader = checkoutReader(cwd, fileMap, maxFileBytes);
  const changed = new Set(changedPaths);
  const added = addedLines(diff);
  const memo = (build) => {
    const cache = new Map();
    return (path, ...args) => {
      if (!cache.has(path)) cache.set(path, build(path, ...args));
      return cache.get(path);
    };
  };
  const python = memo((path) => {
    const src = reader.read(path);
    return src === null ? null : pythonFile(src);
  });
  // Every name, `.member` and `Owner.member` on the added lines.
  const addedText = diff.match(/^\+.*$/gm)?.join('\n') ?? '';
  const words = new Set([/\w+/g, /\.\w+/g, /(?=\b(\w+\.\w+))/g]
    .flatMap((pattern) => Array.from(addedText.matchAll(pattern), (match) => match[1] ?? match[0])));
  const go = memo((path, src) => goDeclarations(src, words));
  const goModules = sources.some((path) => path.endsWith('.go')) ? goModuleList(cwd, listSources(cwd).goMods) : [];

  const wanted = new Map();
  const report = (definition) => {
    if (!definition || changed.has(definition.path)) return;
    const key = `${definition.path}\0${definition.name}`;
    if (!wanted.has(key)) wanted.set(key, { ...definition, uses: 0 });
    wanted.get(key).uses += 1;
  };
  for (const rel of sources) {
    if (!added.get(rel)?.size) continue;
    if (rel.endsWith('.go')) goUses(rel, added.get(rel), reader, goModules, go, report);
    else pythonUses(rel, added.get(rel), reader, python, words, report);
  }
  return [...wanted.values()].sort((a, b) =>
    a.path.localeCompare(b.path) || b.uses - a.uses || a.lines[0][0] - b.lines[0][0]);
}

/** Path -> the cone lines of its wanted definitions, at most MAX_LINES_PER_FILE. */
export function coneDependencyLines(cwd, diff, options) {
  const byPath = new Map();
  for (const { path, lines } of findConeDependencies(cwd, diff, options)) {
    const out = byPath.get(path) ?? [];
    byPath.set(path, [...out, ...lines.map(([n, text]) => `  L${n}: ${text}`)].slice(0, MAX_LINES_PER_FILE));
  }
  return byPath;
}
