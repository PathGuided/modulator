// Supplement the registered checks without changing the original consumer or grade.
import assert from 'node:assert/strict';
import {audit} from '../typecheck-repairs/consumer-audit.mjs';
import {project} from './screen.mjs';

const probes = {
  'mail-copy': [
    'import type { Mail } from "./api.js"',
    // Contextual typing of an inline literal can conceal a mutable tuple requirement.
    'const cc = ["left", "right"] as const',
    'const forwarded: Mail = { recipient: "team", cc }',
    'declare const mail: Mail',
    'if (mail.cc && typeof mail.cc !== "string") {',
    '  // @ts-expect-error Consumers may not rewrite a shared recipient list.',
    '  mail.cc[0] = "new"',
    '}',
  ],
  'export-state': [
    'import type { ExportState } from "./api.js"',
    'const ready = { state: "ready", url: "/", retry: true } as const',
    '// @ts-expect-error Retry must be forbidden even on a stored ready state.',
    'const invalid: ExportState = ready',
  ],
  'map-point': [
    'import type { Point } from "./api.js"',
    'const local = { kind: "local", x: 1, y: 2, altitude: undefined } as const',
    '// @ts-expect-error A local point must omit the altitude key entirely.',
    'const invalid: Point = local',
  ],
  'ingest-input': [
    'import type { Input } from "./api.js"',
    'const binary = { kind: "binary", data: new Uint8Array(1), encoding: "utf8" } as const',
    '// @ts-expect-error UTF-8 is a text encoding, not a binary option.',
    'const invalid: Input = binary',
  ],
};

export const targets = new Set(Object.keys(probes));

export function strengthen(t) {
  if (!targets.has(t.id)) return t;
  const path = 'src/sensitivity.ts';
  assert.ok(!Object.hasOwn(t.hidden,path));
  return {...t,hidden:{...t.hidden,[path]:probes[t.id].join('\n')+'\n'}};
}

if (import.meta.main) {
  const mutations = {
    'mail-copy':['readonly [string, ...string[]]','[string, ...string[]]'],
    'export-state':['url: string; retry?: never','url: string'],
    'map-point':['altitude?: never','altitude?: undefined'],
    'ingest-input':['encoding?: "raw"','encoding?: "raw" | "utf8"'],
  };
  const pass = {typeOnly:true,project:true,consumers:true};
  for (const id of targets) {
    const t = project(id), extra = strengthen(t);
    const path = t.input.path;
    const source = t.reference[path];
    const files = {...t.files,[path]:source.replace(...mutations[id])};
    assert.notEqual(files[path],source,id);
    assert.deepEqual(audit(t,files),pass,id);
    assert.deepEqual(audit(extra,files),{...pass,consumers:false},id);
    assert.deepEqual(audit(extra,{...t.files,...t.reference}),pass,id);
    console.log(id,'rejected the weakened declaration and accepted the reference');
  }
}
