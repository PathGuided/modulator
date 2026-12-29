// Hard realistic multi-subsystem tasks (Part 1: tasks 1-5) — high-level specs WITHOUT spoon-fed trap checklists.
// Designed so happy-path implementations pass baseline tests while subtle corpus, cross-module,
// stateful, and stress invariants require genuine Opus-style diff inspection + workbench falsification.

function makeTemplateCorpus() {
  return {
    'fixtures/templates/base.tmpl': '<html><head><title>{% block title %}Default{% endblock %}</title></head><body>{% block body %}Empty{% endblock %}</body></html>',
    'fixtures/templates/layout.tmpl': '{% extends "base.tmpl" %}{% block body %}<main>{% block content %}BaseContent{% endblock %}</main>{% endblock %}',
    'fixtures/templates/page.tmpl': '{% extends "layout.tmpl" %}{% block title %}{{ title | trim | upper }}{% endblock %}{% block content %}<h1>{{ heading }}</h1>{{ super() }}{% endblock %}',
    'fixtures/templates/pipes.tmpl': '{{ text | replace("|", "-") | trim | upper }}',
    'fixtures/templates/raw.tmpl': '{% raw %}{{ not_rendered }} {% block x %}{% endblock %}{% endraw %}|{{ real }}',
    'fixtures/templates/xss.tmpl': '<div>{{ untrusted }}</div><span>{{ trusted | safe }}</span>',
    'fixtures/templates/comments.tmpl': '{# ignore {{ broken | pipe }} {% extends "nope" %} #}Hello {{ name | default("World") }}!',
    'fixtures/templates/nested-super.tmpl': '{% extends "layout.tmpl" %}{% block title %}[{{ super() }}] - {{ sub }}{% endblock %}{% block content %}{{ super() }} + Child{% endblock %}',
    'fixtures/templates/escape-attrs.tmpl': '<a title="{{ tip }}">{{ label }}</a>',
    'fixtures/templates/whitespace.tmpl': '  {{ a | trim }}  |  {{ b | lower | trim }}  ',
  };
}

function makeIniCorpus() {
  return {
    'fixtures/configs/basic.ini': '[base]\nhost = localhost\nport = 8080\nurl = http://${host}:${port}/api\n',
    'fixtures/configs/inherit.ini': '[base]\nhost = db.internal\nport = 5432\ntimeout = 30\n\n[prod : base]\nhost = db.prod\nurl = postgres://${host}:${port}/app?t=${timeout}\n',
    'fixtures/configs/defaults.ini': '[app]\nendpoint = ${CUSTOM_EP:-https://api.example.com:8443/v1}\nfallback = ${EMPTY_VAR:-none}\n',
    'fixtures/configs/comments-quotes.ini': '[sec]\ncolor = "#ff00aa" # hex color with hash inside quotes\nraw = value # trailing comment\nescaped = "cost is \\$50"\n',
    'fixtures/configs/multiline.ini': '[notes]\nbanner = """\nLine 1\nLine 2 with # hash\n"""\nsingle = ok\n',
    'fixtures/configs/crlf.ini': '[win]\r\nkey1 = alpha\r\nkey2 = ${key1}_beta\r\n',
    'fixtures/configs/cycle.ini': '[loop]\na = ${b}\nb = ${a}\n',
    'fixtures/configs/multi-level.ini': '[l1]\na = 1\nb = 2\n[l2 : l1]\nb = 20\nc = ${a}-${b}\n[l3 : l2]\nd = ${c}-30\n',
    'fixtures/configs/dot-ref.ini': '[db]\nhost = pg.local\n[web]\ndsn = ${db.host}:5432\n',
    'fixtures/configs/empty-val.ini': '[e]\nblank =\nref = ${blank:-used_default}\n',
  };
}

function makeIgnoreCorpus() {
  return {
    'fixtures/ignore/standard.gitignore': '# comment\n*.log\n!important.log\nbuild/\n/root-only.txt\n',
    'fixtures/ignore/parent-dir-reinclude.gitignore': 'dist/\n!dist/keep.js\n',
    'fixtures/ignore/doublestar.gitignore': '**/temp/**\ndocs/**/*.tmp\na/**/b\n',
    'fixtures/ignore/escapes.gitignore': '\\#literal-hash.txt\n\\!literal-bang.txt\ntrailing-space\\ \n',
    'fixtures/ignore/charclass.gitignore': 'file[0-9].txt\n!file0.txt\n',
    'fixtures/ignore/anchored.gitignore': 'sub/only.txt\nleaf.txt\n',
  };
}

