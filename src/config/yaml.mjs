// Zero-dependency YAML 1.2 configuration subset parser and serializer.
// Supports block and flow mappings/sequences, comments, quoted and unquoted scalars,
// booleans, numbers, null, and JSON documents (valid YAML 1.2), failing closed on
// tabs, duplicate keys, unclosed quotes, anchors/tags, or malformed indentation.

const RE_INT = /^-?(?:0|[1-9][0-9]*)$/;
const RE_FLOAT = /^-?(?:0|[1-9][0-9]*)\.[0-9]+(?:[eE][+-]?[0-9]+)?$|^-?(?:0|[1-9][0-9]*)[eE][+-]?[0-9]+$/;
const RE_SAFE_UNQUOTED = /^[A-Za-z0-9_/~.,:@+-][A-Za-z0-9_ /~.\\,:@+-]*$/;

function defineField(obj, key, value) {
  if (Object.hasOwn(obj, key)) {
    throw new SyntaxError('YAML mapping contains a duplicate key');
  }
  Object.defineProperty(obj, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function stripComment(raw) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (inSingle) {
      if (ch === "'") {
        if (raw[i + 1] === "'") i += 1;
        else inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === '\\') i += 1;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '#' && (i === 0 || /\s/.test(raw[i - 1]))) {
      return raw.slice(0, i).trimEnd();
    }
  }
  if (inSingle || inDouble) {
    throw new SyntaxError('Unclosed quoted string in YAML');
  }
  return raw.trimEnd();
}

function parseDoubleQuoted(raw) {
  if (!raw.startsWith('"') || !raw.endsWith('"') || raw.length < 2) {
    throw new SyntaxError('Malformed double-quoted YAML string');
  }
  return JSON.parse(raw);
}

function parseSingleQuoted(raw) {
  if (!raw.startsWith("'") || !raw.endsWith("'") || raw.length < 2) {
    throw new SyntaxError('Malformed single-quoted YAML string');
  }
  const inner = raw.slice(1, -1);
  for (let i = 0; i < inner.length; i += 1) {
    if (inner[i] === "'") {
      if (inner[i + 1] !== "'") throw new SyntaxError('Unescaped single quote in YAML string');
      i += 1;
    }
  }
  return inner.replaceAll("''", "'");
}

function splitTopLevel(inner, separator = ',') {
  const parts = [];
  let start = 0;
  let depthBracket = 0;
  let depthBrace = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (inSingle) {
      if (ch === "'") {
        if (inner[i + 1] === "'") i += 1;
        else inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === '\\') i += 1;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '[') depthBracket += 1;
    else if (ch === ']') {
      depthBracket -= 1;
      if (depthBracket < 0) throw new SyntaxError('Unmatched "]" in YAML flow collection');
    } else if (ch === '{') depthBrace += 1;
    else if (ch === '}') {
      depthBrace -= 1;
      if (depthBrace < 0) throw new SyntaxError('Unmatched "}" in YAML flow collection');
    } else if (ch === separator && depthBracket === 0 && depthBrace === 0) {
      parts.push(inner.slice(start, i));
      start = i + 1;
    }
  }
  if (inSingle || inDouble || depthBracket !== 0 || depthBrace !== 0) {
    throw new SyntaxError('Unclosed YAML flow collection or quote');
  }
  parts.push(inner.slice(start));
  return parts;
}

/** Find `: ` or trailing `:` outside quotes and flow brackets. Returns index of `:` or -1. */
function findMappingColon(text) {
  let depthBracket = 0;
  let depthBrace = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inSingle) {
      if (ch === "'") {
        if (text[i + 1] === "'") i += 1;
        else inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === '\\') i += 1;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    else if (ch === '[') depthBracket += 1;
    else if (ch === ']') depthBracket = Math.max(0, depthBracket - 1);
    else if (ch === '{') depthBrace += 1;
    else if (ch === '}') depthBrace = Math.max(0, depthBrace - 1);
    else if (ch === ':' && depthBracket === 0 && depthBrace === 0) {
      const next = text[i + 1];
      if (next === undefined || next === ' ' || next === '\t') return i;
    }
  }
  return -1;
}

