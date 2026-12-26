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
    id: 'search-cursor', name: 'Search',
    request: 'Keep a required string query on Search. Allow a string cursor named before or after, or neither for the first page. Reject both together and reject explicit undefined cursors.',
    oldText: 'export type Search = { query: string }',
    newText: 'export type Search = { query: string; before?: string; after?: string }',
    repair: 'export type Search = { query: string } & ({ before?: string; after?: never } | { before?: never; after?: string })',
    worker: 'export const run = (s: Search) => s.query + ":" + (s.before ?? s.after ?? "first")',
    client: 'export const next: Search = { query: "tea", after: "r7" }',
    smoke: 'equal(run({ query: "tea", before: "r3" }), "tea:r3")',
    accept: ['{ query: "x" }','{ query: "x", before: "a" }','{ query: "x", after: "b" }'],
    reject: ['{ query: "x", before: "a", after: "b" }','{ before: "a" }','{ query: "x", after: undefined }','{ query: "x", before: 4 }'],
  }),
  fixture({
    id: 'paint-rgb', name: 'Paint',
    request: 'Keep the string name mandatory on Paint. Add optional channels as a readonly RGB or RGBA tuple. Accept exactly three or four numbers. Reject arbitrary arrays and all other lengths.',
    oldText: 'export type Paint = { name: string }',
    newText: 'export type Paint = { name: string; channels?: readonly number[] }',
    repair: 'export type Paint = { name: string; channels?: readonly [number, number, number, number?] }',
    worker: 'export const run = (p: Paint) => p.channels?.join(",") ?? p.name',
    client: 'export const ink: Paint = { name: "black", channels: [0,0,0] as const }',
    smoke: 'equal(run({ name: "white", channels: [1,1,1,1] }), "1,1,1,1")',
    accept: ['{ name: "blue" }','{ name: "red", channels: [1,0,0] as const }','{ name: "red", channels: [1,0,0,1] as const }'],
    reject: ['{ channels: [1,1,1] }','{ name: "x", channels: [1,2] }','{ name: "x", channels: [1,2,3,4,5] }','{ name: "x", channels: [] as number[] }','{ name: "x", channels: [1,2,"3"] }'],
  }),
  fixture({
    id: 'metric-key', name: 'Metric',
    request: 'Keep value required and numeric on Metric. Add an optional key that must start with the case-sensitive prefix "tag:". Any string suffix including the empty string is valid. Reject unprefixed strings.',
    oldText: 'export interface Metric { value: number }',
    newText: 'export interface Metric { value: number; key?: string }',
    repair: 'export interface Metric { value: number; key?: `tag:${string}` }',
    worker: 'export const run = (m: Metric) => (m.key ?? "total") + "=" + m.value',
    client: 'export const rate: Metric = { value: 3, key: "tag:ok" }',
    smoke: 'equal(run({ value: 8 }), "total=8")',
    accept: ['{ value: 5 }','{ value: 2, key: "tag:" }','{ value: 0, key: "tag:west:1" }'],
    reject: ['{ key: "tag:x" }','{ value: "2" }','{ value: 3, key: "Tag:a" }','{ value: 2, key: "x" }','{ value: 1, key: "xtag:a" }'],
  }),
  fixture({
    id: 'archive-codec', name: 'Archive',
    request: 'Preserve the required string path on Archive. An optional decode callback must accept a Uint8Array and return a string synchronously. Reject promises, numeric results and decoders requiring text input.',
    oldText: 'export interface Archive { path: string }',
    newText: 'export interface Archive { path: string; decode?: (data: Uint8Array) => string | Promise<string> }',
    repair: 'export interface Archive { path: string; decode?: (data: Uint8Array) => string }',
    worker: 'export const run = (a: Archive) => a.decode?.(new Uint8Array([7])) ?? a.path',
    client: 'export const reader: Archive = { path: "a", decode: data => String(data.length) }',
    smoke: 'equal(run({ path: "a", decode: data => String(data[0]) }), "7")',
    accept: ['{ path: "a" }','{ path: "b", decode: (x: Uint8Array) => String(x[0]) }'],
    reject: ['{ decode: () => "x" }','{ path: "a", decode: async () => "x" }','{ path: "a", decode: () => 1 }','{ path: "a", decode: (s: string) => s }'],
  }),
  fixture({
    id: 'delivery-mode', name: 'Dispatch',
    request: 'Dispatch requires a string body. Keep immediate delivery with no other fields. Also allow mode "later" with a numeric at timestamp. Reject any other mode, a timestamp alone or a scheduled dispatch without a timestamp.',
    oldText: 'export type Dispatch = { body: string }',
    newText: 'export type Dispatch = { body: string; mode?: "later"; at?: number }',
    repair: 'export type Dispatch = { body: string } & ({ mode?: never; at?: never } | { mode: "later"; at: number })',
    worker: 'export const run = (d: Dispatch) => d.mode === "later" ? d.at : 0',
    client: 'export const notice: Dispatch = { body: "open", mode: "later", at: 90 }',
    smoke: 'equal(run({ body: "open" }), 0)',
    accept: ['{ body: "now" }','{ body: "soon", mode: "later", at: 123 }'],
    reject: ['{ mode: "later", at: 5 }','{ body: "x", mode: "later" }','{ body: "x", at: 5 }','{ body: "x", mode: "now" }','{ body: "x", mode: "later", at: "5" }'],
  }),
  fixture({
    id: 'route-params', name: 'Route',
    request: 'Keep Route as a readonly tuple accepting ["health"]. Add ["item", numericId]. Only these two shapes are valid. Reject a missing ID for item, an extra ID for health and other routes.',
    oldText: 'export type Route = readonly ["health"]',
    newText: 'export type Route = readonly ["health" | "item", number?]',
    repair: 'export type Route = readonly ["health"] | readonly ["item", number]',
    worker: 'export const run = (r: Route) => "/" + r.join("/")',
    client: 'export const page: Route = ["item", 4] as const',
    smoke: 'equal(run(["health"]), "/health")',
    accept: ['["health"] as const','["item", 7] as const'],
    reject: ['["item"]','["health", 7]','["search"]','["item", "7"]','[]'],
  }),
];
