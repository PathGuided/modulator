import { sizes } from './replay.mjs';

// All values here are bytes, never measured provider tokens. The first
// request pays for the declaration. The next request presents each turn's
// edit arguments and response once as fresh input. Later copies are cached.
export function meter(arm) {
  const declaration = sizes[arm];
  const stats = { turns: 0, schema: 0, generated: 0, returned: 0, fresh: 0, cached: 0 };
  let pending = declaration, cached = 0;
  return {
    stats,
    turn(generated = 0, returned = 0) {
      stats.turns++;
      stats.schema += declaration;
      stats.fresh += pending;
      stats.cached += cached;
      stats.generated += generated;
      stats.returned += returned;
      cached += pending;
      pending = generated + returned;
    },
  };
}

// docs/current-pinned-providers.md on registration. Units cancel for ratios.
const prices = {
  deepseek: [0.0549, 0.00110, 0.2196], mistral: [0.0420, 0.00500, 0.1200],
  hy: [0.0350, 0.00150, 0.1405], ember: [0.0700, 0.00200, 0.3500],
};
export function sensitivity(rows) {
  const ratios = {};
  for (const [model, [input, cache, output]] of Object.entries(prices)) {
    const ratio = rate => {
      const cost = r => input * r.fresh + rate * r.cached + output * r.generated;
      return +(cost(rows.factor) / cost(rows.terse)).toFixed(4);
    };
    ratios[model] = { warm: ratio(cache), cold: ratio(input) };
  }
  return ratios;
}
