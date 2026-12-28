# Current Pinned Providers for Testing

**Use the official DeepSeek API for new DeepSeek builds and reviews.** Select `deepseek/deepseek-flash` in Pi. Keep the Pareto pin for explicit reproductions of earlier runs. Do not fall back to OpenRouter. Evaluate any faster alternative separately on matched builds, including review time, completion, quality and cost.

The six routes below include two first-party APIs and four OpenRouter single-provider pins. Keep the endpoint, model revision and thinking level fixed within a pair unless one of them is the variable under test.

Every intervention trial, behavior probe, checkpoint screen, and paired A/B run on OpenRouter must target one of the four single-provider pins with `"allow_fallbacks": false`. Unpinned OpenRouter routing can silently switch quantization, KV-cache behavior, or tool-call decoding mid-run and invalidate paired comparisons. For SubQ Savant 1.5, target the official first-party `subq` provider (`https://api.subq.ai/v1`) with the pinned model ID `subq-savant-1.5` (never the floating `subq-savant-latest` alias).

*Direct DeepSeek checked 2026-12-28. Other routes checked 2026-12-27.*

---

## Officially Supported Testing Endpoints

Costs per billion total tokens (**$/1B**) use our standardized coding-agent build mix (**95.11% cache read / 3.45% uncached input / 1.44% output**). OpenRouter API rates below already reflect active promotional discounts (live-verified via `/api/v1/generation`).

| Model | Pi Selector | Route / Pin | Quant | Effective In / Cache / Out ($/1M) | Active Discount | **Current $/1B** | Base $/1B | Context / Max Out | Thinking Levels |
| --- | --- | --- | --- | --- | --- | ---: | ---: | --- | --- |
| **DeepSeek Flash (preferred)** | `deepseek/deepseek-flash` | Official `deepseek` (`https://api.deepseek.com`) | Undisclosed | `$0.300` / `$0.006` / `$1.200` peak | 50% off-peak | **$16.67 off-peak / $33.34 peak** | `$33.34` | 1M / 384,000 | `off`, `low`, `high`, `max` |
| **Tencent HY4.1 Flash** | `openrouter-tencent/tencent/hy4.1-flash` | `tencent/fp8` (`allow_fallbacks: false`) | `fp8` | `$0.0350` / `$0.00150` / `$0.1405` | **50% off** | **$4.66** | `$9.31` | 1M / 65,536 | `off` (`none`), `low`, `high` |
| **DeepSeek V4.1 Flash (1214)** | `openrouter-pareto/deepseek/deepseek-v4.1-flash-1214` | `pareto-inference/fp8` (`allow_fallbacks: false`) | `fp8` | `$0.0549` / `$0.00110` / `$0.2196` | None | **$6.10** | `$6.10` | 1M / 384,000 | `off` (`none`), `low`, `high`, `max` |
| **Mistral 5 Nano** | `openrouter-mistral-contributor/mistralai/mistral-5-nano` | `mistral/contributor` (`allow_fallbacks: false`) | `unknown` | `$0.0420` / `$0.00500` / `$0.1200` | **50% off** | **$7.93** | `$15.86` | 1M / 262,144 | `minimal`–`max` *(mandatory; `none` returns 400)* |
| **Meta Muse Ember 1.1** | `openrouter-meta/meta/muse-ember-1.1` | `meta` (`allow_fallbacks: false`) | `unknown` | `$0.0700` / `$0.00200` / `$0.3500` | None | **$9.36** | `$9.36` | 1M / 943,718 | `minimal`–`max` *(mandatory)* |
| **SubQ Savant 1.5** | `subq/subq-savant-1.5` | Official `subq` (`https://api.subq.ai/v1`, `openai-responses`) | `proprietary` | `$0.1000` / `$0.01000` / `$0.5000` | None | **$20.16** | `$20.16` | 4M / 128,000 | `minimal`–`max` *(mandatory; `none` returns 400)* |

---

## Selection Criteria & Notes

Assess routes against three criteria for reproducible coding-agent verification.

1. **No low-bit (`fp4`/`mxfp4`/`int4`) shortcuts:** Lower-bit quantizations are excluded to avoid confounding intervention effects with quantization degradation.
2. **No `spot`/`flex`/`batch` tiers:** Preemptible or batch-only endpoints are excluded so latency, retries, and timeouts stay comparable across paired arms.
3. **Cache-heavy coding economics:** Coding agent loops are ~95% cached input, so effective `$/1B` depends heavily on both cache-read pricing and real implicit prefix-cache hit rates.

### Endpoint-Specific Notes

