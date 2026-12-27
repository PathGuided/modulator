// The two switches vary separately. No future prompt, task or outcome enters this calculation.
export const policies = {
  stock: { arm: 'stock' },
  numbered: { arm: 'numbered' },
  clock: { arm: 'numbered', clock: true },
  payback: { arm: 'numbered', admit },
  both: { arm: 'numbered', clock: true, admit },
};

export function admit({ size, remaining, growth, price, removed }) {
  const [input, cache] = price;
  const speed = growth.reduce((s, x) => s + x, 0) / growth.length;
  const turns = Math.min(64, Math.floor(remaining / Math.max(speed, 1)));
  const reload = Math.max(0, size - removed) * (input - cache);
  return turns * removed * cache >= 1.25 * reload;
}
