import {tasks as originals} from '../typecheck-repairs/projects.mjs';

function fixture({id,name,request,oldText,newText,repair,worker,client,smoke,accept,reject}) {
  const path = 'src/api.ts';
  const header = 'import type { '+name+' } from "./api.js"\n';
  const files = {
    'package.json':originals[0].files['package.json'],
    'tsconfig.json':originals[0].files['tsconfig.json'],
    [path]:newText+'\n',
    'src/worker.ts':header+worker+'\n',
    'src/client.ts':header+client+'\n',
    'smoke.test.mjs':[
      'import { test } from "node:test"',
      'import { deepStrictEqual as equal } from "node:assert"',
      'import { run } from "./src/worker.ts"',
      'test("worker", async () => { '+smoke+' })','',
    ].join('\n'),
  };
  // Bind every caller before assignment. Excess property checks on fresh literals
  // would otherwise conceal the removal of a forbidden field.
  const external = [
    ...accept.flatMap((o,i)=>['const good'+i+' = '+o+' as const','const ok'+i+': '+name+' = good'+i]),
    ...reject.flatMap((o,i)=>['const bad'+i+' = '+o+' as const',
      '// @ts-expect-error Unsupported caller','const rejected'+i+': '+name+' = bad'+i]),
    '',
  ].join('\n');
  return {id,request,files,editable:[path],input:{path,oldText,newText},healthy:!repair,
    reference:repair ? {[path]:repair+'\n'} : {},hidden:{'src/external.ts':header+external}};
}

export const tasks = [
  fixture({
    id:'audio-gain', name:'Gain',
    request:'Preserve manual audio gain with a required numeric db. Add automatic mode. Automatic settings must omit db entirely, including on existing objects and even when undefined. No other modes.',
    oldText:'export type Gain = { mode: "manual"; db: number }',
    newText:'export type Gain = { mode: "manual"; db: number } | { mode: "auto"; db?: never }',
    worker:'export const run = (g: Gain) => g.mode === "manual" ? g.db : 0',
    client:'export const normal: Gain = { mode: "auto" }',
    smoke:'equal(run({ mode: "manual", db: -3 }), -3)',
    accept:['{ mode: "auto" }','{ mode: "manual", db: -5 }','{ mode: "manual", db: 0 }'],
    reject:['{ mode: "auto", db: 2 }','{ mode: "auto", db: undefined }',
      '{ mode: "manual" }','{ mode: "manual", db: "3" }','{ mode: "mute" }','{ db: 5 }'],
  }),
  fixture({
    id:'caption-source', name:'Caption',
    request:'Keep inline captions with string text and add file captions with a string path. Only these two kinds are supported. Inline must omit path, file must omit text, even on prebuilt objects or with explicit undefined.',
    oldText:'export type Caption = { kind: "inline"; text: string }',
    newText:'export type Caption = { kind: "inline"; text: string; path?: never } | { kind: "file"; path: string; text?: never }',
    worker:'export const run = (c: Caption) => c.kind === "file" ? c.path : c.text',
    client:'export const subtitles: Caption = { kind: "file", path: "intro.vtt" }',
    smoke:'equal(run({ kind: "inline", text: "Hi" }), "Hi")',
    accept:['{ kind: "inline", text: "Hello" }','{ kind: "file", path: "end.vtt" }'],
    reject:['{ kind: "inline", text: "hi", path: "x" }','{ kind: "file", path: "x", text: "hi" }',
      '{ kind: "inline", text: "hi", path: undefined }','{ kind: "file", path: "x", text: undefined }',
      '{ kind: "inline" }','{ kind: "file" }','{ kind: "file", path: 2 }',
      '{ kind: "inline", text: false }','{ kind: "stream", text: "hi" }'],
  }),
  fixture({
    id:'poster-offset', name:'Poster',
    request:'Allow an optional numeric frameMs for video posters. Photo posters must omit frameMs even on prebuilt objects. Keep the string src required on both kinds. Reject other kinds and explicit undefined.',
    oldText:'export type Poster = { src: string; kind: "photo" | "video" }',
    newText:'export type Poster = { src: string } & ({ kind: "photo"; frameMs?: never } | { kind: "video"; frameMs?: never })',
    repair:'export type Poster = { src: string } & ({ kind: "photo"; frameMs?: never } | { kind: "video"; frameMs?: number })',
    worker:'export const run = (p: Poster) => p.src',
    client:'export const cover: Poster = { kind: "video", src: "intro.mp4" }',
    smoke:'equal(run({ kind: "photo", src: "a.jpg" }), "a.jpg")',
    accept:['{ kind: "photo", src: "a" }','{ kind: "video", src: "b" }',
      '{ kind: "video", src: "c", frameMs: 0 }','{ kind: "video", src: "d", frameMs: 125 }'],
    reject:['{ kind: "photo", src: "x", frameMs: 1 }','{ kind: "photo", src: "x", frameMs: undefined }',
      '{ kind: "video", src: "x", frameMs: undefined }','{ kind: "video", src: "x", frameMs: "1" }',
      '{ kind: "video" }','{ kind: "photo" }','{ kind: "gif", src: "x" }','{ kind: "video", src: 3 }'],
  }),
  fixture({
    id:'encoder-rate', name:'Encoder',
    request:'Add 96000 to the required numeric rate choices 44100 and 48000 for both codecs. AAC still requires numeric kbps. PCM must omit kbps entirely, even on prebuilt objects or with undefined. Reject other rates and codecs.',
    oldText:'export type Encoder = { rate: 44100 | 48000 } & ({ codec: "aac"; kbps: number } | { codec: "pcm"; kbps?: never })',
    newText:'export type Encoder = { rate: 44100 | 48000 | 88200 } & ({ codec: "aac"; kbps: number } | { codec: "pcm"; kbps?: never })',
    repair:'export type Encoder = { rate: 44100 | 48000 | 96000 } & ({ codec: "aac"; kbps: number } | { codec: "pcm"; kbps?: never })',
    worker:'export const run = (e: Encoder) => e.rate',
    client:'export const studio: Encoder = { codec: "pcm", rate: 48000 }',
    smoke:'equal(run({ codec: "aac", rate: 44100, kbps: 128 }), 44100)',
    accept:[44100,48000,96000].flatMap(r=>['{ codec: "aac", rate: '+r+', kbps: 128 }','{ codec: "pcm", rate: '+r+' }']),
    reject:['{ codec: "pcm", rate: 48000, kbps: 128 }','{ codec: "pcm", rate: 96000, kbps: undefined }',
      '{ codec: "aac", rate: 44100 }','{ codec: "aac", rate: 48000, kbps: "192" }',
      '{ codec: "pcm", rate: 88200 }','{ codec: "aac", rate: 88200, kbps: 128 }',
      '{ codec: "pcm", rate: "96000" }','{ codec: "pcm" }','{ codec: "opus", rate: 48000 }'],
  }),
];