function parseKeyToken(rawKey) {
  const trimmed = rawKey.trim();
  if (!trimmed) throw new SyntaxError('Empty YAML mapping key');
  if (trimmed.startsWith('"')) return parseDoubleQuoted(trimmed);
  if (trimmed.startsWith("'")) return parseSingleQuoted(trimmed);
  if (/^[&*!]/.test(trimmed)) throw new SyntaxError('YAML anchors, aliases and tags are not supported');
  return trimmed;
}

function parseInlineValue(raw) {
  const text = raw.trim();
  if (!text) return null;
  if (text.startsWith('"')) return parseDoubleQuoted(text);
  if (text.startsWith("'")) return parseSingleQuoted(text);
  if (text.startsWith('[')) {
    if (!text.endsWith(']')) throw new SyntaxError('Malformed YAML flow sequence');
    const inner = text.slice(1, -1).trim();
    if (!inner) return [];
    const items = splitTopLevel(inner, ',');
    if (items.at(-1)?.trim() === '') items.pop();
    return items.map((item) => {
      const trimmed = item.trim();
      if (!trimmed) throw new SyntaxError('Empty item in YAML flow sequence');
      return parseInlineValue(trimmed);
    });
  }
  if (text.startsWith('{')) {
    if (!text.endsWith('}')) throw new SyntaxError('Malformed YAML flow mapping');
    const inner = text.slice(1, -1).trim();
    const obj = {};
    if (!inner) return obj;
    const entries = splitTopLevel(inner, ',');
    if (entries.at(-1)?.trim() === '') entries.pop();
    for (const entry of entries) {
      const colon = findMappingColon(entry);
      if (colon < 0) throw new SyntaxError('Expected key: value in YAML flow mapping');
      const key = parseKeyToken(entry.slice(0, colon));
      const valText = entry.slice(colon + 1).trim();
      defineField(obj, key, valText ? parseInlineValue(valText) : null);
    }
    return obj;
  }
  if (/^[&*!|>]/.test(text)) {
    throw new SyntaxError('Unsupported YAML directive, block scalar, anchor or tag');
  }
  if (findMappingColon(text) >= 0) {
    throw new SyntaxError('Unexpected unquoted mapping colon in YAML scalar');
  }
  if (text === 'null' || text === 'Null' || text === 'NULL' || text === '~') return null;
  if (text === 'true' || text === 'True' || text === 'TRUE') return true;
  if (text === 'false' || text === 'False' || text === 'FALSE') return false;
  if (RE_INT.test(text) || RE_FLOAT.test(text)) {
    const num = Number(text);
    if (Number.isFinite(num)) return num;
  }
  return text;
}

function isSeqLine(content) {
  return content === '-' || content.startsWith('- ');
}

function prepareLines(source) {
  const clean = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const rawLines = clean.split('\n');
  const lines = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    const raw = rawLines[i];
    const indentMatch = /^[ \t]*/.exec(raw)[0];
    const rest = raw.slice(indentMatch.length);
    if (!rest || rest.startsWith('#')) continue;
    if (indentMatch.includes('\t')) {
      throw new SyntaxError(`Tab indentation is not allowed in YAML (line ${i + 1})`);
    }
    const stripped = stripComment(rest);
    if (!stripped) continue;
    if (stripped === '---' || stripped === '...') continue;
    lines.push({ lineNo: i + 1, indent: indentMatch.length, text: stripped });
  }
  return lines;
}

function parseBlock(lines, startIdx, expectedIndent) {
  const first = lines[startIdx];
  if (first.indent !== expectedIndent) {
    throw new SyntaxError(`Unexpected YAML indentation at line ${first.lineNo}`);
  }
  if (isSeqLine(first.text)) {
    return parseBlockSequence(lines, startIdx, expectedIndent);
  }
  if (findMappingColon(first.text) >= 0) {
    return parseBlockMapping(lines, startIdx, expectedIndent);
  }
  if (startIdx === 0 && lines.length === 1) {
    return { value: parseInlineValue(first.text), nextIdx: 1 };
  }
  throw new SyntaxError(`Expected YAML mapping or sequence at line ${first.lineNo}`);
}

