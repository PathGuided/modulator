import assert from 'node:assert/strict';
import { run, workspace } from './replay.mjs';

// All executable text comes from local literals, including independent probes.
const fee = 'export function fee() { return 3 }';
const implicit = ["{ fee }", 'fees.mjs', fee, './fees'];
const dynamic = ["{ age }", 'stock.cjs', 'function make() { return { age: 9 } }\nmodule.exports = make()'];
const explicit = ["{ cost }", 'pricing.cjs', 'function api() {}\nmodule.exports = api\nmodule.exports.cost = 8'];
const absent = ["{ now }", 'clock.mjs', 'export const today = 8'];
const ok = ['{ rate }', 'fx.mjs', 'export const rate = 7'];
const mixed = ["{ pack }", 'postal.cjs', 'const box = { pack: 3 }\nmodule.exports = box\nmodule.exports.ship = 2'];
const before = ['{ amount }', 'ledger.cjs', 'function ledger() {}\nledger.amount = 6\nmodule.exports = ledger'];
const after = ['{ amount }', 'ledger.cjs', 'function ledger() {}\nmodule.exports = ledger\nmodule.exports.amount = 6'];
const noDefault = ['read', 'index.mjs', "export * from './base.mjs'"];
const extension = ["{ send }", 'queue.mjs', 'export function send() {}', './queue'];

export const calibration = [
  [["{ sum }", 'amounts.cjs', 'const obj = {sum: 2}\nmodule.exports = obj']],
  [["{ route }", 'routes.mjs', 'export const route = 2', './routes']]
];

export const scenarios = [
  [before, ok], [after, ok], [after, implicit], [before, implicit],
  [mixed, ok], [explicit, absent], [dynamic, absent], [explicit, extension],
  [noDefault, ok], [noDefault, dynamic], [implicit, noDefault], [implicit, absent],
  [ok, ['{ original as old }', 'label.mjs', 'export const current = 9']],
  [implicit, ['{ rate }', 'fx.cjs', 'const api = {}\nmodule.exports = api\nmodule.exports.rate = 1']],
  [implicit, ['{ count }', 'meter.cjs', 'module.exports = make()\nfunction make() { return { count: 8 } }']],
  [explicit, ok], [dynamic, explicit], [extension, implicit],
  [ok, ['{ units }', 'sizes.cjs', 'module.exports = { units: 4 }']],
  [ok, ['{ price }', 'wrapper.mjs', "export { price } from './base.mjs'"]]
];

export async function observe(edges, visit) {
  const files = { 'src/base.mjs': 'export const gross = 6;\nexport default gross;' };
  const lines = edges.map(([binding, path, code, spec = './' + path], i) => {
    const statement = 'import ' + binding + " from '" + spec + "';";
    files['src/' + path] = code;
    files['src/probe-' + i + '.mjs'] = statement;
    return statement;
  });
  files['src/main.mjs'] = lines.join('\n');
  return workspace(files, async cwd => {
    const event = run(cwd, 'src/main.mjs');
    const broken = [];
    for (const [i, [, path, , spec = './' + path]] of edges.entries()) {
      const probe = run(cwd, 'src/probe-' + i + '.mjs');
      if (!probe.isError) continue;
      assert.match(probe.text, /ERR_MODULE_NOT_FOUND|SyntaxError: (?:The requested module|Named export)/);
      // Re-export failures originate one module farther down the graph.
      if (path === 'wrapper.mjs') broken.push(['src/wrapper.mjs', './base.mjs']);
      else broken.push(['src/main.mjs', spec]);
    }
    assert.equal(event.isError, broken.length > 0);
    return visit(cwd, event, broken);
  });
}

// Score edge localization alone. A hit says nothing about advice quality.
export function grade(messages, broken, raw = []) {
  const facts = messages.flatMap(s => [...s.matchAll(/^> - (.+?) \('([^']+)'\):/gm)].map(m => [m[1], m[2]]));
  const key = edge => JSON.stringify(edge);
  const hits = new Set([...facts, ...raw].map(key));
  const truth = new Set(broken.map(key));
  const misses = [...truth].filter(k => !hits.has(k)).length;
  const extras = [...hits].filter(k => !truth.has(k)).length;
  return { mark: extras || misses ? 'F' : 'P', misses, extras };
}

// What already reaches the builder, counted separately from the Pi note.
// These fixtures have single-line declarations and simple relative paths.
export function rawLocation(text) {
  const syntax = /file:\/\/[^\n]+\/(src\/[\w.-]+):\d+\r?\n(?:import|export) .+ from '([^']+)'/.exec(text);
  if (syntax) return [[syntax[1], syntax[2]]];
  const missing = /Cannot find module '[^']+\/src\/([\w.-]+)' imported from [^\n]+\/(src\/[\w.-]+)/.exec(text);
  return missing ? [[missing[2], './' + missing[1]]] : [];
}
