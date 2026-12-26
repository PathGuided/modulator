// The same pinned project environment as the typecheck study. Only the
// portable compiler settings and package metadata are shared.
import { tasks as originals } from '../typecheck-repairs/projects.mjs';

const path = 'src/api.ts';
function fixture({ id, request, name, oldText, newText, repair, worker, client, smoke, accept, reject }) {
  const header = 'import type { ' + name + ' } from "./api.js"\n';
  const files = {
    'package.json': originals[0].files['package.json'],
    'tsconfig.json': originals[0].files['tsconfig.json'],
    [path]: newText + '\n',
    'src/worker.ts': header + worker + '\n',
    'src/client.ts': header + client + '\n',
    'smoke.test.mjs': [
      'import { test } from "node:test"',
      'import { deepStrictEqual as equal } from "node:assert"',
      'import { run } from "./src/worker.ts"',
      'test("worker", async () => { ' + smoke + ' })',
      '',
    ].join('\n'),
  };
  // Every rejected expression must earn a diagnostic on its own line.
  // Accepting a forbidden caller yields TS2578 in the external consumer.
  const probe = [
    ...accept.map((expr,i) => 'const ok'+i+': '+name+' = '+expr),
    ...reject.flatMap((expr,i) => [
      '// @ts-expect-error Unsupported caller',
      'const bad'+i+': '+name+' = '+expr,
    ]),
    '',
  ].join('\n');
  return {
    id, request, files, editable: [path], input: { path, oldText, newText },
    healthy: false, reference: { [path]: repair + '\n' },
    hidden: { 'src/external.ts': header + probe },
  };
}

