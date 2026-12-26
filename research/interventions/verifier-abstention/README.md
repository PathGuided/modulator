# Can confidence guide a limited audit?

If we can inspect only a quarter of decisions, do the least confident ones contain more errors than a random sample? A ranking could help prioritize a queue even if some wrong answers look certain.

**Hold as a general policy.** In the [retrospective replay](trials/quarter/history.md), ranking by low confidence identified more wrong patch verdicts than random sampling on average, but missed errors even under the most favorable resolution of ties. The advantage varied across models and tasks. Ember's patch reviews merit a fresh test.

## When two answers should agree

In a [follow-up replay](trials/reminder/history.md), prioritizing verdicts that changed after an irrelevant edit and then using confidence brought all nine errors into the same 44 audit slots. The paired calls already existed. When only the original verdict was eligible, one false approval escaped in the asset-example condition. Test the cost of acquiring the second answer before adopting this ranking.
