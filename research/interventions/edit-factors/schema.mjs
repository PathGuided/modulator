// Research wrapper at openPiFileTools. Only the declared grammar changes.
// runFileCall still receives the native parser's ordinary replacement pairs.
export const arms = ['stock', 'terse', 'factor'];
const literal = ['oldText', 'newText'];
const factored = ['before', 'remove', 'insert', 'after'];
const fields = names => Object.fromEntries(names.map(name => [name, { type: 'string' }]));
const exact = (object, keys) => object !== null && typeof object === 'object' && !Array.isArray(object) &&
  Object.keys(object).length === keys.length && keys.every(k => Object.hasOwn(object, k));

export function expand(args, arm = 'factor') {
  if (!exact(args, ['path', 'edits']) || typeof args.path !== 'string' || !args.path ||
    !Array.isArray(args.edits) || !args.edits.length) throw new Error('Expected a path and at least one edit.');
  const required = arm === 'factor' ? factored : literal;
  const edits = args.edits.map(h => {
    if (!exact(h, required) || required.some(k => typeof h[k] !== 'string')) {
      throw new Error('Each edit needs exactly these string fields: ' + required.join(', '));
    }
    const oldText = arm === 'factor' ? h.before + h.remove + h.after : h.oldText;
    const newText = arm === 'factor' ? h.before + h.insert + h.after : h.newText;
    if (!oldText) throw new Error('The original match must be nonempty.');
    return { oldText, newText };
  });
  return { path: args.path, edits };
}

export function wrap(tool, arm) {
  if (!arms.includes(arm)) throw new Error('Unknown edit schema');
  if (arm === 'stock' || tool.declaration.name !== 'edit') return tool;
  const required = arm === 'factor' ? factored : literal;
  const description = 'Edit one file. Each original must be nonempty, unique and disjoint in the original file. ' +
    (arm === 'factor' ? 'Replace before+remove+after with before+insert+after. Copy exact context once. Use "" for empty parts. No implicit newlines.'
      : 'Replace exact oldText with newText. No implicit newlines.');
  const parameters = {
    type: 'object', additionalProperties: false, required: ['path', 'edits'],
    properties: { path: { type: 'string' }, edits: {
      type: 'array', items: { type: 'object', additionalProperties: false, required, properties: fields(required) },
    } },
  };
  return {
    ...tool, declaration: { ...tool.declaration, description, parameters },
    parse: call => tool.parse({ ...call, arguments: expand(call.arguments, arm) }),
  };
}

// Mechanical projection for the offline replay only. Prefer the longest shared
// prefix of complete lines, then a disjoint suffix. Preserve the last LF.
export function factor({ path, edits }) {
  return { path, edits: edits.map(({ oldText, newText }) => {
    const left = oldText.match(/[^\n]*\n|[^\n]+$/g) ?? [];
    const right = newText.match(/[^\n]*\n|[^\n]+$/g) ?? [];
    const n = Math.min(left.length, right.length);
    let i = 0, j = 0;
    while (i < n && left[i] === right[i]) i++;
    while (i + j < n && left.at(-j - 1) === right.at(-j - 1)) j++;
    return {
      before: left.slice(0, i).join(''), remove: left.slice(i, left.length - j).join(''),
      insert: right.slice(i, right.length - j).join(''), after: left.slice(left.length - j).join(''),
    };
  }) };
}