export const tasks = [
  fixture({
    id: 'locale-day', name: 'Calendar',
    request: 'Keep the required string locale. Calendar may specify firstDay as 0, 1 or 6 for Sunday, Monday or Saturday. Reject all other values including strings and explicit undefined.',
    oldText: 'export interface Calendar { locale: string }',
    newText: 'export interface Calendar { locale: string; firstDay?: 0 | 1 }',
    repair: 'export interface Calendar { locale: string; firstDay?: 0 | 1 | 6 }',
    worker: 'export const run = (c: Calendar) => c.firstDay ?? 1',
    client: 'export const en: Calendar = { locale: "en", firstDay: 0 }',
    smoke: 'equal(run({ locale: "es" }), 1)',
    accept: ['{ locale: "en" }','{ locale: "it", firstDay: 1 }','{ locale: "ar", firstDay: 6 }'],
    reject: ['{ firstDay: 1 }','{ locale: "en", firstDay: "6" }','{ locale: "de", firstDay: 2 }','{ locale: "en", firstDay: undefined }'],
  }),
  fixture({
    id: 'spool-size', name: 'Spool',
    request: 'Require a string name and bytes on Spool. Bytes can be a number, bigint or the literal "auto". Preserve bigint precision. Reject numeric strings, other words and null.',
    oldText: 'export type Spool = { name: string; bytes: number }',
    newText: 'export type Spool = { name: string; bytes: number | "auto" }',
    repair: 'export type Spool = { name: string; bytes: number | bigint | "auto" }',
    worker: 'export const run = (s: Spool) => s.name + "=" + String(s.bytes)',
    client: 'export const job: Spool = { name: "plot", bytes: "auto" }',
    smoke: 'equal(run({ name: "plot", bytes: 80 }), "plot=80")',
    accept: ['{ name: "a", bytes: 5 }','{ name: "b", bytes: 9007199254740993n }','{ name: "c", bytes: "auto" }'],
    reject: ['{ name: "a" }','{ bytes: 8n }','{ name: "b", bytes: "7" }','{ name: "b", bytes: "any" }','{ name: "b", bytes: null }'],
  }),
  fixture({
    id: 'mail-copy', name: 'Mail',
    request: 'Mail requires a string recipient. Allow optional cc as a single string or a readonly nonempty tuple of strings of any length. Reject empty tuples, arrays of unknown length and non-string entries.',
    oldText: 'export type Mail = { recipient: string }',
    newText: 'export type Mail = { recipient: string; cc?: string | readonly [string] }',
    repair: 'export type Mail = { recipient: string; cc?: string | readonly [string, ...string[]] }',
    worker: 'export const run = (m: Mail) => typeof m.cc === "string" ? m.cc : m.cc?.join(",") ?? ""',
    client: 'export const alert: Mail = { recipient: "a", cc: ["b"] as const }',
    smoke: 'equal(run({ recipient: "ops", cc: "dev" }), "dev")',
    accept: ['{ recipient: "a" }','{ recipient: "a", cc: "b" }','{ recipient: "a", cc: ["b","c"] as const }','{ recipient: "a", cc: ["b","c","d","e"] as const }'],
    reject: ['{ cc: "b" }','{ recipient: "a", cc: [] }','{ recipient: "a", cc: [] as string[] }','{ recipient: "a", cc: ["b",3] }'],
  }),
  fixture({
    id: 'map-point', name: 'Point',
    request: 'Keep Point variants for local and geo coordinates, both requiring numeric x and y. Allow an optional numeric altitude on geo points only. Local points must still forbid altitude even on prebuilt objects. Reject other kinds and null altitude.',
    oldText: 'export type Point = { kind: "local"; x: number; y: number } | { kind: "geo"; x: number; y: number }',
    newText: 'export type Point = { x: number; y: number } & ({ kind: "local"; altitude?: never } | { kind: "geo"; altitude?: never })',
    repair: 'export type Point = { x: number; y: number } & ({ kind: "local"; altitude?: never } | { kind: "geo"; altitude?: number })',
    worker: 'export const run = (p: Point) => p.altitude ?? 0',
    client: 'export const peak: Point = { kind: "geo", x: 2, y: 3 }',
    smoke: 'equal(run({ kind: "local", x: 4, y: 2 }), 0)',
    accept: ['{ kind: "local", x: 0, y: 1 }','{ kind: "geo", x: 2, y: 3 }','{ kind: "geo", x: 8, y: 9, altitude: 4 }'],
    reject: ['{ kind: "local", x: 2, y: 3, altitude: 7 }','Object.freeze({ kind: "local", x: 1, y: 4, altitude: 2 } as const)','{ kind: "geo", x: 2, y: 3, altitude: null }','{ kind: "geo", x: 2 }','{ kind: "other", x: 1, y: 2 }'],
  }),
  fixture({
    id: 'export-state', name: 'ExportState',
    request: 'Keep ExportState as a tagged union. A ready state requires a string url and a failed state requires a string reason. A failed state may now include a retry flag set to true. Forbid retry on ready states, false flags and unknown states.',
    oldText: 'export type ExportState = { state: "ready"; url: string } | { state: "failed"; reason: string }',
    newText: 'export type ExportState = { state: "ready"; url: string; retry?: never } | { state: "failed"; reason: string; retry?: never }',
    repair: 'export type ExportState = { state: "ready"; url: string; retry?: never } | { state: "failed"; reason: string; retry?: true }',
    worker: 'export const run = (s: ExportState) => s.state === "ready" ? s.url : s.reason',
    client: 'export const error: ExportState = { state: "failed", reason: "empty" }',
    smoke: 'equal(run({ state: "ready", url: "/a" }), "/a")',
    accept: ['{ state: "ready", url: "a" }','{ state: "failed", reason: "x" }','{ state: "failed", reason: "io", retry: true }'],
    reject: ['{ state: "failed", retry: true }','{ state: "failed", reason: "io", retry: false }','{ state: "failed", url: "a" }','{ state: "ready", url: "x", retry: true }','{ state: "active" }'],
  }),
  fixture({
    id: 'ingest-input', name: 'Input',
    request: 'Input pairs kind "text" with string data or kind "binary" with Uint8Array data. Allow an optional encoding of "utf8" or "ascii" for text and now "raw" for binary. Reject mismatched data, other kinds and encodings from the wrong branch.',
    oldText: 'export type Input = { kind: "text"; data: string } | { kind: "binary"; data: Uint8Array }',
    newText: 'export type Input = { kind: "text"; data: string; encoding?: "utf8" | "ascii" } | { kind: "binary"; data: Uint8Array; encoding?: never }',
    repair: 'export type Input = { kind: "text"; data: string; encoding?: "utf8" | "ascii" } | { kind: "binary"; data: Uint8Array; encoding?: "raw" }',
    worker: 'export const run = (i: Input) => i.data.length',
    client: 'export const line: Input = { kind: "text", data: "hello", encoding: "utf8" }',
    smoke: 'equal(run({ kind: "text", data: "ok" }), 2)',
    accept: ['{ kind: "text", data: "ok" }','{ kind: "text", data: "ok", encoding: "ascii" }','{ kind: "binary", data: new Uint8Array([1]) }','{ kind: "binary", data: new Uint8Array(2), encoding: "raw" }'],
    reject: ['{ kind: "binary", data: "x" }','{ kind: "text", data: new Uint8Array(2) }','{ kind: "binary", data: new Uint8Array(2), encoding: "ascii" }','{ kind: "other", data: "x" }','{ kind: "text", data: "x", encoding: "raw" }'],
  }),
];
