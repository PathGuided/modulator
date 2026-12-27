import { wire as build } from '../review-repair-effort/wire.mjs';
import { model } from './host.mjs';
export { decode } from '../review-repair-effort/wire.mjs';

export const approved = 'Mistral';
export const reserve = 0.055;
export const mayStart = (spent, limit) => spent + reserve < limit;

export function wire(context, level, root) {
  const payload = build(context, 'low', root);
  payload.model = model;
  payload.provider = { only: ['mistral/contributor'], allow_fallbacks: false };
  payload.reasoning.effort = level;
  payload.max_tokens = 16384;
  return payload;
}
