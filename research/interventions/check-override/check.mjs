import assert from 'node:assert/strict';
import { binaries, detect, probe, versions } from './probe.mjs';

const valid = 'src/one.ts(5,7): error TS2322: incompatible';
assert(detect(valid, 'src/one.ts', 5, 2322));
for (const text of [valid.replace('one', 'other'), valid.replace('5,', '7,'), valid.replace('2322', '2304'),
  'error TS2322: invalid', 'prefix ' + valid]) assert(!detect(text, 'src/one.ts', 5, 2322));

const config = { compilerOptions: { target: 'es2022', types: [], lib: ['es5'], skipLibCheck: true, strict: true } };
for (const [i, bin] of binaries().entries()) {
  for (const args of [[], ['--noCheck', 'false']]) {
    const files = { 'tsconfig.json': JSON.stringify(config), 'package.json': '{"private":true}' };
    const edits = {};
    for (const path of ['src/am.ts','src/pm.ts']) {
      files[path] = 'export const length = 5;\n';
      edits[path] = 'export const length = Math.round(7);\n';
    }
    const r = probe(bin, { files, edits, args });
    console.log(versions[i], args, r);
    assert(r.reference.every(Boolean) && r.challenge);
    assert.equal(r.stock, !args.length);
  }
}