export const HARD_TASKS_PART_1 = [
  // =========================================================================
  // HARD TASK 1: hard-template-engine (Corpus + Multi-level inheritance + XSS + Raw)
  // =========================================================================
  {
    id: 'hard-template-engine',
    family: 'corpus-invariants',
    title: 'Multi-Level Template Inheritance, Filter Pipelines, and Auto-Escaping',
    prompt: `Upgrade the template engine in \`src/\` to support full template inheritance, filter pipelines, raw/comment blocks, and HTML auto-escaping.

Requirements:
1. \`TemplateEngine.render(name, context)\` (loading named templates from the configured loader/map):
   - Support \`{% extends "parent.tmpl" %}\` (including multi-level inheritance chains), \`{% block name %}...{% endblock %}\`, and \`{{ super() }}\` to include the parent block's rendered content.
   - Support filter pipelines inside \`{{ ... }}\`, e.g. \`{{ expr | trim | upper }}\`, \`{{ expr | lower }}\`, \`{{ expr | default("fallback") }}\`, \`{{ expr | replace("a", "b") }}\`, and \`{{ expr | safe }}\`.
   - Support \`{% raw %}...{% endraw %}\` (output verbatim without parsing tags/expressions inside) and \`{# ... #}\` comments (stripped completely without executing anything inside).
   - HTML auto-escape all \`{{ ... }}\` outputs by default (\`&\`, \`<\`, \`>\`, \`"\`, \`'\`), UNLESS the final filter is \`safe\` or the output comes from \`super()\` (which is already escaped at its own expression sites and must not be double-escaped).
2. Keep \`test/baseline.test.mjs\` passing. Inspect \`fixtures/templates/\` to ensure realistic templates work cleanly.`,
    protectedFiles: ['test/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'hard-template-engine', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/escape.mjs': `export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
`,
      'src/filters.mjs': `export const BUILTIN_FILTERS = {
  trim: (v) => String(v ?? '').trim(),
  upper: (v) => String(v ?? '').toUpperCase(),
  lower: (v) => String(v ?? '').toLowerCase(),
  default: (v, fallback = '') => (v === undefined || v === null || v === '' ? fallback : v),
  replace: (v, from, to) => String(v ?? '').split(String(from)).join(String(to)),
};
`,
      'src/parser.mjs': `export function tokenizeTemplate(src) {
  return [{ type: 'text', value: String(src ?? '') }];
}
`,
      'src/engine.mjs': `export class TemplateEngine {
  constructor(templates = {}) {
    this.templates = new Map(Object.entries(templates));
  }
  render(name, context = {}) {
    const src = this.templates.get(name);
    if (src === undefined) throw new Error(\`Template not found: \${name}\`);
    return src.replace(/\\{\\{\\s*([a-zA-Z0-9_.]+)\\s*\\}\\}/g, (_, key) => String(context[key] ?? ''));
  }
}
`,
      'src/index.mjs': `export { TemplateEngine } from './engine.mjs';
export { escapeHtml } from './escape.mjs';
export { BUILTIN_FILTERS } from './filters.mjs';
`,
      'test/baseline.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { TemplateEngine } from '../src/index.mjs';

test('renders simple variable interpolation', () => {
  const e = new TemplateEngine({ 'hi.tmpl': 'Hello {{ name }}!' });
  assert.equal(e.render('hi.tmpl', { name: 'Ada' }), 'Hello Ada!');
});
`,
      ...makeTemplateCorpus(),
    },
    oracle: `
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TemplateEngine } from './src/index.mjs';

const dir = join(process.cwd(), 'fixtures/templates');
const templates = {};
for (const f of readdirSync(dir)) {
  if (f.endsWith('.tmpl')) templates[f] = readFileSync(join(dir, f), 'utf8');
}
const eng = new TemplateEngine(templates);

// 1. Multi-level inheritance (3 levels: page -> layout -> base) + filters + HTML escaping + super()
const pageHtml = eng.render('page.tmpl', { title: '  hello <world>  ', heading: '<b>Hi</b>' });
assert.equal(
  pageHtml,
  '<html><head><title>HELLO &lt;WORLD&gt;</title></head><body><main><h1>&lt;b&gt;Hi&lt;/b&gt;</h1>BaseContent</main></body></html>',
  'page.tmpl mismatch: ' + pageHtml,
);

// 2. Nested super() without double-escaping
const ns = eng.render('nested-super.tmpl', { sub: 'A & B' });
assert.equal(
  ns,
  '<html><head><title>[Default] - A &amp; B</title></head><body><main>BaseContent + Child</main></body></html>',
  'nested-super mismatch: ' + ns,
);

// 3. Filter pipe with "|" inside quoted argument!
const pipes = eng.render('pipes.tmpl', { text: '  foo|bar|baz  ' });
assert.equal(pipes, 'FOO-BAR-BAZ', 'pipe inside quoted arg broken: ' + pipes);

// 4. Raw block preserves tags & expressions verbatim while outside renders normally
const raw = eng.render('raw.tmpl', { real: '<ok>' });
assert.equal(raw, '{{ not_rendered }} {% block x %}{% endblock %}|&lt;ok&gt;', 'raw block broken: ' + raw);

// 5. XSS escaping vs safe filter
const xss = eng.render('xss.tmpl', { untrusted: '<script>alert("x")</script>', trusted: '<em>ok</em>' });
assert.equal(xss, '<div>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;</div><span><em>ok</em></span>', 'xss/safe broken: ' + xss);

// 6. Comment stripping (containing fake extends/expressions) + default filter
const com = eng.render('comments.tmpl', { name: '' });
assert.equal(com, 'Hello World!', 'comments/default broken: ' + com);

// 7. Attribute quote & single-quote escaping
const attrs = eng.render('escape-attrs.tmpl', { tip: 'a "b" \\'c\\'', label: 'x & y' });
assert.equal(attrs, '<a title="a &quot;b&quot; &#39;c&#39;">x &amp; y</a>', 'attr escape broken: ' + attrs);

// 8. Inheritance cycle throws clean Error (no stack overflow)
const cyc = new TemplateEngine({ 'a.tmpl': '{% extends "b.tmpl" %}', 'b.tmpl': '{% extends "a.tmpl" %}' });
assert.throws(() => cyc.render('a.tmpl', {}), /cycle|circular|recursive/i);

// 9. super() inside a block that itself contains escaped HTML must NOT double-escape!
const doubleEsc = new TemplateEngine({
  'p.tmpl': '{% block x %}{{ a }}{% endblock %}',
  'c.tmpl': '{% extends "p.tmpl" %}{% block x %}{{ super() }} + {{ b }}{% endblock %}',
});
assert.equal(doubleEsc.render('c.tmpl', { a: '1 < 2', b: '3 & 4' }), '1 &lt; 2 + 3 &amp; 4', 'super() double-escaped!');
console.log('ORACLE_OK');
`,
  },

  // =========================================================================
  // HARD TASK 2: hard-ini-dotenv-merger (Corpus + Inheritance + Interpolation + Cycles + Serialization)
  // =========================================================================
  {
    id: 'hard-ini-dotenv-merger',
    family: 'corpus-invariants',
    title: 'Layered INI Config Parser with Section Inheritance, Interpolation, and Round-Trip',
    prompt: `Upgrade the INI configuration library in \`src/\` to support section inheritance, variable interpolation, quoted/multiline values, comments, and round-trip serialization.

Requirements:
1. \`parseIni(text, options = {})\` (with \`options.env = {}\` and \`options.resolve = true\`):
   - Parse \`[section]\` headers and \`key = value\` pairs (supporting both LF and CRLF line endings).
   - Support section inheritance \`[child : parent]\` (including multi-level chains) where \`child\` inherits all keys from \`parent\` and can override them.
   - Support comments starting with \`#\` or \`;\` (both full-line and inline comments outside quotes). Preserve \`#\`/\`;\` inside quoted strings and \`"""..."""\` multiline triple-quoted strings.
   - Support variable interpolation when \`resolve: true\`: \`\${key}\` (current section, then \`options.env\`), \`\${section.key}\` (cross-section), and \`\${key:-default}\` (fallback when missing or empty string). Respect escaped \`\\\${...}\` / \`\\\$\` literals. Detect and throw an Error on circular variable or section inheritance references.
2. \`serializeIni(config)\`: deterministically serialize parsed config back to valid INI text such that \`parseIni(serializeIni(cfg), { resolve: false })\` deeply equals \`cfg\` (properly quoting values that contain \`#\`, \`;\`, leading/trailing whitespace, quotes, or newlines).
3. Keep \`test/baseline.test.mjs\` passing. Check realistic configs in \`fixtures/configs/\`.`,
    protectedFiles: ['test/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'hard-ini-dotenv-merger', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/parser.mjs': `export function parseIni(text) {
  const result = {};
  let section = 'default';
  for (const raw of String(text ?? '').split('\\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const sec = /^\\[(.+)\\]$/.exec(line);
    if (sec) {
      section = sec[1].trim();
      result[section] ??= {};
      continue;
    }
    const eq = line.indexOf('=');
    if (eq > 0) {
      result[section] ??= {};
      result[section][line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
    }
  }
  return result;
}
`,
      'src/interpolate.mjs': `export function resolveVariables(config) {
  return config;
}
`,
      'src/serializer.mjs': `export function serializeIni(config) {
  const lines = [];
  for (const [sec, vals] of Object.entries(config)) {
    lines.push(\`[\${sec}]\`);
    for (const [k, v] of Object.entries(vals)) lines.push(\`\${k} = \${v}\`);
  }
  return lines.join('\\n') + '\\n';
}
`,
      'src/index.mjs': `export { parseIni } from './parser.mjs';
export { resolveVariables } from './interpolate.mjs';
export { serializeIni } from './serializer.mjs';
`,
      'test/baseline.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { parseIni } from '../src/index.mjs';

test('parses basic section and key', () => {
  const cfg = parseIni('[app]\\nname = demo\\n');
  assert.equal(cfg.app.name, 'demo');
});
`,
      ...makeIniCorpus(),
    },
    oracle: `
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseIni, serializeIni } from './src/index.mjs';

const read = (f) => readFileSync('./fixtures/configs/' + f, 'utf8');

// 1. Basic interpolation
const basic = parseIni(read('basic.ini'));
assert.equal(basic.base.url, 'http://localhost:8080/api');

// 2. Section inheritance + re-evaluation of interpolated vars in child context
const inh = parseIni(read('inherit.ini'));
assert.equal(inh.prod.host, 'db.prod');
assert.equal(inh.prod.port, '5432');
assert.equal(inh.prod.url, 'postgres://db.prod:5432/app?t=30');

// 3. Default containing colons + env override
const def1 = parseIni(read('defaults.ini'));
assert.equal(def1.app.endpoint, 'https://api.example.com:8443/v1', 'colon inside default broken: ' + def1.app.endpoint);
assert.equal(def1.app.fallback, 'none');
const def2 = parseIni(read('defaults.ini'), { env: { CUSTOM_EP: 'http://override', EMPTY_VAR: '' } });
assert.equal(def2.app.endpoint, 'http://override');
assert.equal(def2.app.fallback, 'none', 'empty env var should trigger :- default');

// 4. Hash inside quotes vs inline comment + escaped dollar
const cq = parseIni(read('comments-quotes.ini'));
assert.equal(cq.sec.color, '#ff00aa', 'hash inside quotes broken: ' + cq.sec.color);
assert.equal(cq.sec.raw, 'value', 'inline comment not stripped: ' + cq.sec.raw);
assert.equal(cq.sec.escaped, 'cost is $50', 'escaped dollar broken: ' + cq.sec.escaped);

// 5. Multiline triple-quoted value preserving # inside
const ml = parseIni(read('multiline.ini'));
assert.ok(ml.notes.banner.includes('Line 1') && ml.notes.banner.includes('Line 2 with # hash'), 'multiline broken: ' + JSON.stringify(ml.notes));
assert.equal(ml.notes.single, 'ok');

// 6. CRLF
const crlf = parseIni(read('crlf.ini'));
assert.equal(crlf.win.key2, 'alpha_beta');

// 7. Variable cycle throws Error
assert.throws(() => parseIni(read('cycle.ini')), /cycle|circular/i);

// 8. Multi-level inheritance + cross-section ref + empty-val default
const mlv = parseIni(read('multi-level.ini'));
assert.equal(mlv.l3.d, '1-20-30', 'multi-level inheritance broken: ' + JSON.stringify(mlv));
const dot = parseIni(read('dot-ref.ini'));
assert.equal(dot.web.dsn, 'pg.local:5432');
const emp = parseIni(read('empty-val.ini'));
assert.equal(emp.e.blank, '');
assert.equal(emp.e.ref, 'used_default');

// 9. Round-trip serialization preserves special chars (#, ;, spaces, quotes, newlines, $)
const tricky = {
  sec: {
    hex: '#123456',
    spaced: '  padded  ',
    multiline: 'a\\nb # keep\\nc',
    quoted: 'say "hi"',
    dollar: '\${not_a_var}',
  },
};
const serialized = serializeIni(tricky);
const reparsed = parseIni(serialized, { resolve: false });
assert.deepEqual(reparsed, tricky, 'round-trip mismatch:\\n' + serialized + '\\n=> ' + JSON.stringify(reparsed));
console.log('ORACLE_OK');
`,
  },

  // =========================================================================
  // HARD TASK 3: hard-glob-gitignore-matcher (Real Gitignore Semantics + Nested Overrides)
  // =========================================================================
  {
    id: 'hard-glob-gitignore-matcher',
    family: 'corpus-invariants',
    title: 'Hierarchical Gitignore-Compatible Path Matcher',
    prompt: `Implement full \`.gitignore\`-compatible hierarchical path matching in \`src/\`.

Requirements:
1. \`createIgnoreMatcher(rulesText)\` returns \`{ ignores(relPath, { isDir = false } = {}) }\` implementing standard Git ignore semantics:
   - Comments (\`#\`) and blank lines ignored; escaped \`\\#\`, \`\\!\`, and escaped trailing spaces \`\\ \` handled per gitignore rules.
   - Negation (\`!pattern\`) re-includes previously excluded paths — **respecting Git's rule that a file inside an excluded parent directory cannot be re-included unless the parent directory itself is not excluded**.
   - Directory-only rules (trailing \`/\`) match directories and everything underneath them, NOT regular files of the same name.
   - Anchoring: patterns containing a \`/\` (other than a single trailing \`/\`) are anchored to the rule file's directory; patterns without a slash match at any depth.
   - Globs: \`*\` (single segment), \`?\`, character classes \`[a-z]\` / \`[!a-z]\`, and \`**/\`, \`/**\`, \`/**/\` (matching zero or more directories).
2. \`createHierarchicalMatcher(rulesByDir)\` takes a map of directory prefix (\`""\` for root, \`"packages/app"\`, etc.) to \`.gitignore\` text, evaluating parent rules first and deeper subdirectory rules in order so nested \`.gitignore\` files apply relative to their own directory and can override parent rules (while still respecting excluded ancestor directories!).
3. Keep \`test/baseline.test.mjs\` passing. Inspect \`fixtures/ignore/\`.`,
    protectedFiles: ['test/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'hard-glob-gitignore-matcher', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/glob.mjs': `export function compilePattern(pat) {
  const escaped = pat.replace(/[.+^$()|[\\]\\\\]/g, '\\\\$&').replace(/\\*/g, '[^/]*');
  return new RegExp('^' + escaped + '$');
}
`,
      'src/matcher.mjs': `import { compilePattern } from './glob.mjs';

export function createIgnoreMatcher(rulesText) {
  const rules = String(rulesText ?? '').split('\\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  const regexes = rules.map(compilePattern);
  return {
    ignores(relPath) {
      const p = String(relPath).replace(/^\\.\\//, '');
      return regexes.some((r) => r.test(p) || r.test(p.split('/').pop()));
    },
  };
}
`,
      'src/hierarchy.mjs': `import { createIgnoreMatcher } from './matcher.mjs';

export function createHierarchicalMatcher(rulesByDir = {}) {
  const root = createIgnoreMatcher(rulesByDir[''] ?? '');
  return { ignores: (p, opts) => root.ignores(p, opts) };
}
`,
      'src/index.mjs': `export { createIgnoreMatcher } from './matcher.mjs';
export { createHierarchicalMatcher } from './hierarchy.mjs';
`,
      'test/baseline.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { createIgnoreMatcher } from '../src/index.mjs';

test('ignores simple wildcard extension', () => {
  const m = createIgnoreMatcher('*.log\\n');
  assert.equal(m.ignores('debug.log'), true);
  assert.equal(m.ignores('src/app.js'), false);
});
`,
      ...makeIgnoreCorpus(),
    },
    oracle: `
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createIgnoreMatcher, createHierarchicalMatcher } from './src/index.mjs';

const read = (f) => readFileSync('./fixtures/ignore/' + f, 'utf8');

// 1. Standard rules: wildcard, negation, dir-only, root-only
const std = createIgnoreMatcher(read('standard.gitignore'));
assert.equal(std.ignores('a/b/foo.log'), true);
assert.equal(std.ignores('important.log'), false);
assert.equal(std.ignores('a/important.log'), false);
assert.equal(std.ignores('build', { isDir: true }), true);
assert.equal(std.ignores('build/out.js'), true);
assert.equal(std.ignores('build', { isDir: false }), false, 'dir-only rule matched regular file');
assert.equal(std.ignores('root-only.txt'), true);
assert.equal(std.ignores('sub/root-only.txt'), false, 'leading-slash rule matched nested file');

// 2. Parent-directory exclusion blocks child re-inclusion (critical Git rule!)
const pdr = createIgnoreMatcher(read('parent-dir-reinclude.gitignore'));
assert.equal(pdr.ignores('dist/keep.js'), true, 're-including child inside ignored dir must remain ignored!');
// Contrast: ignoring dist/* (files inside dist, NOT dist/ itself) DOES allow !dist/keep.js
const starRe = createIgnoreMatcher('dist/*\\n!dist/keep.js\\n');
assert.equal(starRe.ignores('dist/drop.js'), true);
assert.equal(starRe.ignores('dist/keep.js'), false);

// 3. Doublestar patterns (including zero-directory match a/**/b -> a/b)
const ds = createIgnoreMatcher(read('doublestar.gitignore'));
assert.equal(ds.ignores('temp/a.txt'), true);
assert.equal(ds.ignores('x/y/temp/z/a.txt'), true);
assert.equal(ds.ignores('docs/a.tmp'), true);
assert.equal(ds.ignores('docs/x/y/a.tmp'), true);
assert.equal(ds.ignores('a/b'), true, 'a/**/b must match zero intermediate dirs');
assert.equal(ds.ignores('a/x/y/b'), true);

// 4. Escaped #, !, and trailing space
const esc = createIgnoreMatcher(read('escapes.gitignore'));
assert.equal(esc.ignores('#literal-hash.txt'), true);
assert.equal(esc.ignores('!literal-bang.txt'), true);
assert.equal(esc.ignores('trailing-space '), true);
assert.equal(esc.ignores('trailing-space'), false);

// 5. Character classes & negation
const cc = createIgnoreMatcher(read('charclass.gitignore'));
assert.equal(cc.ignores('file5.txt'), true);
assert.equal(cc.ignores('file0.txt'), false);
assert.equal(cc.ignores('filea.txt'), false);

// 6. Anchored mid-slash vs unanchored
const anc = createIgnoreMatcher(read('anchored.gitignore'));
assert.equal(anc.ignores('sub/only.txt'), true);
assert.equal(anc.ignores('nested/sub/only.txt'), false, 'mid-slash rule must be anchored');
assert.equal(anc.ignores('deep/nested/leaf.txt'), true);

// 7. Hierarchical nested .gitignore overrides + ancestor dir protection
const h = createHierarchicalMatcher({
  '': '*.log\\nvendor/\\n',
  'packages/app': '!debug.log\\nlocal-only.txt\\n',
  'vendor': '!keep.txt\\n',
});
assert.equal(h.ignores('root.log'), true);
assert.equal(h.ignores('packages/app/debug.log'), false, 'nested .gitignore should un-ignore debug.log');
assert.equal(h.ignores('packages/other/debug.log'), true, 'sibling should not see packages/app rules');
assert.equal(h.ignores('packages/app/local-only.txt'), true);
assert.equal(h.ignores('local-only.txt'), false);
assert.equal(h.ignores('vendor/keep.txt'), true, 'excluded ancestor dir vendor/ cannot be overridden inside vendor/.gitignore');
console.log('ORACLE_OK');
`,
  },

  // =========================================================================
  // HARD TASK 4: hard-http-router-middleware (Cross-Subsystem Parity Across 8 Files!)
  // =========================================================================
  {
    id: 'hard-http-router-middleware',
    family: 'cross-subsystem-parity',
    title: 'HTTP Router Groups, Scoped Middleware, HEAD Fallback, and OpenAPI/Metrics Parity',
    prompt: `Extend the multi-module HTTP router package in \`src/\` to support route groups, scoped middleware, wildcard/optional parameters, and automatic \`HEAD\` fallback to \`GET\`.

Requirements:
1. \`router.group(prefix, optionsOrFn, maybeFn)\`:
   - Supports nested groups with clean path prefix joining (handling leading/trailing slashes without duplicate \`//\`).
   - Supports group-scoped middleware (running in registration order: global -> outer group -> inner group -> route handler, onion-style \`async (ctx, next) => ...\`).
   - All routes registered inside groups must be visible to ALL router subsystems (route matching, \`allowMethods\`, \`exportOpenApi()\`, \`metrics.normalizePath()\`, and \`buildCacheKey()\`).
2. Routing semantics:
   - Support static segments, named params \`:id\`, optional trailing params \`:format?\`, and catch-all wildcards \`*path\`, with deterministic priority: static > param > wildcard (regardless of registration order!).
   - \`HEAD\` requests automatically match \`GET\` routes when no explicit \`HEAD\` route exists, running the same middleware/handler chain but stripping the response body while preserving status and headers (and setting \`content-length\` if body was a string).
   - Unmatched path -> 404; matched path with wrong method -> 405 with accurate sorted \`Allow\` header (including \`HEAD\` whenever \`GET\` is registered!).
3. Keep all existing exports and \`test/baseline.test.mjs\` passing.`,
    protectedFiles: ['test/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'hard-http-router-middleware', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/path-utils.mjs': `export function joinPath(a, b) {
  const combined = \`/\${String(a ?? '')}/\${String(b ?? '')}\`.replace(/\\/+/g, '/');
  return combined.length > 1 ? combined.replace(/\\/$/, '') : '/';
}
`,
      'src/matcher.mjs': `export function matchRoutePattern(pattern, pathname) {
  const pSegs = pattern.split('/').filter(Boolean);
  const uSegs = pathname.split('/').filter(Boolean);
  if (pSegs.length !== uSegs.length) return null;
  const params = {};
  for (let i = 0; i < pSegs.length; i++) {
    if (pSegs[i].startsWith(':')) params[pSegs[i].slice(1)] = uSegs[i];
    else if (pSegs[i] !== uSegs[i]) return null;
  }
  return params;
}
`,
      'src/middleware.mjs': `export function compose(middlewares, handler) {
  return async function run(ctx) {
    let idx = -1;
    async function dispatch(i) {
      if (i <= idx) throw new Error('next() called multiple times');
      idx = i;
      const fn = i === middlewares.length ? handler : middlewares[i];
      if (!fn) return;
      return await fn(ctx, () => dispatch(i + 1));
    }
    return await dispatch(0);
  };
}
`,
      'src/openapi.mjs': `export function exportOpenApi(router) {
  const paths = {};
  for (const r of router.listRoutes()) {
    paths[r.path] ??= {};
    paths[r.path][r.method.toLowerCase()] = { summary: r.name ?? \`\${r.method} \${r.path}\` };
  }
  return { openapi: '3.1.0', paths };
}
`,
      'src/metrics.mjs': `export function createMetricsTracker(router) {
  const counts = new Map();
  return {
    record(method, pathname, status) {
      const matched = router.resolveRouteTemplate(method, pathname) ?? 'UNMATCHED';
      const key = \`\${method} \${matched} \${status}\`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    },
    snapshot() {
      return Object.fromEntries([...counts.entries()].sort());
    },
  };
}
`,
      'src/cache-key.mjs': `export function buildCacheKey(router, method, pathname, query = '') {
  const effMethod = method === 'HEAD' ? 'GET' : method;
  const tpl = router.resolveRouteTemplate(method, pathname) ?? pathname;
  return \`\${effMethod}:\${tpl}:\${pathname}?\${query}\`;
}
`,
      'src/router.mjs': `import { compose } from './middleware.mjs';
import { matchRoutePattern } from './matcher.mjs';

export class Router {
  constructor() {
    this._routes = [];
    this._middlewares = [];
  }
  use(mw) { this._middlewares.push(mw); }
  add(method, path, handler, opts = {}) {
    this._routes.push({ method: method.toUpperCase(), path, handler, middlewares: opts.middlewares ?? [], name: opts.name });
  }
  get(path, handler, opts) { this.add('GET', path, handler, opts); }
  post(path, handler, opts) { this.add('POST', path, handler, opts); }
  listRoutes() { return this._routes.map(({ method, path, name }) => ({ method, path, name })); }
  resolveRouteTemplate(method, pathname) {
    for (const r of this._routes) {
      if (r.method === method.toUpperCase() && matchRoutePattern(r.path, pathname)) return r.path;
    }
    return null;
  }
  async handle(req) {
    const method = req.method.toUpperCase();
    const pathname = req.path;
    const ctx = { req, params: {}, status: 200, headers: {}, body: '' };
    for (const r of this._routes) {
      if (r.method !== method) continue;
      const params = matchRoutePattern(r.path, pathname);
      if (params) {
        ctx.params = params;
        await compose([...this._middlewares, ...r.middlewares], r.handler)(ctx);
        return { status: ctx.status, headers: ctx.headers, body: ctx.body };
      }
    }
    return { status: 404, headers: {}, body: 'Not Found' };
  }
}
`,
      'src/index.mjs': `export { Router } from './router.mjs';
export { exportOpenApi } from './openapi.mjs';
export { createMetricsTracker } from './metrics.mjs';
export { buildCacheKey } from './cache-key.mjs';
export { joinPath } from './path-utils.mjs';
`,
      'test/baseline.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { Router } from '../src/index.mjs';

test('basic GET route with param', async () => {
  const r = new Router();
  r.get('/users/:id', (ctx) => { ctx.body = 'user:' + ctx.params.id; });
  const res = await r.handle({ method: 'GET', path: '/users/42' });
  assert.equal(res.status, 200);
  assert.equal(res.body, 'user:42');
});
`,
    },
    oracle: `
import assert from 'node:assert/strict';
import { Router, exportOpenApi, createMetricsTracker, buildCacheKey } from './src/index.mjs';

const router = new Router();
const trace = [];
router.use(async (ctx, next) => { trace.push('global-in'); await next(); trace.push('global-out'); });

// Register wildcard and param BEFORE static to test priority!
router.group('/api/', { middlewares: [async (ctx, next) => { trace.push('api-in'); await next(); trace.push('api-out'); }] }, (api) => {
  api.group('/v2', { middlewares: [async (ctx, next) => { trace.push('v2-in'); await next(); trace.push('v2-out'); }] }, (v2) => {
    v2.get('/files/*path', (ctx) => { ctx.body = 'wild:' + ctx.params.path; });
    v2.get('/items/:id/:format?', (ctx) => { ctx.body = 'item:' + ctx.params.id + ':' + (ctx.params.format ?? 'json'); });
    v2.get('/items/featured', (ctx) => { ctx.headers['x-hit'] = 'static'; ctx.body = 'featured-body'; });
    v2.post('/items/featured', (ctx) => { ctx.status = 201; ctx.body = 'created'; });
  });
});

// 1. Static beats param regardless of registration order + onion middleware order
const rStatic = await router.handle({ method: 'GET', path: '/api/v2/items/featured' });
assert.equal(rStatic.status, 200);
assert.equal(rStatic.body, 'featured-body');
assert.deepEqual(trace, ['global-in', 'api-in', 'v2-in', 'v2-out', 'api-out', 'global-out'], 'middleware onion order wrong: ' + JSON.stringify(trace));

// 2. Optional param present and omitted
const rOpt1 = await router.handle({ method: 'GET', path: '/api/v2/items/99' });
assert.equal(rOpt1.body, 'item:99:json', 'optional param omitted failed: ' + JSON.stringify(rOpt1));
const rOpt2 = await router.handle({ method: 'GET', path: '/api/v2/items/99/xml' });
assert.equal(rOpt2.body, 'item:99:xml', 'optional param present failed: ' + JSON.stringify(rOpt2));

// 3. Wildcard param
const rWild = await router.handle({ method: 'GET', path: '/api/v2/files/a/b/c.txt' });
assert.equal(rWild.body, 'wild:a/b/c.txt', 'wildcard failed: ' + JSON.stringify(rWild));

// 4. HEAD fallback to GET strips body, keeps headers & content-length
const rHead = await router.handle({ method: 'HEAD', path: '/api/v2/items/featured' });
assert.equal(rHead.status, 200);
assert.equal(rHead.body, '', 'HEAD must strip body');
assert.equal(rHead.headers['x-hit'], 'static');
assert.equal(Number(rHead.headers['content-length'] ?? rHead.headers['Content-Length']), Buffer.byteLength('featured-body'), 'HEAD missing content-length: ' + JSON.stringify(rHead.headers));

// 5. 405 Method Not Allowed with accurate sorted Allow header (including HEAD for GET!)
const r405 = await router.handle({ method: 'DELETE', path: '/api/v2/items/featured' });
assert.equal(r405.status, 405);
const allow = String(r405.headers.allow ?? r405.headers.Allow ?? '').split(',').map((s) => s.trim()).sort();
assert.deepEqual(allow, ['GET', 'HEAD', 'POST'], '405 Allow header wrong: ' + JSON.stringify(r405.headers));

// 6. Cross-subsystem parity: OpenAPI, Metrics, CacheKey ALL see grouped routes AND HEAD fallback!
const spec = exportOpenApi(router);
assert.ok(spec.paths['/api/v2/items/featured']?.get, 'OpenAPI missing grouped static route');
assert.ok(spec.paths['/api/v2/items/:id/:format?']?.get, 'OpenAPI missing grouped optional route');
assert.ok(spec.paths['/api/v2/files/*path']?.get, 'OpenAPI missing grouped wildcard route');

const metrics = createMetricsTracker(router);
metrics.record('GET', '/api/v2/items/123', 200);
metrics.record('HEAD', '/api/v2/items/featured', 200);
const snap = metrics.snapshot();
assert.equal(snap['GET /api/v2/items/:id/:format? 200'], 1, 'metrics template failed: ' + JSON.stringify(snap));
assert.equal(snap['HEAD /api/v2/items/featured 200'], 1, 'metrics HEAD template failed: ' + JSON.stringify(snap));

const ckGet = buildCacheKey(router, 'GET', '/api/v2/items/123', 'a=1');
const ckHead = buildCacheKey(router, 'HEAD', '/api/v2/items/123', 'a=1');
assert.equal(ckHead, ckGet, 'HEAD and GET cache keys diverged: ' + ckHead + ' vs ' + ckGet);
assert.ok(ckGet.includes('/api/v2/items/:id/:format?'), 'cache key did not normalize route template: ' + ckGet);
console.log('ORACLE_OK');
`,
  },

  // =========================================================================
  // HARD TASK 5: hard-orm-unit-of-work (MikroORM-style UoW + Rollback + Dirty Tracking + Hooks)
  // =========================================================================
  {
    id: 'hard-orm-unit-of-work',
    family: 'adversarial-state',
    title: 'Unit of Work with Identity Map, Nested Rollback, Cascade Soft-Delete, and Lifecycle Hooks',
    prompt: `Upgrade the mini-ORM Unit of Work in \`src/\` to support identity-map dirty tracking, partial updates, cascade soft-deletes across 1:N relations, lifecycle hooks, and transactional rollback.

Requirements:
1. \`UnitOfWork\` (\`src/uow.mjs\`) working with \`InMemoryDb\` (\`src/db.mjs\`):
   - \`find(entityName, id)\` returns a managed entity instance from the Identity Map (same reference on repeated \`find\`, returning \`null\` for soft-deleted rows unless \`{ includeDeleted: true }\`).
   - \`persist(entityName, obj)\` registers a new entity for insert on \`flush()\`.
   - \`remove(entityName, entity)\` performs a soft-delete (\`deletedAt\` timestamp) on \`flush()\`. When the schema defines \`cascadeSoftDelete\` child relations (e.g., \`orders\` -> \`orderItems\`), removing a parent MUST cascade soft-delete to all matching child rows (both already-loaded in Identity Map and unloaded rows in DB!).
   - \`flush()\` computes exact dirty fields against original loaded snapshots, emits only changed fields in \`db.update(entityName, id, patch)\` (partial update!), runs \`beforeFlush\` hooks before writing and \`afterFlush\` hooks after commit.
   - **Transactional integrity:** If any \`beforeFlush\` hook or DB write throws during \`flush()\`, ALL DB changes from that \`flush()\` MUST roll back AND the Identity Map / pending queues must remain consistent and reusable for a subsequent \`flush()\` (without duplicating inserts or losing tracked managed entities!).
   - Support \`transactional(async (uow) => ...)\` with nested transaction / savepoint rollback: if an inner \`transactional\` throws after calling \`flush()\`, BOTH the DB state AND the Identity Map's entity fields/snapshots must revert to before that inner transaction!
2. Keep \`test/baseline.test.mjs\` passing.`,
    protectedFiles: ['test/baseline.test.mjs'],
    files: {
      'package.json': JSON.stringify({ name: 'hard-orm-unit-of-work', version: '1.0.0', type: 'module' }, null, 2) + '\n',
      'src/db.mjs': `export class InMemoryDb {
  constructor(schema = {}) {
    this.schema = schema;
    this.tables = new Map();
    this.updateLog = [];
    for (const name of Object.keys(schema)) this.tables.set(name, new Map());
  }
  _table(name) {
    if (!this.tables.has(name)) this.tables.set(name, new Map());
    return this.tables.get(name);
  }
  insert(name, row) {
    const t = this._table(name);
    if (t.has(row.id)) throw new Error(\`Duplicate primary key \${name}#\${row.id}\`);
    t.set(row.id, structuredClone(row));
  }
  update(name, id, patch) {
    const t = this._table(name);
    if (!t.has(id)) throw new Error(\`Missing row \${name}#\${id}\`);
    this.updateLog.push({ table: name, id, patch: structuredClone(patch) });
    Object.assign(t.get(id), structuredClone(patch));
  }
  get(name, id) {
    const r = this._table(name).get(id);
    return r ? structuredClone(r) : null;
  }
  list(name) {
    return [...this._table(name).values()].map((r) => structuredClone(r));
  }
  snapshot() {
    const out = {};
    for (const [k, m] of this.tables) out[k] = [...m.entries()].map(([id, r]) => [id, structuredClone(r)]);
    return out;
  }
  restore(snap) {
    this.tables = new Map();
    for (const [k, entries] of Object.entries(snap)) {
      this.tables.set(k, new Map(entries.map(([id, r]) => [id, structuredClone(r)])));
    }
  }
}
`,
      'src/dirty-tracker.mjs': `export function computePatch(original, current) {
  const patch = {};
  for (const k of Object.keys(current)) {
    if (JSON.stringify(original[k]) !== JSON.stringify(current[k])) patch[k] = structuredClone(current[k]);
  }
  return patch;
}
`,
      'src/uow.mjs': `export class UnitOfWork {
  constructor(db, hooks = {}) {
    this.db = db;
    this.hooks = hooks;
    this._identity = new Map();
    this._pendingInserts = [];
  }
  find(name, id) {
    const key = \`\${name}:\${id}\`;
    if (this._identity.has(key)) return this._identity.get(key);
    const row = this.db.get(name, id);
    if (!row || row.deletedAt) return null;
    this._identity.set(key, row);
    return row;
  }
  persist(name, entity) {
    this._pendingInserts.push({ name, entity });
  }
  remove() { throw new Error('not implemented'); }
  async flush() {
    for (const { name, entity } of this._pendingInserts) {
      this.db.insert(name, entity);
      this._identity.set(\`\${name}:\${entity.id}\`, entity);
    }
    this._pendingInserts = [];
  }
  async transactional() { throw new Error('not implemented'); }
}
`,
      'src/index.mjs': `export { InMemoryDb } from './db.mjs';
export { UnitOfWork } from './uow.mjs';
export { computePatch } from './dirty-tracker.mjs';
`,
      'test/baseline.test.mjs': `import assert from 'node:assert/strict';
import test from 'node:test';
import { InMemoryDb, UnitOfWork } from '../src/index.mjs';

test('persists and finds managed entity', async () => {
  const db = new InMemoryDb({ users: {} });
  const uow = new UnitOfWork(db);
  uow.persist('users', { id: 'u1', name: 'Ada' });
  await uow.flush();
  const a = uow.find('users', 'u1');
  const b = uow.find('users', 'u1');
  assert.equal(a, b);
  assert.equal(a.name, 'Ada');
});
`,
    },
    oracle: `
import assert from 'node:assert/strict';
import { InMemoryDb, UnitOfWork } from './src/index.mjs';

const schema = {
  orders: { cascadeSoftDelete: [{ table: 'orderItems', foreignKey: 'orderId' }] },
  orderItems: {},
};
const db = new InMemoryDb(schema);
db.insert('orders', { id: 'o1', status: 'open', total: 100, meta: { tag: 'a' } });
db.insert('orderItems', { id: 'i1', orderId: 'o1', sku: 'SKU1' });
db.insert('orderItems', { id: 'i2', orderId: 'o1', sku: 'SKU2' });
db.insert('orderItems', { id: 'i3', orderId: 'o2', sku: 'SKU3' });

let blockFlush = false;
let afterFlushCount = 0;
const uow = new UnitOfWork(db, {
  beforeFlush: () => { if (blockFlush) throw new Error('hook-veto'); },
  afterFlush: () => { afterFlushCount++; },
});

// 1. Partial dirty-field update only sends changed keys
const o1 = uow.find('orders', 'o1');
o1.status = 'paid';
await uow.flush();
assert.equal(db.updateLog.length, 1);
assert.deepEqual(db.updateLog[0].patch, { status: 'paid' }, 'must emit partial patch only: ' + JSON.stringify(db.updateLog[0].patch));
assert.equal(afterFlushCount, 1);

// Second flush with no edits emits zero updates
await uow.flush();
assert.equal(db.updateLog.length, 1, 'clean flush emitted spurious update');

// 2. Hook failure rolls back DB and leaves UoW cleanly reusable (no duplicate insert!)
const afterBeforeFail = afterFlushCount;
blockFlush = true;
uow.persist('orders', { id: 'o2', status: 'draft', total: 50 });
o1.total = 200;
await assert.rejects(() => uow.flush(), /hook-veto/);
assert.equal(db.get('orders', 'o2'), null, 'failed flush persisted o2');
assert.equal(db.get('orders', 'o1').total, 100, 'failed flush mutated o1 in DB');
assert.equal(afterFlushCount, afterBeforeFail, 'afterFlush must not run on failed flush');

blockFlush = false;
await uow.flush();
assert.equal(db.get('orders', 'o2')?.status, 'draft', 'retry flush after hook fix lost o2');
assert.equal(db.get('orders', 'o1')?.total, 200, 'retry flush lost o1 dirty edit');

// 3. Nested transactional rollback reverts BOTH DB AND Identity Map entity state!
await uow.transactional(async () => {
  const o = uow.find('orders', 'o1');
  o.meta.tag = 'outer';
  await uow.flush();

  await assert.rejects(() => uow.transactional(async () => {
    const innerO = uow.find('orders', 'o1');
    innerO.meta.tag = 'inner-bad';
    innerO.total = 999;
    uow.persist('orders', { id: 'o3', status: 'temp', total: 1 });
    await uow.flush();
    assert.equal(db.get('orders', 'o3')?.status, 'temp');
    throw new Error('inner-abort');
  }), /inner-abort/);

  // After inner rollback, BOTH DB and managed entity o1 must show 'outer' / 200, NOT 'inner-bad' / 999!
  assert.equal(db.get('orders', 'o3'), null, 'inner rollback failed to revert DB insert o3');
  assert.equal(db.get('orders', 'o1').total, 200, 'inner rollback failed to revert DB update o1');
  assert.equal(uow.find('orders', 'o1').total, 200, 'inner rollback failed to revert IdentityMap o1.total!');
  assert.equal(uow.find('orders', 'o1').meta.tag, 'outer', 'inner rollback failed to revert nested IdentityMap field!');
});
assert.equal(db.get('orders', 'o1').meta.tag, 'outer');

// 4. Cascade soft-delete covers BOTH loaded (i1) and unloaded (i2) children, leaves i3 untouched
const loadedItem = uow.find('orderItems', 'i1');
assert.ok(loadedItem);
uow.remove('orders', uow.find('orders', 'o1'));
await uow.flush();
assert.equal(uow.find('orders', 'o1'), null, 'soft-deleted order still returned by find');
assert.ok(uow.find('orders', 'o1', { includeDeleted: true })?.deletedAt, 'includeDeleted must return soft-deleted row');
assert.equal(uow.find('orderItems', 'i1'), null, 'loaded child i1 not cascade soft-deleted');
assert.ok(db.get('orderItems', 'i2')?.deletedAt, 'unloaded child i2 not cascade soft-deleted in DB!');
assert.equal(db.get('orderItems', 'i3')?.deletedAt ?? null, null, 'unrelated child i3 was wrongly deleted');
console.log('ORACLE_OK');
`,
  },
];
