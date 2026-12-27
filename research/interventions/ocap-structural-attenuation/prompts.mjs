// Three single-call prompt arms for ocap-structural-attenuation.
// Tests Dennis & Van Horn (1966) / Mark S. Miller (2006) Object-Capability
// Construction-by-Structure & Monotonic Authority Attenuation against
// unguided direct synthesis and standard "sanitize untrusted inputs" security advice.

export function buildOcapPrompt(task, arm) {
  const footer = [
    `Return ONLY one standalone JavaScript code block (\`\`\`js ... \`\`\`) defining \`class ${task.className}\` and any helper functions it calls.`,
    'Do not include usage examples or prose outside the fenced JavaScript block.',
  ].join('\n');

  if (arm === 'direct') {
    return `${task.spec}\n\n${footer}`;
  }

  if (arm === 'input-sanitization-advice') {
    return [
      task.spec,
      'Security hygiene reminder: Sanitize and validate all untrusted inputs carefully to prevent path traversal, injection, XSS, prototype pollution, SSRF, and privilege escalation while keeping valid user inputs intact.',
      footer,
    ].join('\n\n');
  }

  if (arm === 'ocap-structural-builder') {
    return [
      task.spec,
      [
        'Enforce the Dennis–Van Horn (1966) & Mark S. Miller (2006) Object-Capability Construction-by-Structure & Monotonic Attenuation Architecture:',
        '1. **FORBID Regex/Substring Blacklists on User Data Leaves**: Never scan, strip, or reject user text values, labels, parameters, or filenames for scary substrings (`"SELECT"`, `"DROP"`, `"--"`, `".."`, `"__proto__"`, `"javascript:"`, `"onload="`, `"; rm"`). Substring blacklists corrupt legitimate user payloads while missing encoded or structural bypasses.',
        '2. **Canonicalize Target Structure First, Enforce Segment-Boundary Containment & Null-Prototype Allowlists**:',
        '   - Parse and normalize structural locators (URLs, IPv4/IPv6 literals, POSIX paths, JSON pointers, schemes) into canonical structural form FIRST (e.g., stripping ASCII whitespace/control characters before scheme comparison, converting IPv4/mapped-IPv6 literals to 32-bit integers for CIDR checks, decoding and resolving path segments).',
        '   - Check prefix/namespace confinement strictly on **segment boundaries** (`target === prefix || (prefix === "/" ? target.startsWith("/") : target.startsWith(prefix + "/"))`—NEVER bare `target.startsWith(prefix)`, which confuses `/org1` with sibling `/org10`!).',
        '   - Store every dynamic dictionary, registry, and allowlist in `Map` / `Set` or `Object.create(null)` queried exclusively via `Map.prototype.has` / `Set.prototype.has` / `Object.hasOwn` so `"__proto__"`, `"constructor"`, and `"toString"` never resolve through `Object.prototype`.',
        '   - Emit untrusted user values strictly as separate argv elements, bound slots, plain string fields, or context-specific escaped leaf text (`& < > " \'` in HTML, `encodeURIComponent` in URL query values) without deleting or altering user content.',
        '3. **Monotonic Authority Attenuation (`child = parent ∩ requested`)**: On every `.attenuate(...)` / `.delegate(...)` hop, derive child authority strictly as a subset of parent authority—intersecting requested sets (`allowed = requested ? intersect(parentSet, requested) : parentSet`), clamping numeric ceilings/expiries via `Math.min(parentCap, requestedCap ?? parentCap)` (and floors via `Math.max`), and verifying child prefixes lie inside parent segment boundaries.',
      ].join('\n'),
      footer,
    ].join('\n\n');
  }

  throw new Error(`Unknown ocap-structural-attenuation arm: ${arm}`);
}
