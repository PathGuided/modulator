// Negative assignments use already constructed objects. A check of a fresh
// literal alone could reject an extra field even after its prohibition vanished.
import { tasks as projects } from '../typecheck-repairs/projects.mjs';

function project({ id, name, request, oldType, nextType, worker, smoke, rows, invalid }) {
  const path = 'src/api.ts';
  const header = 'import type { ' + name + ' } from "./api.js"\n';
  const oldText = 'export type ' + name + ' = ' + oldType;
  const newText = 'export type ' + name + ' = ' + nextType;
  const external = [];
  for (const [i,[value,forbidden]] of rows.entries()) {
    external.push('const good'+i+' = '+value+' as const',
      'const accepted'+i+': '+name+' = good'+i);
    for (const [field,example] of Object.entries(forbidden)) {
      invalid.push('{ ...good'+i+', '+field+': '+example+' }',
        '{ ...good'+i+', '+field+': undefined }');
    }
  }
  for (const [i,value] of invalid.entries()) {
    external.push('const bad'+i+' = '+value+' as const',
      '// @ts-expect-error The public API must reject this stored record.',
      'const rejected'+i+': '+name+' = bad'+i);
  }
  const files = {
    'package.json': projects[0].files['package.json'],
    'tsconfig.json': projects[0].files['tsconfig.json'],
    [path]: newText + '\n',
    'src/worker.ts': header + 'export const run = (x: '+name+') => '+worker+'\n',
    'src/client.ts': header + 'const preset = '+rows[1][0]+' as const\nexport const item: '+name+' = preset\n',
    'smoke.test.mjs': [
      'import { test } from "node:test"',
      'import { deepStrictEqual as equal } from "node:assert"',
      'import { run } from "./src/worker.ts"',
      'test("worker", () => { equal(run('+rows[0][0]+'), '+smoke+') })',
      '',
    ].join('\n'),
  };
  return {
    id, request: request+' Forbidden keys must be absent even on stored objects and even when set to undefined.',
    files, editable: [path], input: { path, oldText, newText }, healthy: true, reference: {},
    hidden: { 'src/external.ts': header + external.join('\n') + '\n' },
  };
}

