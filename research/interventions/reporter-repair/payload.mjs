import assert from 'node:assert/strict';
import { ROUTES } from '../store-reference-landmark-toc/tasks.mjs';
const { wire, decode } = await import('../review-repair-effort/wire.mjs');
export { decode, ROUTES };
export const models = ['deepseek/deepseek-v4.1-flash-1214', 'mistralai/mistral-5-nano'];
export function label(model) {
  assert(models.includes(model));
  return (model === models[0] ? 'openrouter-pareto/' : 'openrouter-mistral-contributor/') + model;
}
export function payload(context, model, root) {
  assert(models.includes(model));
  const body = wire(context, 'low', root);
  body.model = model;
  body.provider = { only: [ROUTES[model][1]], allow_fallbacks: false };
  body.max_tokens = 16384;
  // Normalize only timing noise from the fixed prefix, before any builder move.
  for (const [i, m] of body.messages.entries()) {
    if (m.tool_call_id === 'green0' || m.tool_call_id === 'green1') {
      m.content = m.content.replace(/\(\d+[.\d]*ms\)/g, '(ms)').replace(/duration_ms:? [\d.]+/g, 'duration_ms');
    }
    if (i < 11) {
      m.content = m.content?.replace(/\[harness\] turn (\d+) \| context \d+ of /g, '[harness] turn $1 | context ... of ');
    }
  }
  return body;
}
