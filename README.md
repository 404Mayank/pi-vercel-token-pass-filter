# pi-vercel-token-pass-filter

**Vercel AI Gateway for Pi, showing only the models your key can actually call — with the gateway's own thinking/effort levels wired in.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Pi tested on 1.12.0](https://img.shields.io/badge/Pi-tested_on_1.12.0-6b4eff)](https://pi.dev)
[![pi-package](https://img.shields.io/badge/pi-package-6b4eff)](https://pi.dev/packages)

Pi ships a built-in `vercel-ai-gateway` provider with 313 chat models. On a token-pass-scoped key, most of those cannot be called: Vercel's `/v1/models?include_availability` marks them `ineligible` (`reason: "token_pass_key_scope"`). Pi also never reads the gateway's `reasoning_options`, so `xhigh`/`max` stay hidden and thinking is sent with the legacy `budget_tokens` path instead of effort levels.

This extension replaces Pi's provider for that id (it does not add a second one) with a filtered catalog:

- only rows your key can use (`model_eligibility.status === "eligible"`, `evaluated_runtime === "http"`), and only while the gateway reports `request_context_availability.http.status === "available"`;
- `reasoning` / `thinkingLevelMap` / `compat.forceAdaptiveThinking` derived from each model's `reasoning_options` and `tags`, so Pi sends `thinking: {type: "adaptive"}` + `output_config.effort` (what Vercel's Anthropic-compatible endpoint honors). Without it Pi falls back to `budget_tokens`, which does not track effort levels reliably and collapses `xhigh`/`max` to `high`;
- `off` maps to `thinking: {type: "disabled"}` when the model supports `none` or a toggle; toggle-only models stay on the budget path;
- `compat.allowEmptySignature: true`, because Vercel's translations of non-Claude models return thinking blocks with empty signatures;
- the mapped list cached in Pi's `models-store` entry with a 4h TTL keyed to a SHA-256 fingerprint of the API key; a changed key refreshes immediately, a stale cache refreshes on the next refresh call.

No models or per-model thinking settings are hard-coded — new or changed gateway models are picked up automatically on refresh. The `compat` flags are documented Pi model fields (`models-configuration.md` → `anthropic-messages`), not undocumented switches.

## Requirements

- **Pi 1.12.0** tested (declares `@earendil-works/pi-ai` as its only peer dependency). The extension relies on Pi's documented "complete Provider becomes the composition base" registration, `context.stored` / `context.publish` refresh contract, and `models-store`; future Pi versions may need updates.
- **A Vercel AI Gateway API key**, through any of Pi's normal paths: `AI_GATEWAY_API_KEY` in the environment, `/login` → Vercel AI Gateway, or an `auth.json` entry.
- A **token-pass-scoped key** is the intended use, but the filter is generic over `model_eligibility`: any scoped key gets its own eligible subset.

### The "Restrict to Token Pass only" key option

In the Vercel dashboard, **AI Gateway → API Keys → Create API Key → Advanced Configuration** has a **"Restrict to Token Pass only"** toggle. Vercel's token-pass CLI/setup flow turns it on automatically for the key it creates. A key with that scope may only call token-pass-eligible models; `/v1/models?include_availability` marks every other language model as:

```json
"model_eligibility": {
  "category": "policy",
  "evaluated_runtime": "http",
  "reason": "token_pass_key_scope",
  "status": "ineligible"
}
```

A typical token-pass response has ~331 language rows: ~9 `eligible`, ~322 `ineligible` with `token_pass_key_scope`.

## Install

```sh
pi install npm:pi-vercel-token-pass-filter
# or from a checkout:
pi install ./pi-vercel-token-pass-filter
# try without adding it to settings:
pi -e ./extensions/vercel-token-pass-filter.ts
```

Then `/model` lists only the models your key can use; `pi --list-models` matches.

## Drawbacks, quirks and limits

- **Stock Pi already has Vercel AI Gateway.** The built-in provider is offered in `/login` as an API-key provider and appears in `/model` / `--list-models` once `AI_GATEWAY_API_KEY` or a stored key exists. Stock Pi lists all 313 chat models and ignores `reasoning_options`, so on a token-pass key most entries fail at request time and `xhigh`/`max` are hidden. This extension **replaces** that provider (same id, composition base).
- **Replaces, not augments.** Because the provider id is shared, the stock provider's classifier models (30 `typesafe-system-one` rows) and any image models are no longer exposed (`getAllModels` is chat-only). If the extension fails to load or is disabled, Pi silently falls back to the stock catalog: unfiltered 313 models, budget thinking.
- **Cold start / offline.** Before the first live fetch (or offline with no cache), the provider seeds from Pi's stock catalog (313 models). Those rows include models a token-pass key cannot call and lack the `reasoning_options`-derived `thinkingLevelMap`/`forceAdaptiveThinking` (upstream pi issue [#13895](https://github.com/earendil-works/pi/issues/13895)), so they use Pi's budget-based thinking until the first background refresh replaces and persists the mapped list.
- **No manual force refresh.** The cache TTL is 4h and Pi passes no `force` flag to extension providers (`pi update --models` builds a runtime without extensions). `/model` within the TTL serves the cached list without a network request. Refreshes happen on TTL expiry, API-key change (fingerprint), a cold cache, or when the store entry is removed.
- **`pi update --models` overwrites the persisted entry.** It runs without extensions and writes the stock Vercel catalog shape into the same `models-store` key. The next online start refreshes and rewrites ours; an offline start falls back to the stock 313 baseline.
- **Store and internals coupling.** The persisted entry carries extra `version` and `keyHash` fields in Pi's `models-store` (documented entry: `models` + optional `checkedAt`/`lastModified`/`etag`/`source`). They survive today because Pi's `withKnownModelTypes` spreads the entry, but that is implementation behaviour: if a future Pi validates the envelope, the extension treats the entry as missing and uses the stock baseline until its next successful fetch.
- **Catalog shape dependency.** Eligibility expects `model_eligibility.status === "eligible"` and `evaluated_runtime === "http"`, and the response must report `request_context_availability.http.status === "available"`. If Vercel changes those fields, or HTTP availability is unavailable/partial and no rows pass, the refresh throws (`empty model catalog…` / availability) and the cached/baseline list is kept; the failure surfaces in `/model` ("Could not refresh … using cached models.") and the background warning is suppressed when stderr is a TTY so it does not draw over the TUI.
- **Eligibility is per key, not literally "token pass".** Any scoped key gets filtered by its own `model_eligibility` rows; a normal gateway key simply has a different eligible subset. Requests still authenticate with the key Pi resolves (`AI_GATEWAY_API_KEY`, `/login`, or `auth.json`).
- **Default model preference.** Prefers `deepseek/deepseek-v4.1-flash` when eligible, otherwise the first eligible row; a saved `defaultProvider`/`defaultModel` or `/model` choice still wins.
- **Cost metadata is simplified.** `cost.tiers` (long-context pricing) is not mapped, so long-context models display their base rate; `cacheWrite` falls back to the input price when Vercel omits it (conservative overestimate). `inputLimits` is dropped because Pi's resize defaults already match Vercel's.
- **Chat only.** No classifier or image models; `chatApis`/`classify`/api implementations are inherited from the stock provider but have no models to act on.

## Development

- Source: `extensions/vercel-token-pass-filter.ts`.
- Quick load: `pi -e ./extensions/vercel-token-pass-filter.ts`.
- Startup timings: `PI_TIMING=1 PI_STARTUP_BENCHMARK=1 pi` (needs a TTY; wrap in `script -qec '…' /dev/null`).
- Thinking-state checks via RPC: `pi --mode rpc --model vercel-ai-gateway/<model>` and send `get_available_thinking_levels` / `get_state` / `set_thinking_level`.
- Store: `~/.pi/agent/models-store.json` → `vercel-ai-gateway` (`{version, models, checkedAt, keyHash}`).
