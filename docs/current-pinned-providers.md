# Current Pinned OpenRouter Providers for Testing

**These four pinned OpenRouter routes are our officially supported testing endpoints on OpenRouter for verifying Modulator interventions.**

Every intervention trial, behavior probe, checkpoint screen, and paired A/B run on OpenRouter must target one of these single-provider pins with `"allow_fallbacks": false`. Unpinned OpenRouter routing can silently switch quantization, KV-cache behavior, or tool-call decoding mid-run and invalidate paired comparisons.

*Snapshot verified live on OpenRouter: **2026-12-26**.*

---

## Officially Supported Testing Endpoints

Costs per billion total tokens (**$/1B**) use our standardized coding-agent build mix (**95.11% cache read / 3.45% uncached input / 1.44% output**). OpenRouter API rates below already reflect active promotional discounts (live-verified via `/api/v1/generation`).

| Model | Pi Selector | OpenRouter Pin (`allow_fallbacks: false`) | Quant | Effective In / Cache / Out ($/1M) | Active Discount | **Current $/1B** | Base $/1B | Context / Max Out | Thinking Levels |
| --- | --- | --- | --- | --- | --- | ---: | ---: | --- | --- |
| **Tencent HY4.1 Flash** | `openrouter-tencent/tencent/hy4.1-flash` | `tencent/fp8` | `fp8` | `$0.0350` / `$0.00150` / `$0.1405` | **50% off** | **$4.66** | `$9.31` | 1M / 65,536 | `off` (`none`), `low`, `high` |
| **DeepSeek V4.1 Flash (1214)** | `openrouter-pareto/deepseek/deepseek-v4.1-flash-1214` | `pareto-inference/fp8` | `fp8` | `$0.0549` / `$0.00110` / `$0.2196` | None | **$6.10** | `$6.10` | 1M / 384,000 | `off` (`none`), `low`, `high`, `max` |
| **Mistral 5 Nano** | `openrouter-mistral-contributor/mistralai/mistral-5-nano` | `mistral/contributor` | `unknown` | `$0.0420` / `$0.00500` / `$0.1200` | **50% off** | **$7.93** | `$15.86` | 1M / 262,144 | `minimal`–`max` *(mandatory; `none` returns 400)* |
| **Meta Muse Ember 1.1** | `openrouter-meta/meta/muse-ember-1.1` | `meta` | `unknown` | `$0.0700` / `$0.00200` / `$0.3500` | None | **$9.36** | `$9.36` | 1M / 943,718 | `minimal`–`max` *(mandatory)* |

---

## Selection Criteria & Notes

All four endpoints were selected under three constraints for realistic, reproducible coding-agent verification:

1. **No low-bit (`fp4`/`mxfp4`/`int4`) shortcuts:** Lower-bit quantizations are excluded to avoid confounding intervention effects with quantization degradation.
2. **No `spot`/`flex`/`batch` tiers:** Preemptible or batch-only endpoints are excluded so latency, retries, and timeouts stay comparable across paired arms.
3. **Cache-heavy coding economics:** Coding agent loops are ~95% cached input, so effective `$/1B` depends heavily on both cache-read pricing and real implicit prefix-cache hit rates.

### Endpoint-Specific Notes

- **Tencent HY4.1 Flash (`tencent/fp8`):** Cheapest official testing endpoint at **$4.66/1B** while the 50% promo discount is active (`$9.31/1B` base). Live-verified for provider attribution, strict out-of-order tool arguments, multi-turn tool replay without `reasoning_content`, image input, and `none`/`low`/`high` reasoning efforts.
- **DeepSeek V4.1 Flash 1214 (`pareto-inference/fp8`):** Cheapest non-FP4, non-spot FP8 DeepSeek V4.1 Flash endpoint on OpenRouter at **$6.10/1B** (`$0.001098/M` cache reads). Declared `maxTokens` is capped at `384,000` (below the endpoint's `943,718` ceiling) for safe context headroom. Live-verified for provider attribution, strict out-of-order tool arguments, multi-turn replay, image input, `none`/`low`/`high`/`max` reasoning efforts, and implicit prompt caching (`99.2%` hit rate billed at `$0.001098/M`).
- **Mistral 5 Nano (`mistral/contributor`):** Confirmed live on `mistral/contributor` at **$7.93/1B** (`$0.042` / `$0.005` / `$0.12` per 1M with 50% promo; `$15.86/1B` base) — half the cost of `mistralai/mistral-5-flash` on the same `mistral/contributor` route (**$15.86/1B** with 50% promo, `$31.72/1B` base) and 20% cheaper than `mistralai/mistral-5-nano` on `mistral/zdr` (**$9.92/1B**). Reasoning is mandatory (`none` returns HTTP 400). Live-verified for provider attribution, strict out-of-order tool arguments, image input, and implicit prompt caching billed at `$0.005/M`.
- **Meta Muse Ember 1.1 (`meta`):** Official first-party Meta route at **$9.36/1B** (`$0.07` / `$0.002` / `$0.35` per 1M). Reasoning is mandatory (`minimal`–`max`).

---

## Required Pi Pinning Contract

When configuring these providers in Pi (`models.json`), every entry must:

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
  *(DeepSeek V4.1 Flash 1214 on `pareto-inference/fp8` also sets `"requiresReasoningContentOnAssistantMessages": true`.)*
- Pass the full `provider/model` selector in evaluation and trial commands, for example:
  ```sh
  pi --provider openrouter-pareto --model deepseek/deepseek-v4.1-flash-1214 --thinking high
  ```

---

## Updating This List

Before adding or replacing an officially supported OpenRouter testing endpoint, verify all of the following live against the pinned tag with `"allow_fallbacks": false`:

1. **Provider attribution:** Confirm response `provider` matches the pinned backend.
2. **Reasoning effort matrix:** Test `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, and `max` and map unsupported levels to `null` in `thinkingLevelMap`.
3. **Strict tool decoding & replay:** Call a `strict: true` tool with optional arguments supplied out of schema order and verify every argument arrives intact, then replay a multi-turn tool response.
4. **Prompt caching & billing:** Send a >4k-token repeated prefix and confirm `cached_tokens > 0` and exact per-token billing in `/api/v1/generation`.
5. **Multimodal input (if declared):** Confirm image input returns HTTP 200 when `"image"` is listed in `input`.