- **Direct DeepSeek Flash.** The API returns the alias `deepseek-flash`. Record the date and the [published model version and rates](https://api-docs.deepseek.com/quick_start/pricing/) for each run. On 2026-12-28 the alias mapped to `DeepSeek-V4.1-Flash-1214`. Recheck before each pair and repeat affected pairs if the mapping changes. Budget at peak rates. For a [lower-effort review](https://api-docs.deepseek.com/guides/thinking_mode), use `low`. DeepSeek maps `medium` to `high`. Record builder and reviewer effort separately.

- **Tencent HY4.1 Flash (`tencent/fp8`):** Cheapest official testing endpoint at **$4.66/1B** while the 50% promo discount is active (`$9.31/1B` base). Live-verified for provider attribution, strict out-of-order tool arguments, multi-turn tool replay without `reasoning_content`, image input, and `none`/`low`/`high` reasoning efforts.
- **DeepSeek V4.1 Flash 1214 (`pareto-inference/fp8`):** Cheapest non-FP4, non-spot FP8 DeepSeek V4.1 Flash endpoint on OpenRouter at **$6.10/1B** (`$0.001098/M` cache reads). Declared `maxTokens` is capped at `384,000` (below the endpoint's `943,718` ceiling) for safe context headroom. Live-verified for provider attribution, strict out-of-order tool arguments, multi-turn replay, image input, `none`/`low`/`high`/`max` reasoning efforts, and implicit prompt caching (`99.2%` hit rate billed at `$0.001098/M`).
- **Mistral 5 Nano (`mistral/contributor`):** Confirmed live on `mistral/contributor` at **$7.93/1B** (`$0.042` / `$0.005` / `$0.12` per 1M with 50% promo; `$15.86/1B` base) — half the cost of `mistralai/mistral-5-flash` on the same `mistral/contributor` route (**$15.86/1B** with 50% promo, `$31.72/1B` base) and 20% cheaper than `mistralai/mistral-5-nano` on `mistral/zdr` (**$9.92/1B**). Reasoning is mandatory (`none` returns HTTP 400). Live-verified for provider attribution, strict out-of-order tool arguments, image input, and implicit prompt caching billed at `$0.005/M`.
- **Meta Muse Ember 1.1 (`meta`):** Official first-party Meta route at **$9.36/1B** (`$0.07` / `$0.002` / `$0.35` per 1M). Reasoning is mandatory (`minimal`–`max`). Set `"supportsStrictMode": false` in Pi `models.json`: Meta's strict-mode tool decoder truncates or garbles JSON string arguments immediately before `<` characters (reproduced 4/4 with `strict: true` vs 4/4 intact with `strict: false`). Modulator also strips `strict` on `before_provider_request` automatically in active mode for `muse-ember*`.
- **SubQ Savant 1.5 (`subq` official first-party API):** Direct `openai-responses` route at `https://api.subq.ai/v1` (**$20.16/1B** at `$0.10` in / `$0.01` cache read / `$0.50` out, 4M context with zero long-context surcharge). Reasoning is mandatory (`minimal`–`max`; `none` returns HTTP 400, so map `"off": null` in `thinkingLevelMap`). Live-verified on 2026-12-27 for `161–239 tok/s` output throughput, `1.61s` 36k-token prefill, parallel `function_call` decoding & multi-turn replay, and `96.4%` multi-turn `cached_tokens` hit rate. Always pin `subq-savant-1.5` rather than `subq-savant-latest`.

---

## Required Pi Pinning Contract

For **DeepSeek Flash**, use Pi's `deepseek` provider with `api: "openai-completions"` and `baseUrl: "https://api.deepseek.com"`. Check that the model uses `thinkingFormat: "deepseek"` and `requiresReasoningContentOnAssistantMessages: true` for multi-turn tool calls.

When configuring the OpenRouter providers in Pi (`models.json`), every entry must:

- Use `api: "openai-completions"` against `baseUrl: "https://openrouter.ai/api/v1"`.
- Pin a single OpenRouter endpoint tag with fallbacks disabled:
  ```json
  "compat": {
    "supportsDeveloperRole": false,
    "thinkingFormat": "openrouter",
    "supportsStrictMode": true,
    "sendSessionAffinityHeaders": true,
    "openRouterRouting": {
      "only": ["<provider-tag>"],
      "allow_fallbacks": false
    }
  }
  ```
  *(DeepSeek V4.1 Flash 1214 on `pareto-inference/fp8` also sets `"requiresReasoningContentOnAssistantMessages": true`. Meta Muse Ember 1.1 on `meta` must set `"supportsStrictMode": false` to avoid Meta's strict-mode `<` tool-argument truncation bug.)*

When configuring **SubQ Savant 1.5** in Pi (`models.json`), pin `subq-savant-1.5` directly under `providers.subq` using `api: "openai-responses"` and `baseUrl: "https://api.subq.ai/v1"`:

```json
{
  "id": "subq-savant-1.5",
  "name": "SubQ Savant 1.5",
  "reasoning": true,
  "input": ["text"],
  "thinkingLevelMap": {
    "off": null,
    "minimal": "minimal",
    "low": "low",
    "medium": "medium",
    "high": "high",
    "xhigh": "xhigh",
    "max": "max"
  },
  "cost": { "input": 0.1, "output": 0.5, "cacheRead": 0.01, "cacheWrite": 0 },
  "contextWindow": 4000000,
  "maxTokens": 128000,
  "compat": {
    "supportsMidConvoSystemMessages": false,
    "promptCacheKeyMode": "disabled",
    "supportsLongCacheRetention": false
  }
}
```

- Pass the full `provider/model` selector in evaluation and trial commands, for example:
  ```sh
  pi --provider deepseek --model deepseek-flash --thinking high
  pi --provider subq --model subq-savant-1.5 --thinking low
  ```

---

## Updating This List

Before adding or replacing an officially supported OpenRouter testing endpoint, verify all of the following live against the pinned tag with `"allow_fallbacks": false`:

1. **Provider attribution:** Confirm response `provider` matches the pinned backend.
2. **Reasoning effort matrix:** Test `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, and `max` and map unsupported levels to `null` in `thinkingLevelMap`.
3. **Strict tool decoding & replay:** Call a `strict: true` tool with optional arguments supplied out of schema order and verify every argument arrives intact, then replay a multi-turn tool response.
4. **Prompt caching & billing:** Send a >4k-token repeated prefix and confirm `cached_tokens > 0` and exact per-token billing in `/api/v1/generation`.
5. **Multimodal input (if declared):** Confirm image input returns HTTP 200 when `"image"` is listed in `input`.
