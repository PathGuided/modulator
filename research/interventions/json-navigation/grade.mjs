import { isDeepStrictEqual } from 'node:util';

export function reference(text, { fields, targets }) {
  const { rules } = JSON.parse(text);
  return targets.map(id => {
    const row = rules.find(r => r.id === id);
    return Object.fromEntries(fields.map(field => {
      const value = field.split('.').reduce((obj, part) => obj[part], row);
      if (value === undefined) throw new Error('Missing ' + field);
      return [field, value];
    }));
  });
}

export function grade(answer, expected) {
  let rows;
  try { rows = JSON.parse(answer); } catch { return 'I'; }
  if (!Array.isArray(rows)) return 'I';
  const wanted = [...expected];
  for (const row of rows) {
    const match = wanted.findIndex(w => isDeepStrictEqual(w, row));
    if (match < 0) return 'F';
    wanted.splice(match, 1);
  }
  return wanted.length ? 'F' : 'P';
}
