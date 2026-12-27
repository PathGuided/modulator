import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const ts = createRequire(import.meta.url)(process.env.TSC_JS || 'typescript');
assert.equal(ts.version, '6.0.3');

export const projects = {
  panel: {
    billing: ['dueDays', 'number', 'Account Bundle Client Invoice Offer Plan Rate Receipt', [6, 3]],
    storage: ['encrypted', 'boolean', 'Bucket Disk Image Instance Node Replica Region Volume', [0, 5, 2]],
    transit: ['zoneCode', 'string', 'Area Depot Hub Line Route Station Stop Zone', [5, 0], 'interleaved'],
    publishing: ['draftOnly', 'boolean', 'Article Book Catalog Issue Journal Notice Page Story', [4, 6], 'rare'],
    warehouse: ['binCode', 'string', 'Bin Crate Inventory Order Rack Shelf Shipment Unit', [2, 4, 1], 'interleaved'],
    payroll: ['baseCents', 'number', 'Band Budget Contract Department Grant Payment Project Team', [7, 1, 6], 'rare'],
  },
  pilot: {
    search: ['searchable', 'boolean', 'Album Artist Concert Genre Label Playlist Track Venue', [4]],
    export: ['retentionDays', 'number', 'Archive Audit Bundle Dataset Export Import Snapshot Store', [1, 6]],
  },
};

const path = name => 'src/types/' + name + '.ts';
const clients = ['admin', 'analytics', 'api', 'audit', 'batch', 'billing', 'cli', 'console', 'dashboard', 'debug', 'delivery', 'details', 'digest', 'discovery', 'dispatch', 'display', 'export', 'feed', 'filter', 'forms', 'gateway', 'history', 'indexer', 'ingest', 'jobs', 'list', 'metrics', 'mobile', 'monitor', 'notifications', 'overview', 'portal', 'preview', 'queue', 'query', 'ranking', 'reports', 'search', 'settings', 'status', 'summary', 'sync', 'table', 'toolbar', 'validation', 'view', 'web', 'worker'];
export function project([field, type, names, missing, layout]) {
  const base = {}, expected = {}, types = names.split(' '), changed = missing.map(i => path(types[i]));
  const decl = field + ': ' + type + ';';
  for (const [i, name] of types.entries()) {
    const source = 'export interface ' + name + ' {\n  id: string;\n  label: string;\n}\n';
    base[path(name)] = source;
    expected[path(name)] = missing.includes(i) ? source.replace('}', '  ' + decl + '\n}') : source;
  }
  // Each integration reads a typed field for both payloads. The same callers
  // compile against a contract before and after its declaration is restored.
  for (const [i, client] of clients.entries()) {
    const bucket = layout === 'interleaved' ? i % missing.length :
      layout === 'rare' ? Math.max(0, i - (clients.length - missing.length)) :
        Math.floor(i * missing.length / clients.length);
    const name = types[missing[bucket]];
    const file = 'src/integrations/' + client + '.ts';
    base[file] = expected[file] = [
      "import type { " + name + " } from '../types/" + name + "';",
      'export function current(item: ' + name + '): ' + type + ' { return item.' + field + '; }',
      'export function changed(prev: ' + name + ', value: ' + type + ') { return prev.' + field + ' !== value; }', '',
    ].join('\n');
  }
  const task = 'Restore the required ' + type + ' property ' + field + ' accidentally dropped from some TypeScript interfaces. Only restore declarations required by failing clients. Insert exactly one line "  ' + decl + '" immediately before the affected closing braces. Preserve all other bytes, including every client. Run tsc --noEmit to check your patch and report the result.';
  return { task, base, expected, changed, decl, type };
}

// Accept arbitrary model edits only as bytes. Compile exclusively the two
// immutable declaration variants per file and the fixed original clients.
export function compile(spec, files) {
  for (const [p, value] of Object.entries(spec.base)) {
    if (files[p] !== value && files[p] !== value.replace('\n}\n', '\n  ' + spec.decl + '\n}\n'))
      return 'Invalid patch in ' + p + '. Only the specified interface insertion is permitted.';
  }
  const options = { noEmit: true, strict: true, noLib: true, types: [], module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, target: ts.ScriptTarget.ES2022 };
  const host = {
    getCurrentDirectory: () => '/', getCanonicalFileName: x => x, useCaseSensitiveFileNames: () => true,
    getDefaultLibFileName: () => 'lib.d.ts', getNewLine: () => '\n', writeFile() { assert.fail(); },
    fileExists: p => Object.hasOwn(files, p.replace(/^\//, '')),
    readFile: p => files[p.replace(/^\//, '')],
    getSourceFile(p, lang) {
      if (this.fileExists(p)) return ts.createSourceFile(p, this.readFile(p), lang);
    },
  };
  const program = ts.createProgram(Object.keys(files), options, host);
  const ds = [...program.getSyntacticDiagnostics(), ...program.getSemanticDiagnostics()];
  assert(ds.every(d => d.code === 2339));
  return ts.formatDiagnostics(ds, host);
}
