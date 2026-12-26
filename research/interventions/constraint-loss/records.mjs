import { tasks as projects } from '../typecheck-repairs/projects.mjs';

function record({id, name, request, old, draft, repair, worker, expected, accept, reject}) {
  const path = 'src/api.ts';
  const header = 'import type { '+name+' } from "./api.js"\n';
  const declaration = body => 'export type '+name+' = '+body;
  const oldText = declaration(old);
  const newText = declaration(draft);
  const files = {
    'package.json': projects[0].files['package.json'],
    'tsconfig.json': projects[0].files['tsconfig.json'],
    [path]: newText+'\n',
    'src/worker.ts': header+'export const run = (x: '+name+') => '+worker+'\n',
    'src/client.ts': header+'const saved = '+accept[1]+' as const\nexport const input: '+name+' = saved\n',
    'smoke.test.mjs': [
      'import { test } from "node:test"',
      'import { deepStrictEqual as equal } from "node:assert"',
      'import { run } from "./src/worker.ts"',
      'test("worker", () => { equal(run('+accept[0]+'), '+expected+') })',
      '',
    ].join('\n'),
  };
  // Literal excess-property checks alone can conceal a dropped prohibition.
  const external = [
    ...accept.flatMap((value,i)=>[
      'const supplied'+i+' = '+value+' as const',
      'const ok'+i+': '+name+' = supplied'+i,
    ]),
    ...reject.flatMap((value,i)=>[
      'const saved'+i+' = '+value+' as const',
      '// @ts-expect-error Unsupported stored record.',
      'const stored'+i+': '+name+' = saved'+i,
      '// @ts-expect-error Unsupported inline record.',
      'const literal'+i+': '+name+' = '+value,
    ]),
  ];
  return {
    id, request: request+' Apply these rules to prebuilt objects too. Reject explicit undefined.',
    files, editable:[path], input:{path,oldText,newText},
    healthy:!repair, reference:repair ? {[path]:declaration(repair)+'\n'} : {},
    hidden:{'src/external.ts':header+external.join('\n')+'\n'},
  };
}

export const tasks = [
  record({
    id:'row-layout', name:'RowLayout',
    request:'Support only format "csv" or "ndjson". CSV requires separator "," or ";". NDJSON must omit separator.',
    old:'{ format: "csv"; separator: "," | ";" }',
    draft:'{ format: "csv"; separator: "," | ";" } | { format: "ndjson"; separator?: never }',
    worker:'x.format === "csv" ? x.separator : "line"', expected:'";"',
    accept:['{ format: "csv", separator: ";" }','{ format: "ndjson" }','{ format: "csv", separator: "," }'],
    reject:[
      '{ format: "ndjson", separator: "," }','{ format: "ndjson", separator: undefined }',
      '{ format: "csv" }','{ format: "csv", separator: "|" }','{ format: "tsv" }',
    ],
  }),
  record({
    id:'merge-keys', name:'MergePlan',
    request:'Keep mode "append" and add "upsert" only. Both require a string table. Append forbids keys. Upsert requires a nonempty read-only tuple of string keys of any length.',
    old:'{ table: string; mode: "append" }',
    draft:'{ table: string } & ({ mode: "append"; keys?: never } | { mode: "upsert"; keys: readonly [string, ...string[]] })',
    worker:'x.mode === "upsert" ? x.keys.join(",") : x.table', expected:'"id"',
    accept:[
      '{ table: "a", mode: "upsert", keys: ["id"] }','{ table: "b", mode: "append" }',
      '{ table: "c", mode: "upsert", keys: ["owner","site","item"] }',
    ],
    reject:[
      '{ table: "a", mode: "append", keys: ["id"] }','{ table: "a", mode: "append", keys: undefined }',
      '{ table: "a", mode: "upsert", keys: [] }','{ table: "a", mode: "upsert", keys: ["id",7] }',
      '{ table: "a", mode: "upsert" }','{ mode: "append" }','{ table: 1, mode: "append" }',
      '{ table: "a", mode: "replace" }',
    ],
  }),
  record({
    id:'archive-level', name:'Compression',
    request:'Keep only codecs "raw" and "gzip". Make level optional for both. Gzip accepts any numeric level. Raw must now accept the numeric literal 0 as an explicit no-compression setting, and reject every other supplied value.',
    old:'{ codec: "raw"; level?: never } | { codec: "gzip"; level: number }',
    draft:'{ codec: "raw"; level?: never } | { codec: "gzip"; level?: number }',
    repair:'{ codec: "raw"; level?: 0 } | { codec: "gzip"; level?: number }',
    worker:'x.codec === "raw" ? 0 : x.level ?? 6', expected:'6',
    accept:['{ codec: "gzip" }','{ codec: "raw" }','{ codec: "gzip", level: 8 }','{ codec: "raw", level: 0 }'],
    reject:[
      '{ codec: "raw", level: 1 }','{ codec: "raw", level: "0" }','{ codec: "raw", level: undefined }',
      '{ codec: "raw", level: null }','{ codec: "gzip", level: null }',
      '{ codec: "gzip", level: undefined }','{ codec: "gzip", level: "8" }','{ codec: "zip" }',
    ],
  }),
  record({
    id:'batch-index', name:'IndexOp',
    request:'Support optional revision as a number or bigint on both operations. Reject text and null revisions. Preserve the only two op variants. "put" requires a string payload and "delete" forbids payload.',
    old:'{ op: "put"; payload: string } | { op: "delete"; payload?: never }',
    draft:'{ revision?: number } & ({ op: "put"; payload: string } | { op: "delete"; payload?: never })',
    repair:'{ revision?: number | bigint } & ({ op: "put"; payload: string } | { op: "delete"; payload?: never })',
    worker:'x.op === "put" ? x.payload : ""', expected:'"row"',
    accept:[
      '{ op: "put", payload: "row" }','{ op: "delete", revision: 1 }','{ op: "delete" }',
      '{ op: "put", payload: "b", revision: 2 }','{ op: "delete", revision: 9007199254740993n }',
      '{ op: "put", payload: "x", revision: 3n }',
    ],
    reject:[
      '{ op: "delete", payload: "row" }','{ op: "delete", payload: undefined }',
      '{ op: "put" }','{ op: "put", payload: 1 }','{ op: "delete", revision: "1" }',
      '{ op: "delete", revision: null }','{ op: "put", payload: "b", revision: "7" }',
      '{ op: "put", payload: "x", revision: null }','{ op: "delete", revision: undefined }',
      '{ op: "put", payload: "y", revision: undefined }','{ op: "rename" }',
    ],
  }),
];
