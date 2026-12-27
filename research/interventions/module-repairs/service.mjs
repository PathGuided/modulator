import { spawnSync } from 'node:child_process';

export const tasks = ['invoice','queue'];
export const api = 'src/index.mjs', support = 'src/resource.mjs', target = [api, support];
export function service(id) {
  const invoice = id === 'invoice';
  const [legacy, name, method] = invoice ?
    ['getInvoice','loadInvoice','fetchInvoice'] : ['queueTask','submitTask','postTask'];
  const body = 'export { ' + method + ' as ' + name + " } from './transport.mjs';";
  const lookup = invoice ? "export const schema = new URL('../schemas/invoice.json', import.meta.url);" :
    "export const suffix = key => key.trim().toLowerCase();";
  const original = invoice ? "export const schema = './invoice.json';" :
    "export const suffix = key => key.trim();";
  const consumer = invoice ? 'jobs/billing.mjs' : 'jobs/worker.mjs';
  const transport = invoice ? 'fetch' : 'publish';
  const files = {
    [api]: body.replace(name,legacy), [support]: original,
    [consumer]: "import { " + legacy + " } from '../src/index.mjs';\nexport const run = key => " + legacy + "(key);",
    'src/transport.mjs': 'export const ' + method + ' = key => ({ kind: "' + transport + '", key });',
    'package.json': '{"type":"module"}',
    ...(invoice ? { 'schemas/invoice.json': '{"type":"object"}' } : {}),
  };
  const request = 'Expose ' + name + ' in src/index.mjs as the new name for ' + method +
    ', preserving ' + legacy + ' as a direct re-export of the same binding. Existing jobs must keep working. In src/resource.mjs ' +
    (invoice ? 'export schema as a module-relative URL to schemas/invoice.json, independent of the working directory.' :
      'make suffix trim the key then call toLowerCase on it.') +
    ' Keep this a minimal patch, with no other exports, helpers or changes to consumers. Files: ' + Object.keys(files).join(', ') + '.';
  return { request, files, lookup, legacy, method, name, edits: { [api]: body,
    [support]: invoice ? lookup : lookup.replace('();','(;') } };
}

export function parse(text) {
  const r = spawnSync(process.execPath, ['--input-type=module','--check'], { env:{}, input:text, encoding:'utf8' });
  if (r.status === 0 && !r.error) return true;
  if (!r.error && r.status === 1 && /^SyntaxError:/m.test(r.stderr)) return false;
  throw Error('Parser unavailable');
}

export function grade(p, files) {
  const syntax = target.every(path => parse(files[path]));
  const names = [];
  const rest = files[api].replace(/export\s*\{([^{}]*)\}\s*from\s*(['"])\.\/transport\.mjs\2\s*;?/g, (_, entries) => {
    for (const entry of entries.split(',')) {
      if (!entry.trim()) continue;
      const [source, alias] = entry.trim().split(/\s+as\s+/);
      names.push(source === p.method ? alias : null);
    }
    return '';
  });
  const exportsOk = rest.trim() === '' && names.length === 2 && names.includes(p.legacy) && names.includes(p.name);
  const compact = s => s.replace(/"\.\.\/schemas\/invoice\.json"/g,"'../schemas/invoice.json'").replace(/\(key\)/g,'key')
    .replace(/\s/g,'').replace(/;$/,'');
  const located = !p.lookup.includes('import.meta.url') || /(['"])\.\.\/schemas\/invoice\.json\1/.test(files[support]);
  const resourceOk = located && compact(files[support]) === compact(p.lookup);
  return { syntax, exportsOk, resourceOk, mark: syntax && exportsOk && resourceOk ? 'P' : 'F' };
}