function parseBlockSequence(lines, startIdx, seqIndent) {
  const arr = [];
  let idx = startIdx;
  while (idx < lines.length) {
    const line = lines[idx];
    if (line.indent < seqIndent) break;
    if (line.indent > seqIndent) {
      throw new SyntaxError(`Unexpected indentation inside YAML sequence at line ${line.lineNo}`);
    }
    if (!isSeqLine(line.text)) break;

    const afterDash = line.text === '-' ? '' : line.text.slice(2);
    const extraSpaces = /^ */.exec(afterDash)[0].length;
    const itemText = afterDash.slice(extraSpaces);
    const itemIndent = seqIndent + 2 + extraSpaces;

    if (!itemText) {
      idx += 1;
      if (idx < lines.length && lines[idx].indent > seqIndent) {
        const nested = parseBlock(lines, idx, lines[idx].indent);
        arr.push(nested.value);
        idx = nested.nextIdx;
      } else {
        arr.push(null);
      }
      continue;
    }

    const colon = findMappingColon(itemText);
    if (colon >= 0) {
      const obj = {};
      const firstKey = parseKeyToken(itemText.slice(0, colon));
      const firstValText = itemText.slice(colon + 1).trim();
      idx += 1;
      if (firstValText) {
        defineField(obj, firstKey, parseInlineValue(firstValText));
      } else if (
        idx < lines.length &&
        (lines[idx].indent > itemIndent || (lines[idx].indent === itemIndent && isSeqLine(lines[idx].text)))
      ) {
        const nested = parseBlock(lines, idx, lines[idx].indent);
        defineField(obj, firstKey, nested.value);
        idx = nested.nextIdx;
      } else {
        defineField(obj, firstKey, null);
      }
      if (idx < lines.length && lines[idx].indent === itemIndent && !isSeqLine(lines[idx].text)) {
        const restMap = parseBlockMapping(lines, idx, itemIndent, obj);
        idx = restMap.nextIdx;
      } else if (idx < lines.length && lines[idx].indent > seqIndent && lines[idx].indent !== itemIndent) {
        throw new SyntaxError(`Inconsistent indentation in YAML sequence mapping at line ${lines[idx].lineNo}`);
      }
      arr.push(obj);
      continue;
    }

    arr.push(parseInlineValue(itemText));
    idx += 1;
    if (idx < lines.length && lines[idx].indent > seqIndent) {
      throw new SyntaxError(`Unexpected nested block after YAML scalar sequence item at line ${lines[idx].lineNo}`);
    }
  }
  return { value: arr, nextIdx: idx };
}

function parseBlockMapping(lines, startIdx, mapIndent, target = {}) {
  let idx = startIdx;
  while (idx < lines.length) {
    const line = lines[idx];
    if (line.indent < mapIndent) break;
    if (line.indent > mapIndent) {
      throw new SyntaxError(`Unexpected indentation inside YAML mapping at line ${line.lineNo}`);
    }
    if (isSeqLine(line.text)) break;

    const colon = findMappingColon(line.text);
    if (colon < 0) {
      throw new SyntaxError(`Expected key: value in YAML mapping at line ${line.lineNo}`);
    }
    const key = parseKeyToken(line.text.slice(0, colon));
    const valText = line.text.slice(colon + 1).trim();
    idx += 1;

    if (valText) {
      defineField(target, key, parseInlineValue(valText));
      if (idx < lines.length && lines[idx].indent > mapIndent) {
        throw new SyntaxError(`Unexpected nested block after inline YAML value at line ${lines[idx].lineNo}`);
      }
    } else if (
      idx < lines.length &&
      (lines[idx].indent > mapIndent || (lines[idx].indent === mapIndent && isSeqLine(lines[idx].text)))
    ) {
      const nested = parseBlock(lines, idx, lines[idx].indent);
      defineField(target, key, nested.value);
      idx = nested.nextIdx;
    } else {
      defineField(target, key, null);
    }
  }
  return { value: target, nextIdx: idx };
}

