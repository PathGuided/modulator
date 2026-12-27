// For isolated, explicitly opted-in build trials only. Register after Modulator.
import { relative, resolve, sep } from 'node:path';
import { analyzeRetrySideEffectAmplification } from '../../../src/adapters/pi/retry-guard.mjs';
import { formatModulatorNotes } from '../../../src/adapters/reminder-format.mjs';

export const model = 'deepseek/deepseek-v4.1-flash-1214';
export const pin = { only: ['pareto-inference/fp8'], allow_fallbacks: false };

export function eligible(payload) {
  const { provider, reasoning } = payload;
  return payload.model === model && provider?.only?.length === 1 &&
    provider.only[0] === pin.only[0] && provider.allow_fallbacks === false &&
    reasoning?.effort === 'low';
}

export function trialExtension({ arm, snapshot, observe }) {
  return pi => {
    const before = new Map();
    const changes = [];
    let used = false;
    let delivered = [];

    pi.on('tool_call', (e, ctx) => {
      if (!['edit', 'write'].includes(e.toolName)) return;
      const path = relative(ctx.cwd, resolve(ctx.cwd, e.input.path)).split(sep).join('/');
      before.set(e.toolCallId, { path, prev: snapshot(path) });
    });

    pi.on('tool_result', (e, ctx) => {
      const saved = before.get(e.toolCallId);
      before.delete(e.toolCallId);
      if (!saved || e.isError) return;
      const next = snapshot(saved.path);
      if (next == null || next === saved.prev) return;
      const hit = analyzeRetrySideEffectAmplification(ctx.cwd, saved.path, saved.prev, next);
      changes.push({ id: e.toolCallId, hit });
    });

    pi.on('context', ({ messages }) => {
      // Require the new steer for the current tool batch. Never infer from a
      // quoted warning in a file or from a stale steer retained in history.
      delivered = [];
      const since = messages.findLastIndex(m => m.role === 'assistant');
      for (const m of messages.slice(since + 1)) {
        if (m.role !== 'custom' || m.customType !== 'modulator-reminder') continue;
        for (const { id, hit } of changes) {
          if (!hit || !m.details?.call_ids?.includes(id)) continue;
          const note = formatModulatorNotes(hit.sliceText.trim());
          if (m.content.includes(note)) delivered.push({ note, findings: hit.findings.slice(0, 5) });
        }
      }
    });

    pi.on('before_provider_request', ({ payload }, ctx) => {
      const evidence = delivered.filter(({ note }) => payload.messages.some(m =>
        m.role === 'user' && (typeof m.content === 'string'
          ? m.content.includes(note)
          : m.content.some(b => b.type === 'text' && b.text.includes(note)))));
      const names = Math.max(0, ...evidence.map(e => new Set(e.findings.map(f => f.origName)).size));
      const sites = Math.max(0, ...evidence.map(e => e.findings.length));
      const selected = { low: false, first: changes.length > 0, any: sites > 0,
        sites: sites >= 2, distinct: names >= 2 }[arm];
      const high = !used && selected && ctx.model.provider === 'openrouter-pareto' && eligible(payload);
      observe({ names, sites, candidates: changes.filter(x => x.hit).length, reminders: delivered.length, high });
      changes.length = 0;
      delivered = [];
      if (!high) return;
      used = true;
      return { ...payload, reasoning: { ...payload.reasoning, effort: 'high' } };
    });
  };
}
