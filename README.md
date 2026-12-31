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

## Behaviour and limits

- **Cold start / offline:** before the first successful live fetch (or while offline with no cache), the provider seeds from Pi's built-in Vercel catalog (313 chat models). Those built-in rows don't carry the `reasoning_options`-derived `thinkingLevelMap`/`forceAdaptiveThinking` yet (upstream pi issue [earendil-works/pi#13895](https://github.com/earendil-works/pi/issues/13895)), so they use Pi's default budget-based thinking until the first background refresh replaces and persists the mapped list. They also include models a token-pass key cannot call.
- **`/model` within the 4-hour TTL** shows the cached list without a network fetch (Pi's own remote-catalog gating behaves the same). A stale cache, a changed API key, a cold cache, or a `force` refresh (not passed by Pi for extensions today) fetches.
- **`pi update --models`** builds a runtime without extensions and writes Pi's built-in Vercel catalog shape into the same `models-store` key; the next online start refreshes and rewrites ours, an offline start falls back to the built-in 313.
- **Chat models only:** Vercel's classifier models (and any image models) are not exposed by this provider.
- **Default model:** prefers `deepseek/deepseek-v4.1-flash` when eligible, otherwise the first eligible model; a saved `/model` choice still wins.
- **Chat-only `getAllModels`** and the native-provider wiring rely on Pi's documented "complete Provider becomes the composition base" behaviour plus Pi's `context.stored` / `context.publish` refresh contract; tested with Pi 1.12.0 (`@earendil-works/pi-ai` peer). `models.json` overrides still compose above this provider.
- Extra fields in the persisted entry (`version`, `keyHash`) are preserved by Pi's model store today; if a future Pi changes that envelope, the extension falls back to the built-in baseline until the next successful fetch.

## Development

- Source: `extensions/vercel-token-pass-filter.ts`.
- Quick load: `pi -e ./extensions/vercel-token-pass-filter.ts`.
- Startup timings: `PI_TIMING=1 PI_STARTUP_BENCHMARK=1 pi` (needs a TTY; wrap in `script -qec '…' /dev/null`).
- Thinking-state checks via RPC: `pi --mode rpc --model vercel-ai-gateway/<model>` and send `get_available_thinking_levels` / `get_state` / `set_thinking_level`.
- Store: `~/.pi/agent/models-store.json` → `vercel-ai-gateway` (`{version, models, checkedAt, keyHash}`).
