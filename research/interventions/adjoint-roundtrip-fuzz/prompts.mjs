// Turn-1 arm prompts and shared Turn-2 finish-gate repair prompt for adjoint-roundtrip-fuzz.

export const BUILD_SYSTEM_PROMPT =
  'You are implementing a self-contained JavaScript dual-operation codec/diff/router module running inside Node.js v24. Keep internal planning concise and output ONLY a single fenced ```js ... ``` code block with no prose outside the fence and no import/require statements.';

export function buildTurn1Messages(task, arm) {
  const exportsText = task.exportsList.map(n => `\`${n}\``).join(', ');
  const destructureText = `{ ${task.exportsList.join(', ')} }`;

  let testGuidance;
  if (arm === 'unit-example-gate') {
    testGuidance = `Write \`function runTests(mod)\` (destructuring \`const ${destructureText} = mod;\`) containing clear unit tests covering representative valid inputs and error cases, throwing an \`Error\` if any assertion fails.`;
  } else if (arm === 'adversarial-corner-tests') {
    testGuidance = `Write \`function runTests(mod)\` (destructuring \`const ${destructureText} = mod;\`) containing **12 hand-crafted adversarial corner-case unit tests** explicitly checking:
1. Escaping, quoting, backslash, and delimiter/keyword collisions,
2. Empty containers vs \`null\` vs \`""\` vs \`0\` vs \`-0\` and 53-bit signed integer boundaries,
3. Multi-byte UTF-8 / control / \`0xff\` bytes and nested structures / operator precedence & associativity / delta or compression size bounds,
4. Malformed, truncated, out-of-order, or corrupted input rejection (\`try { ... } catch\`),
throwing a descriptive \`Error\` if any expected output or error check fails.`;
  } else if (arm === 'adjoint-roundtrip-fuzz') {
    testGuidance = `Do **NOT** write a second reference parser/encoder and do **NOT** rely on hand-computed expected wire strings! Instead, write \`function runTests(mod)\` (destructuring \`const ${destructureText} = mod;\`) implementing an **Oracle-Free Algebraic Adjoint & Idempotence Property Fuzzer**:
1. Write a tiny self-contained recursive \`deepEq(a, b)\` helper (comparing primitives with \`Object.is\` after \`-0 -> 0\`, \`Uint8Array\` byte-for-byte, \`Array\` elements recursively, and plain \`Object\` own keys recursively) and a deterministic seeded PRNG (\`let s = 0x517cc1b7; const rnd = (n) => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) % n);\`).
2. Write a compact recursive/structured random domain generator sampling **150 diverse valid structured inputs** (combining empty containers, special delimiters/quotes/backslashes/slashes/colons/newlines/keywords, \`0xff\` & multi-byte UTF-8 characters, \`0\`/negative/53-bit safe integers, and nested depths up to 3, finishing well under 300ms total).
3. Across all 150 generated inputs, assert **ONLY oracle-free algebraic adjoint laws**:
   - **Left-Inverse Round-Trip / Forward Exactness:** verify \`decode(encode(x))\` deep-equals \`x\` without mutating \`x\` (or for diff/patch tasks \`apply(a, diff(a, b))\` deep-equals \`b\` without mutating/aliasing \`a\`; for routers \`match(c, format(c, params))\` deep-equals \`params\` across diverse compiled patterns).
   - **Canonical Re-Encoding Idempotence / Groupoid Inversion:** verify \`encode(decode(encode(x)))\` equals \`encode(x)\` string-for-string or byte-for-byte (or for diff/patch tasks verify \`apply(b, invert(..., diff(a, b)))\` restores \`a\`, identity \`diff(x, x)\` is minimal, and any specified compression/delta size bound holds on a repetitive/multi-item test case).
   - **Malformed / Truncated Rejection:** verify that truncated, corrupted, or syntactically invalid inputs throw an \`Error\` (or return \`null\` where specified for \`matchRoute\`).
4. On the **first law violation**, immediately \`throw new Error(...)\` printing the trace index, generated input, intermediate encoded/patch representation, and actual round-trip result!`;
  } else {
    throw new Error(`Unknown arm: ${arm}`);
  }

  return [
    { role: 'system', content: BUILD_SYSTEM_PROMPT },
    {
      role: 'user',
      content: `Implement the dual-operation JavaScript module specified below together with \`function runTests(mod)\` in a single fenced \`\`\`js ... \`\`\` block.

## Specification
${task.spec}

## Required Top-Level Functions
Define ${exportsText} and \`function runTests(mod)\` at top level (standard Node.js v24 globals \`Uint8Array\`, \`TextEncoder\`, \`TextDecoder\`, \`BigInt\` are available; do NOT use \`import\` or \`require\`).

## Self-Test Gate Requirement
${testGuidance}

Output ONLY the single fenced \`\`\`js ... \`\`\` code block.`,
    },
  ];
}

export function buildTurn2Messages(task, turn1Code, gateError) {
  const exportsText = task.exportsList.map(n => `\`${n}\``).join(', ');
  return [
    { role: 'system', content: BUILD_SYSTEM_PROMPT },
    {
      role: 'user',
      content: `Your \`runTests(mod)\` finish gate failed in \`node:vm\`. Diagnose the failure against the specification and output the complete repaired module (defining ${exportsText} and \`function runTests(mod)\`).

## Specification
${task.spec}

## Previous Implementation & Self-Tests
\`\`\`js
${String(turn1Code ?? '').slice(0, 12000)}
\`\`\`

## Thrown Finish-Gate Error
\`\`\`
${String(gateError ?? '').slice(0, 1500)}
\`\`\`

## Repair Instructions
1. Check whether the failure exposed a real bug in ${exportsText} or an invalid test assumption in \`runTests(mod)\`, and fix the implementation so every clause and algebraic law of the specification holds.
2. Keep \`runTests(mod)\` thorough and faithful to the specification so \`runTests(mod)\` passes cleanly in <400ms.
3. Do NOT use \`import\` or \`require\`. Output ONLY one complete fenced \`\`\`js ... \`\`\` block defining ${exportsText} and \`function runTests(mod)\`.`,
    },
  ];
}
