# pi-vercel-token-pass-filter

A [Pi](https://pi.dev) extension that exposes the **Vercel AI Gateway** models your **token-pass-scoped API key** can actually use, with correct thinking/effort levels, instead of the gateway's full catalog.

## What it does

Registering the extension replaces Pi's built-in `vercel-ai-gateway` provider (as the composition base) with one that:

1. Fetches `GET https://ai-gateway.vercel.sh/v1/models?include_availability` using your key.
2. Keeps only rows Pi can actually call:
   - `type === "language"`
   - `model_eligibility.status === "eligible"`
   - `model_eligibility.evaluated_runtime === "http"`
   - and checks the response's `request_context_availability.http.status === "available"` (refuses to replace the catalog when the gateway says HTTP is unavailable).
3. Derives reasoning/thinking metadata from each model's `reasoning_options` and `tags`:
   - effort values (e.g. `none`, `low`, `high`, `max`) become a `thinkingLevelMap` (unsupported levels are hidden from `/thinking` and `/model`);
   - `compat.forceAdaptiveThinking: true` for effort-capable models, so Pi sends `thinking: {type: "adaptive"}` + `output_config.effort` (what Vercel's Anthropic-compatible endpoint honors). Without it Pi falls back to `budget_tokens`, which does not track effort levels reliably and collapses `xhigh`/`max` to `high`;
   - `off` maps to `thinking: {type: "disabled"}` when the model supports `none` or a toggle; toggle-only models take the budget path;
   - `compat.allowEmptySignature: true` (Vercel's translations of non-Claude models return thinking blocks with empty signatures).
4. caches the mapped catalog in Pi's `models-store` entry with a 4-hour TTL, keyed to a fingerprint of the API key (switching keys refreshes immediately; stale entries refresh; `pi update --models` style `force` is honored).
5. Never hard-codes models or per-model thinking settings — new/changed gateway models are picked up automatically on refresh.

`compat` flags used here are documented Pi model fields (`models-configuration.md` → `anthropic-messages`), not undocumented switches.

## The "Restrict to Token Pass only" key option

In the Vercel dashboard, **AI Gateway → API Keys → Create API Key → Advanced Configuration** has a **"Restrict to Token Pass only"** toggle. Vercel's token-pass CLI/setup flow turns it on automatically for the key it creates. A key with that scope may only call token-pass-eligible models; the gateway's `/v1/models?include_availability` response marks every other language model as:

```json
"model_eligibility": {
  "category": "policy",
  "evaluated_runtime": "http",
  "reason": "token_pass_key_scope",
  "status": "ineligible"
}
```

On a token-pass key a typical response has ~331 language models, ~9 `eligible` and ~322 `ineligible` with `token_pass_key_scope`. Pi's built-in Vercel catalog lists the whole catalog, so most entries fail at request time. This extension filters to the eligible subset (and updates as Vercel changes which models are eligible).

## Install

```sh
pi install npm:pi-vercel-token-pass-filter
# or, from a checkout:
pi install ./pi-vercel-token-pass-filter
```

Authenticate the way Pi normally does for Vercel AI Gateway:

- `export AI_GATEWAY_API_KEY=...`, or
- `/login` → Vercel AI Gateway (stored in `~/.pi/agent/auth.json`).

Then `/model` shows only the models your key can use; `pi --list-models` matches.

Local try-out without adding it to settings: `pi -e ./extensions/vercel-token-pass-filter.ts`.

## Drawbacks, quirks and limits

- **Stock Pi already has Vercel AI Gateway.** Pi bundles a `vercel-ai-gateway` provider (313 chat models) that `/login` offers as an API-key provider and that appears in `/model` and `--list-models` once `AI_GATEWAY_API_KEY` or a stored key exists. Stock Pi lists **all** of them and ignores `reasoning_options`, so on a token-pass key most entries fail at request time and `xhigh`/`max` are hidden (budget-based thinking). This extension **replaces** that provider (same id, composition base) rather than adding a second one.
- **Replaces, not augments.** Because the provider id is shared, the stock provider's classifier models (30 `typesafe-system-one` rows) and any image models are no longer exposed (`getAllModels` is chat-only). If the extension fails to load or is disabled, Pi silently falls back to the stock catalog: unfiltered 313 models, budget thinking.
- **Cold start / offline.** Before the first live fetch (or offline with no cache), the provider seeds from Pi's stock catalog (313 models). Those rows include models a token-pass key cannot call and lack the `reasoning_options`-derived `thinkingLevelMap`/`forceAdaptiveThinking` (upstream pi issue #13895), so they use Pi's budget-based thinking until the first background refresh replaces and persists the mapped list.
- **No manual force refresh.** The cache TTL is 4h and Pi passes no `force` flag to extension providers (`pi update --models` builds a runtime without extensions). `/model` within the TTL therefore serves the cached list without a network request. Refreshes happen on TTL expiry, on API-key change (fingerprint), on a cold cache, or when the store entry is removed.
- **`pi update --models` overwrites the persisted entry.** It runs without extensions and writes the stock Vercel catalog shape into the same `models-store` key. The next online start refreshes and rewrites ours; an offline start falls back to the stock 313 baseline.
- **Store and internals coupling.** The persisted entry carries extra `version` and `keyHash` fields in Pi's `models-store` (the documented entry is `models` + optional `checkedAt`/`lastModified`/`etag`/`source`). They survive today because Pi's `withKnownModelTypes` spreads the entry, but that is implementation behaviour: if a future Pi validates the envelope, the extension treats the entry as missing and uses the stock baseline until its next successful fetch. The native-provider wiring (spreading `builtinProviders()` and relying on "complete Provider becomes the composition base", `context.stored`/`context.publish`) is documented but tied to Pi internals; tested with Pi 1.12.0.
- **Catalog shape dependency.** Eligibility expects `model_eligibility.status === "eligible"` and `model_eligibility.evaluated_runtime === "http"`, and the response must report `request_context_availability.http.status === "available"`. If Vercel changes those fields, or HTTP availability is unavailable/partial and no rows pass, the refresh throws (`empty model catalog…` / availability) and the cached/baseline list is kept; the failure surfaces in `/model` ("Could not refresh … using cached models.") and the background warning is suppressed when stderr is a TTY so it does not draw over the TUI.
- **Eligibility is per key, not literally "token pass".** Any scoped key gets filtered by its own `model_eligibility` rows; a normal gateway key simply has a different eligible subset. Requests still authenticate with the key Pi resolves (`AI_GATEWAY_API_KEY`, `/login`, or `auth.json`).
- **Default model preference.** Prefers `deepseek/deepseek-v4.1-flash` when it is eligible, otherwise the first eligible row; a saved `defaultProvider`/`defaultModel` or `/model` choice still wins.
- **Cost metadata is simplified.** `cost.tiers` (long-context pricing) is not mapped, so long-context models display their base rate; `cacheWrite` falls back to the input price when Vercel omits it (conservative overestimate). `inputLimits` is dropped because Pi's resize defaults already match Vercel's.
- **Chat only.** No classifier or image models; `chatApis`/`classify`/api implementations are inherited from the stock provider but have no models to act on.

## Development

- Source: `extensions/vercel-token-pass-filter.ts`.
- Quick load: `pi -e ./extensions/vercel-token-pass-filter.ts`.
- Startup timings: `PI_TIMING=1 PI_STARTUP_BENCHMARK=1 pi` (needs a TTY; wrap in `script -qec '…' /dev/null`).
- Thinking-state checks via RPC: `pi --mode rpc --model vercel-ai-gateway/<model>` and send `get_available_thinking_levels` / `get_state` / `set_thinking_level`.
- Store: `~/.pi/agent/models-store.json` → `vercel-ai-gateway` (`{version, models, checkedAt, keyHash}`).
