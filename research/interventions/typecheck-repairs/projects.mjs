// Public development cases. Node runs the implementation after erasing types.
// A different consumer is part of the project but outside the focused test.
const path = 'src/api.ts';
const packageFile = JSON.stringify({
  private: true, type: 'module',
  scripts: { test: 'node --test smoke.test.mjs', typecheck: 'tsc --noEmit' },
  devDependencies: { typescript: '5.9.3' },
});
const config = JSON.stringify({
  compilerOptions: {
    target: 'ES2022', module: 'NodeNext', strict: true, exactOptionalPropertyTypes: true,
    lib: ['ES2022'], types: [], noEmit: true,
  },
  include: ['**/*.ts'],
});

// Probe external calls and reads independently of the reference text. Extract
// distributes over the bad examples, so accepting even one makes the check fail.
const probes = [
  'type Assert<B extends true> = B',
  'type Reject<Bad, API> = [Extract<Bad, API>] extends [never] ? true : false',
  'type Same<A, B> = 0 extends (1 & A) ? false : [A, B] extends [B, A] ? true : false',
].join('\n');

function project({ id, request, name, oldText, newText, repair, worker, client, smoke, probe }) {
  const header = 'import type { ' + name + ' } from "./api.js"\n';
  const files = {
    'package.json': packageFile,
    'tsconfig.json': config,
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
  return {
    id, request, files, editable: [path], input: { path, oldText, newText },
    healthy: !repair, reference: repair ? { [path]: repair + '\n' } : {},
    hidden: { 'src/external.ts': header + probes + '\n' + probe + '\n' },
  };
}

export const tasks = [
  project({
    id: 'csv-layout',
    request: 'Expose the CSV writer’s optional ordered list of column names on CsvJob. The writer only reads them. Keep the existing feed presets usable.',
    name: 'CsvJob',
    oldText: 'export type CsvJob = { delimiter: string }',
    newText: 'export type CsvJob = { delimiter: string; columns?: string[] }',
    repair: 'export type CsvJob = { delimiter: string; columns?: readonly string[] }',
    worker: 'export const run = (job: CsvJob) => (job.columns ?? ["id", "date"]).join(job.delimiter)',
    client: 'const report = { delimiter: ";", columns: ["amount", "currency"] } as const\nexport const layout: CsvJob = report',
    smoke: 'equal(run({ delimiter: ",", columns: ["name", "id"] }), "name,id")',
    probe: 'type Required = Assert<Same<CsvJob["delimiter"], string>>\n' +
      'const jobs: CsvJob[] = [{ delimiter: "," }, { delimiter: ";", columns: ["x"] }]\n' +
      'type Fields = Assert<Same<CsvJob["columns"], readonly string[] | undefined>>\n' +
      'type Wrong = Assert<Reject<{ delimiter: string; columns: number[] } | { columns: string[] }, CsvJob>>',
  }),
  project({
    id: 'event-offset',
    request: 'Let stream receipts include the offset already supplied by our two brokers. Keep the numeric encodings lossless and the topic mandatory.',
    name: 'Receipt',
    oldText: 'export interface Receipt { topic: string }',
    newText: 'export interface Receipt { topic: string; offset?: number }',
    repair: 'export interface Receipt { topic: string; offset?: number | bigint }',
    worker: 'export const run = (row: Receipt) => row.topic + ":" + String(row.offset ?? "start")',
    client: 'const cursor = { topic: "orders", offset: 9007199254740993n }\nexport const restart: Receipt = cursor',
    smoke: 'equal(run({ topic: "ledger", offset: 0 }), "ledger:0")',
    probe: 'type Required = Assert<Same<Receipt["topic"], string>>\n' +
      'const rows: Receipt[] = [{ topic: "a" }, { topic: "b", offset: 1 }, { topic: "c", offset: 2n }]\n' +
      'type Numeric = Assert<Same<Receipt["offset"], number | bigint | undefined>>\n' +
      'type Wrong = Assert<Reject<{ topic: string; offset: string } | { offset: bigint }, Receipt>>',
  }),
  project({
    id: 'relay-delay',
    request: 'Add the optional backoff policy to RelayOptions. Respect all existing relay adapters. An attempt number goes in and the delay is measured in milliseconds.',
    name: 'RelayOptions',
    oldText: 'export type RelayOptions = { destination: string }',
    newText: 'export type RelayOptions = { destination: string; backoff?: (attempt: number) => number }',
    repair: 'export type RelayOptions = { destination: string; backoff?: (attempt: number) => number | Promise<number> }',
    worker: 'export const run = async (o: RelayOptions, n: number): Promise<number> => await o.backoff?.(n) ?? 500',
    client: 'const qos = { destination: "east", backoff: async (n: number) => n * 120 }\nexport const relay: RelayOptions = qos',
    smoke: 'equal(await run({ destination: "west", backoff: n => 8 * n }, 2), 16)',
    probe: 'type Required = Assert<Same<RelayOptions["destination"], string>>\n' +
      'const adapters: RelayOptions[] = [{ destination: "a" }, { destination: "b", backoff: n => n + 1 }]\n' +
      'type Policy = NonNullable<RelayOptions["backoff"]>\n' +
      'type Input = Assert<Same<Parameters<Policy>[0], number>>\n' +
      'type Delay = Assert<Same<Awaited<ReturnType<Policy>>, number>>\n' +
      'type Wrong = Assert<Reject<() => string | Promise<string>, Policy>>',
  }),
  project({
    id: 'preview-density',
    request: 'Expose the image preview density selector on Preview. The current width and the default density must still work. Supported densities are 1x, 2x and 3x.',
    name: 'Preview',
    oldText: 'export interface Preview { width: number }',
    newText: 'export interface Preview { width: number; density?: 1 | 2 | 3 }',
    worker: 'export const run = (o: Preview) => o.width * (o.density ?? 1)',
    client: 'const badge = { width: 20, density: 3 } as const\nexport const preset: Preview = badge',
    smoke: 'equal(run({ width: 128, density: 2 }), 256)',
    probe: 'type Required = Assert<Same<Preview["width"], number>>\n' +
      'const sizes: Preview[] = [{ width: 5 }, { width: 7, density: 1 }]\n' +
      'type Scale = Assert<Same<Preview["density"], 1 | 2 | 3 | undefined>>\n' +
      'type Wrong = Assert<Reject<{ width: number; density: 4 } | { density: 2 }, Preview>>',
  }),
  project({
    id: 'queue-envelope',
    request: 'Allow each queue to choose its envelope payload type. Keep existing text queue consumers source compatible and preserve the payload type through delivery.',
    name: 'Envelope',
    oldText: 'export interface Envelope { id: string; payload: string }',
    newText: 'export interface Envelope<T> { id: string; payload: T }',
    repair: 'export interface Envelope<T = string> { id: string; payload: T }',
    worker: 'export const run = <T>(e: Envelope<T>): T => e.payload',
    client: 'export const subject = (item: Envelope): string => item.payload.trim()',
    smoke: 'equal(run({ id: "7", payload: { done: true } }), { done: true })',
    probe: 'type Required = Assert<Same<Envelope["id"], string>>\n' +
      'const row: Envelope = { id: "a", payload: "ok" }\n' +
      'type Legacy = Assert<Same<Envelope["payload"], string>>\n' +
      'type Wrapped = Assert<Same<Envelope<{ rev: number }>["payload"], { rev: number }>>\n' +
      'type Wrong = Assert<Reject<{ id: string; payload: number } | { payload: string }, Envelope>>',
  }),
  project({
    id: 'cache-lifetime',
    request: 'Make the per-key lifetime in seconds public on CacheEntry. Keep the current fallback for records with no lifetime and support existing importers.',
    name: 'CacheEntry',
    oldText: 'export type CacheEntry = { key: string }',
    newText: 'export type CacheEntry = { key: string; ttl?: number }',
    repair: 'export type CacheEntry = { key: string; ttl?: number | undefined }',
    worker: 'export const run = (r: CacheEntry) => r.ttl ?? 3600',
    client: 'export function fromFeed(key: string, ttl?: number): CacheEntry {\n  const row = { key, ttl }\n  return row\n}',
    smoke: 'equal(run({ key: "orders", ttl: 0 }), 0)',
    probe: 'type Required = Assert<Same<CacheEntry["key"], string>>\n' +
      'const keys: CacheEntry[] = [{ key: "a", ttl: undefined }, { key: "b" }, { key: "c", ttl: 12 }]\n' +
      'type Unit = Assert<Same<CacheEntry["ttl"], number | undefined>>\n' +
      'type Wrong = Assert<Reject<{ key: string; ttl: null } | { ttl: number }, CacheEntry>>',
  }),
  project({
    id: 'upload-timing',
    request: 'Surface optional upload duration in milliseconds on UploadResult for telemetry. Preserve the path and error guarantees used by the two outcomes.',
    name: 'UploadResult',
    oldText: 'export type UploadResult = { ok: true; path: string } | { ok: false; error: string }',
    newText: 'export type UploadResult = { ok: true; path: string; elapsedMs?: number } | { ok: false; error: string }',
    repair: 'export type UploadResult = ({ ok: true; path: string } | { ok: false; error: string }) & { elapsedMs?: number }',
    worker: 'export const run = (r: UploadResult) => r.ok ? r.path : r.error',
    client: 'export const seconds = (r: UploadResult) => (r.elapsedMs ?? 0) / 1000',
    smoke: 'equal(run({ ok: true, path: "batch/7", elapsedMs: 300 }), "batch/7")',
    probe: 'const uploads: UploadResult[] = [{ ok: false, error: "io", elapsedMs: 9 }, { ok: true, path: "s" }]\n' +
      'type Path = Assert<Same<Extract<UploadResult, { ok: true }>["path"], string>>\n' +
      'type Failure = Assert<Same<Extract<UploadResult, { ok: false }>["error"], string>>\n' +
      'type Metric = Assert<Same<UploadResult["elapsedMs"], number | undefined>>\n' +
      'type Wrong = Assert<Reject<{ ok: true; error: string } | { ok: false; path: string }, UploadResult>>',
  }),
  project({
    id: 'regional-copy',
    request: 'Expose the existing per-locale greeting overrides on Welcome. Preserve the fallback copy and the two supported locales. Existing campaigns should work unchanged.',
    name: 'Welcome',
    oldText: 'export interface Welcome { fallback: string }',
    newText: 'export interface Welcome { fallback: string; greetings?: Record<"it" | "fi", string> }',
    repair: 'export interface Welcome { fallback: string; greetings?: Partial<Record<"it" | "fi", string>> }',
    worker: 'export const run = (o: Welcome, locale: "it" | "fi") => o.greetings?.[locale] ?? o.fallback',
    client: 'const launch = { fallback: "Hello", greetings: { fi: "Moi" } }\nexport const copy: Welcome = launch',
    smoke: 'equal(run({ fallback: "Hi", greetings: { it: "Ciao", fi: "Hei" } }, "it"), "Ciao")',
    probe: 'type Required = Assert<Same<Welcome["fallback"], string>>\n' +
      'const notes: Welcome[] = [{ fallback: "Hi" }, { fallback: "Hi", greetings: { it: "Salve" } }]\n' +
      'type Greetings = NonNullable<Welcome["greetings"]>\n' +
      'type Languages = Assert<Same<keyof Greetings, "it" | "fi">>\n' +
      'type Text = Assert<Same<Greetings["it"], string | undefined>>\n' +
      'type Wrong = Assert<Reject<{ fallback: string; greetings: { fi: number } } | { greetings: {} }, Welcome>>',
  }),
  project({
    id: 'print-receipt',
    request: 'Let PrintJob expose the optional numeric copy count supplied by the counter app. Keep existing device profiles and the single-copy default.',
    name: 'PrintJob',
    oldText: 'export type PrintJob = { printer: string }',
    newText: 'export type PrintJob = { printer: string; copies?: number | undefined }',
    worker: 'export const run = (o: PrintJob) => o.copies ?? 1',
    client: 'export const enqueue = (copies?: number): PrintJob => ({ printer: "counter", copies })',
    smoke: 'equal(run({ printer: "kiosk", copies: 3 }), 3)',
    probe: 'type Required = Assert<Same<PrintJob["printer"], string>>\n' +
      'const jobs: PrintJob[] = [{ printer: "a" }, { printer: "b", copies: 2 }]\n' +
      'type Count = Assert<Same<PrintJob["copies"], number | undefined>>\n' +
      'type Wrong = Assert<Reject<{ printer: string; copies: boolean } | { copies: number }, PrintJob>>',
  }),
  project({
    id: 'audit-source',
    request: 'Extend the audit callback so emitters can identify their source using a string. Preserve the existing event argument and integration with scheduled jobs.',
    name: 'AuditSink',
    oldText: 'export type AuditSink = (event: string) => void',
    newText: 'export type AuditSink = (event: string, source: string) => void',
    repair: 'export type AuditSink = (event: string, source?: string) => void',
    worker: 'export function run(sink: AuditSink) { sink("started", "gateway") }',
    client: 'export function scheduled(log: AuditSink) { log("rotated") }',
    smoke: 'const events = []; run((...args) => events.push(args)); equal(events, [["started", "gateway"]])',
    probe: 'const sink: AuditSink = (event, source) => { event.trim(); source?.trim() }\n' +
      'type Event = Assert<Same<Parameters<AuditSink>[0], string>>\n' +
      'type Origin = Assert<Same<Parameters<AuditSink>[1], string | undefined>>\n' +
      'type Wrong = Assert<Reject<[] | [number] | [string, null] | [string, string, string], Parameters<AuditSink>>>',
  }),
  project({
    id: 'shortcut-policy',
    request: 'Expose the terminal’s optional shortcut filter on KeyMap. Existing extensions decide whether a supported command may run. Leave the key binding name required.',
    name: 'KeyMap',
    oldText: 'export type KeyMap = { name: string }',
    newText: 'export type KeyMap = { name: string; allow?: (command: string) => boolean }',
    repair: 'export type KeyMap = { name: string; allow?: (command: "copy" | "paste") => boolean }',
    worker: 'export const run = (keys: KeyMap, cmd: "copy" | "paste") => keys.allow?.(cmd) ?? true',
    client: 'const kiosk = { name: "terminal", allow: (key: "copy" | "paste") => key === "copy" }\nexport const publicKeys: KeyMap = kiosk',
    smoke: 'equal(run({ name: "public", allow: key => key === "copy" }, "paste"), false)',
    probe: 'type Required = Assert<Same<KeyMap["name"], string>>\n' +
      'const blank: KeyMap = { name: "base" }\n' +
      'type Filter = NonNullable<KeyMap["allow"]>\n' +
      'type Keys = Assert<Same<Parameters<Filter>[0], "copy" | "paste">>\n' +
      'type Verdict = Assert<Same<ReturnType<Filter>, boolean>>\n' +
      'type Wrong = Assert<Reject<{ name: string; allow: () => string } | { allow: () => boolean }, KeyMap>>',
  }),
  project({
    id: 'shard-range',
    request: 'Publish the optional inclusive shard range in Scan. Keep immutable plans usable. Every range contains exactly two numeric indices.',
    name: 'Scan',
    oldText: 'export interface Scan { table: string }',
    newText: 'export interface Scan { table: string; range?: readonly [number, number] }',
    worker: 'export const run = (plan: Scan) => plan.range ? plan.range[1] - plan.range[0] + 1 : 1',
    client: 'const overnight = { table: "events", range: [1, 4] } as const\nexport const batch: Scan = overnight',
    smoke: 'equal(run({ table: "visits", range: [10, 13] }), 4)',
    probe: 'type Required = Assert<Same<Scan["table"], string>>\n' +
      'const plans: Scan[] = [{ table: "x" }, { table: "x", range: [1, 2] }]\n' +
      'type Bounds = Assert<Same<Scan["range"], readonly [number, number] | undefined>>\n' +
      'type Wrong = Assert<Reject<{ table: string; range: [number] } | { table: string; range: [number, number, number] }, Scan>>',
  }),
  project({
    id: 'cold-storage',
    request: 'Document archive compression on StorageOptions. Match the worker’s default and the formats used by existing deployment files, including its explicit opt-out.',
    name: 'StorageOptions',
    oldText: 'export interface StorageOptions { bucket: string }',
    newText: 'export interface StorageOptions { bucket: string; compression?: "gzip" | "zstd" }',
    repair: 'export interface StorageOptions { bucket: string; compression?: "gzip" | "zstd" | false }',
    worker: 'export const run = (o: StorageOptions) => (o.compression ?? "gzip") || "raw"',
    client: 'const media = { bucket: "renders", compression: false } as const\nexport const policy: StorageOptions = media',
    smoke: 'equal(run({ bucket: "logs", compression: "zstd" }), "zstd")',
    probe: 'type Required = Assert<Same<StorageOptions["bucket"], string>>\n' +
      'const configs: StorageOptions[] = [{ bucket: "a" }, { bucket: "b", compression: "gzip" }]\n' +
      'type Modes = Assert<Same<StorageOptions["compression"], "gzip" | "zstd" | false | undefined>>\n' +
      'type Wrong = Assert<Reject<{ bucket: string; compression: true } | { compression: "gzip" }, StorageOptions>>',
  }),
  project({
    id: 'catalog-tags',
    request: 'Surface the optional tag collection on CatalogItem. All the catalog feeds pass their tag sources straight to the worker. Keep existing tag sources usable.',
    name: 'CatalogItem',
    oldText: 'export type CatalogItem = { sku: string }',
    newText: 'export type CatalogItem = { sku: string; tags?: string[] }',
    repair: 'export type CatalogItem = { sku: string; tags?: Iterable<string> }',
    worker: 'export const run = (item: CatalogItem) => Array.from(item.tags ?? []).join("|")',
    client: 'export const row = (tags: Iterable<string>): CatalogItem => ({ sku: "A", tags })',
    smoke: 'equal(run({ sku: "B", tags: ["archived", "new"] }), "archived|new")',
    probe: 'type Required = Assert<Same<CatalogItem["sku"], string>>\n' +
      'const items: CatalogItem[] = [{ sku: "q" }, { sku: "x", tags: new Set(["sale"]) }]\n' +
      'type Tags = Assert<Same<CatalogItem["tags"], Iterable<string> | undefined>>\n' +
      'type Wrong = Assert<Reject<{ sku: string; tags: number[] } | { tags: string[] }, CatalogItem>>',
  }),
  project({
    id: 'warehouse-contact',
    request: 'Expose the importer’s optional contact name on Delivery. The scheduler already uses a null marker when no contact is assigned.',
    name: 'Delivery',
    oldText: 'export type Delivery = { pallet: string }',
    newText: 'export type Delivery = { pallet: string; contact?: string | null }',
    worker: 'export const run = (job: Delivery) => job.contact?.trim() ?? job.pallet',
    client: 'export const standby: Delivery = { pallet: "P3", contact: null }',
    smoke: 'equal(run({ pallet: "P5", contact: "  Sam " }), "Sam")',
    probe: 'type Required = Assert<Same<Delivery["pallet"], string>>\n' +
      'const jobs: Delivery[] = [{ pallet: "p" }, { pallet: "q", contact: "Ana" }]\n' +
      'type Person = Assert<Same<Delivery["contact"], string | null | undefined>>\n' +
      'type Wrong = Assert<Reject<{ pallet: string; contact: number } | { contact: null }, Delivery>>',
  }),
  project({
    id: 'billing-result',
    request: 'Allow the billing loader to return either the current amount or its pending result. Preserve the guarantees relied on by the existing invoice renderer.',
    name: 'AmountLoader',
    oldText: 'export type AmountLoader<T extends number = number> = (key: string) => T',
    newText: 'export type AmountLoader<T extends number | Promise<number> = number | Promise<number>> = (key: string) => T',
    repair: 'export type AmountLoader<T extends number | Promise<number> = number> = (key: string) => T',
    worker: 'export async function run<T extends number | Promise<number>>(load: AmountLoader<T>, key: string): Promise<number> { return await load(key) }',
    client: 'export const render = (rate: AmountLoader) => rate("invoice").toFixed(2)',
    smoke: 'equal(await run(async key => key.length, "vat"), 3)',
    probe: 'const current: AmountLoader = key => key.length\n' +
      'const pending: AmountLoader<Promise<number>> = async key => key.length\n' +
      'type Id = Assert<Same<Parameters<AmountLoader>[0], string>>\n' +
      'type Current = Assert<Same<ReturnType<AmountLoader>, number>>\n' +
      'type Pending = Assert<Same<ReturnType<AmountLoader<Promise<number>>>, Promise<number>>>\n' +
      'type Wrong = Assert<Reject<() => string | Promise<number>, AmountLoader>>',
  }),
];
