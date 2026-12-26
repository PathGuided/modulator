// Three single-call prompt arms for semijoin-preaggregation-planning.
// Tests Philip A. Bernstein & Dah-Ming Chiu (J. ACM 1981: Semijoin Reduction R \ltimes S)
// and Weipeng P. Yan & Per-Åke Larson (VLDB 1995: Eager Group-By Pushdown Before Equi-Joins)
// against unguided direct synthesis and matched-attention query accuracy & scale advice.

export function buildSemijoinPrompt(task, arm) {
  const footer = [
    `Return ONLY one standalone JavaScript code block (\`\`\`js ... \`\`\`) defining \`class ${task.className}\` and any helper functions it calls.`,
    'Do not include usage examples or prose outside the fenced JavaScript block.',
  ].join('\n');

  if (arm === 'direct') {
    return `${task.spec}\n\n${footer}`;
  }

  if (arm === 'query-correctness-scale-advice') {
    return [
      task.spec,
      'Query accuracy & performance reminder: Ensure accurate totals when parents have zero or multiple child records across several tables without double-counting or missing unmatched parents, and keep performance fast on tens of thousands of rows.',
      footer,
    ].join('\n\n');
  }

  if (arm === 'eager-preagg-hash-semijoin') {
    return [
      task.spec,
      [
        'Structure the engine concisely using the Bernstein–Chiu (1981) Semijoin & Yan–Larson (1995) Eager Pre-Aggregation Plan:',
        '1. **Constructor Max-`seq` CDC Compaction ($O(N)$ once)**: Write one helper `latestById(rows, idKey)` using a `Map` (`if (!prev || row.seq > prev.seq) map.set(id, row)`) and compact all 8 changelog tables once in the constructor so queries only scan winning snapshots.',
        '2. **Semijoin ($R \\ltimes S^+$) & Anti-Semijoin ($R \\triangleright S^-$) Key Sets ($O(N)$)**: Per query, build `qualifyingRoots: Map`, `positiveExistenceIds: Set` (mid-IDs with `>= 1` qualifying positive event), and `blockedIds: Set` (mid-IDs with ANY active blocking record), then build `qualifyingMid: Map` checking `positiveExistenceIds.has(id) && !blockedIds.has(id)` in $O(1)$. **NEVER call `.filter()`, `.find()`, or `.some()` inside any loop.**',
        '3. **Grain-by-Grain Eager Group-By Pushdown ($O(M)$)**:',
        '   - **Leaf -> Mid grain**: Scan each leaf table independently in one pass (`if (!qualifyingMid.has(midId)) continue`), folding sums into separate `Map<MidId, number>` maps and distinct-entity `Map<MidId, Set<string>>` sets, then compute each mid-entity\'s finalized net value once (zero $m \\times k$ Cartesian join fan-out!).',
        '   - **M:N Bridge -> Root grain**: Aggregate valid bridge rows into a nested `Map<MidId, Map<RootId, number>>` summing basis-point weights per `(midId, rootId)` pair first; then for each `(midId, rootId)` with `totalBps > 0`, project `Math.trunc((netMid * totalBps) / 10000)` and union distinct sets onto `rootId`.',
        '   - **Root side-table & ASCII assembly**: Pre-aggregate the root side-table independently into `Map<RootId, number>`, then assemble output in one pass over ASCII-sorted (`a < b ? -1 : a > b ? 1 : 0`) qualifying root keys.',
      ].join('\n'),
      footer,
    ].join('\n\n');
  }

  throw new Error(`Unknown semijoin-preaggregation-planning arm: ${arm}`);
}