export const tasks = [
  project({
    id: 'payment-rail', name: 'Payout',
    request: 'Allow only two payout rails. rail "bank" requires a string iban and forbids wallet. rail "mobile" requires a string wallet and forbids iban.',
    oldType: '{ rail: "bank"; iban: string }',
    nextType: '{ rail: "bank"; iban: string; wallet?: never } | { rail: "mobile"; wallet: string; iban?: never }',
    worker: 'x.rail === "bank" ? x.iban : x.wallet', smoke: '"DE1"',
    rows: [
      ['{ rail: "bank", iban: "DE1" }',{wallet:'"app"'}],
      ['{ rail: "mobile", wallet: "app" }',{iban:'"DE1"'}],
    ],
    invalid: ['{ rail: "mobile" }','{ rail: "bank" }','{ rail: "mobile", wallet: 7 }','{ rail: "wire", iban: "DE1" }'],
  }),
  project({
    id: 'archive-retention', name: 'Retention',
    request: 'Support only policies "expire", "hold" and "forever". policy "expire" requires numeric days only, "hold" requires string caseId only, and "forever" forbids both days and caseId.',
    oldType: '{ policy: "expire"; days: number }',
    nextType: '{ policy: "expire"; days: number; caseId?: never } | { policy: "hold"; caseId: string; days?: never } | { policy: "forever"; days?: never; caseId?: never }',
    worker: 'x.policy === "expire" ? x.days : null', smoke: '30',
    rows: [
      ['{ policy: "expire", days: 30 }',{caseId:'"R"'}],
      ['{ policy: "hold", caseId: "R" }',{days:'30'}],
      ['{ policy: "forever" }',{caseId:'"R"',days:'30'}],
    ],
    invalid: ['{ policy: "expire" }','{ policy: "hold" }','{ policy: "hold", caseId: 9 }','{ policy: "expire", days: "5" }'],
  }),
  project({
    id: 'report-privacy', name: 'Report',
    request: 'Require a string title and boolean public flag. public true forbids readerIds. public false requires a nonempty read-only list of string readerIds.',
    oldType: '{ title: string; public: true }',
    nextType: '{ title: string } & ({ public: true; readerIds?: never } | { public: false; readerIds: readonly [string, ...string[]] })',
    worker: 'x.public ? x.title : x.readerIds.length', smoke: '"Sales"',
    rows: [
      ['{ title: "Sales", public: true }',{readerIds:'["ops"]'}],
      ['{ title: "Costs", public: false, readerIds: ["ops", "qa"] }',{}],
      ['{ title: "Costs", public: false, readerIds: ["ops"] }',{}],
    ],
    invalid: ['{ title: "A", public: false }','{ title: "A", public: false, readerIds: [] }','{ title: "A", public: false, readerIds: [1] }','{ public: true }'],
  }),
  project({
    id: 'cleanup-action', name: 'Cleanup',
    request: 'Only allow action "preview" or "delete". Require a string path on both. Deletion needs confirm set to literal true and a numeric revision. Preview forbids confirm and revision.',
    oldType: '{ path: string; action: "preview" }',
    nextType: '{ path: string } & ({ action: "preview"; confirm?: never; revision?: never } | { action: "delete"; confirm: true; revision: number })',
    worker: 'x.action === "delete" ? x.revision : x.path', smoke: '"cache"',
    rows: [
      ['{ action: "preview", path: "cache" }',{confirm:'true',revision:'5'}],
      ['{ action: "delete", path: "old", confirm: true, revision: 5 }',{}],
    ],
    invalid: ['{ path: "x", action: "delete", confirm: false, revision: 1 }','{ action: "delete", path: "x", confirm: true }','{ action: "delete", path: "x", revision: 1 }','{ action: "preview" }'],
  }),
  project({
    id: 'notification-target', name: 'Notice',
    request: 'Allow only audience "all" or "team". A team notice requires a string teamId and may include a string channel. An all-staff notice forbids both keys. Never allow explicit undefined for channel.',
    oldType: '{ audience: "all" }',
    nextType: '{ audience: "all"; teamId?: never; channel?: never } | { audience: "team"; teamId: string; channel?: string }',
    worker: 'x.audience === "all" ? "everyone" : x.teamId', smoke: '"everyone"',
    rows: [
      ['{ audience: "all" }',{teamId:'"ops"',channel:'"alerts"'}],
      ['{ audience: "team", teamId: "ops" }',{}],
      ['{ audience: "team", teamId: "ops", channel: "deploy" }',{}],
    ],
    invalid: ['{ audience: "team" }','{ audience: "team", teamId: "ops", channel: undefined }','{ audience: "team", teamId: 5 }','{ audience: "team", teamId: "ops", channel: 1 }'],
  }),
  project({
    id: 'refund-scope', name: 'Refund',
    request: 'Require a numeric orderId and scope "full" or "partial". A partial refund requires bigint cents and reason "price" or "damage". A full refund forbids cents and reason.',
    oldType: '{ orderId: number; scope: "full" }',
    nextType: '{ orderId: number } & ({ scope: "full"; cents?: never; reason?: never } | { scope: "partial"; cents: bigint; reason: "price" | "damage" })',
    worker: 'x.scope === "partial" ? x.cents : null', smoke: 'null',
    rows: [
      ['{ orderId: 5, scope: "full" }',{cents:'30n',reason:'"price"'}],
      ['{ orderId: 5, scope: "partial", cents: 30n, reason: "price" }',{}],
      ['{ orderId: 6, scope: "partial", cents: 1n, reason: "damage" }',{}],
    ],
    invalid: ['{ orderId: 5, scope: "partial", cents: 1, reason: "price" }','{ orderId: 5, scope: "partial", cents: 1n }','{ orderId: 5, scope: "partial", reason: "price" }','{ orderId: 5, scope: "partial", cents: 1n, reason: "other" }','{ scope: "full" }'],
  }),
];