// JSON.parse keeps only the last value for a repeated key. Once it has checked
// the grammar, scan object delimiters and complete string tokens for repeated names.
function checkJsonKeys(text) {
  const objects = [];
  for (const [token, key] of text.matchAll(/("(?:[^"\\]|\\.)*")\s*:?|[{}]/g)) {
    if (token === '{') objects.push(new Set());
    else if (token === '}') objects.pop();
    else if (token.endsWith(':')) {
      const name = JSON.parse(key);
      const names = objects.at(-1);
      if (names.has(name)) throw new SyntaxError('YAML mapping contains a duplicate key');
      names.add(name);
    }
  }
}

/** Parse configuration text. Empty input throws and a comment-only document returns `null`. */
export function parseYamlText(text) {
  if (typeof text !== 'string') throw new TypeError('Expected YAML text string');
  const clean = text.replace(/^\uFEFF/, '');
  const trimmed = clean.trim();
  if (!trimmed) throw new SyntaxError('YAML document is empty');
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let json;
    try {
      json = JSON.parse(trimmed);
    } catch {
      // Fall through to YAML parser for flow collections with unquoted keys/values or comments.
    }
    if (json !== undefined) {
      checkJsonKeys(trimmed);
      return json;
    }
  }
  const lines = prepareLines(clean);
  if (lines.length === 0) return null;
  const { value, nextIdx } = parseBlock(lines, 0, lines[0].indent);
  if (nextIdx < lines.length) {
    throw new SyntaxError(`Unexpected trailing YAML content at line ${lines[nextIdx].lineNo}`);
  }
  return value;
}

function formatScalar(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('Cannot serialize non-finite number to YAML');
    return String(value);
  }
  const str = String(value);
  if (
    str.length > 0 &&
    RE_SAFE_UNQUOTED.test(str) &&
    str === str.trim() &&
    !str.includes(': ') &&
    !str.endsWith(':') &&
    !str.includes(' #') &&
    !/^(?:true|false|null|~)$/i.test(str) &&
    !RE_INT.test(str) &&
    !RE_FLOAT.test(str)
  ) {
    return str;
  }
  return JSON.stringify(str);
}

function formatKey(key) {
  return /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(key) ? key : JSON.stringify(key);
}

function emitNode(value, indent) {
  const pad = ' '.repeat(indent);
  if (Array.isArray(value)) {
    if (value.length === 0) return `${pad}[]`;
    return value
      .map((item) => {
        if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
          const entries = Object.entries(item).filter(([, v]) => v !== undefined);
          if (entries.length === 0) return `${pad}- {}`;
          return entries
            .map(([k, v], idx) => {
              const prefix = idx === 0 ? `${pad}- ` : `${pad}  `;
              const fk = formatKey(k);
              if (v !== null && typeof v === 'object') {
                if (Array.isArray(v) && v.length === 0) return `${prefix}${fk}: []`;
                if (!Array.isArray(v) && Object.keys(v).length === 0) return `${prefix}${fk}: {}`;
                return `${prefix}${fk}:\n${emitNode(v, indent + 4)}`;
              }
              return `${prefix}${fk}: ${formatScalar(v)}`;
            })
            .join('\n');
        }
        if (Array.isArray(item)) {
          return item.length === 0 ? `${pad}- []` : `${pad}-\n${emitNode(item, indent + 2)}`;
        }
        return `${pad}- ${formatScalar(item)}`;
      })
      .join('\n');
  }

  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return `${pad}{}`;
    return entries
      .map(([k, v]) => {
        const fk = formatKey(k);
        if (v !== null && typeof v === 'object') {
          if (Array.isArray(v) && v.length === 0) return `${pad}${fk}: []`;
          if (!Array.isArray(v) && Object.keys(v).length === 0) return `${pad}${fk}: {}`;
          return `${pad}${fk}:\n${emitNode(v, indent + 2)}`;
        }
        return `${pad}${fk}: ${formatScalar(v)}`;
      })
      .join('\n');
  }

  return `${pad}${formatScalar(value)}`;
}

/** Serialize a configuration value to clean, deterministic block YAML with a trailing newline. */
export function stringifyYaml(value) {
  return `${emitNode(value, 0)}\n`;
}
