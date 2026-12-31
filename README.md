# pi-vercel-token-pass-filter

**Vercel AI Gateway for Pi, filtered to the models your key can actually call — plus a temporary fix for gateway thinking levels.**

[![Pi tested on 1.12.0](https://img.shields.io/badge/Pi-tested_on_1.12.0-6b4eff)](https://pi.dev)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Pi ships a built-in `vercel-ai-gateway` provider with 313 chat models. On a key restricted to Vercel's Token Pass, most of those fail at request time — usually only around 9 are actually eligible. This extension replaces that provider with only the models your key can call.

It also works around an upstream Pi bug ([#13895](https://github.com/earendil-works/pi/issues/13895)): Pi's built-in Vercel catalog is missing thinking/effort configuration for most models, which hides `xhigh` and `max` and falls back to `budget_tokens` instead of the adaptive effort config the gateway expects. **The thinking fix is temporary** — once it is merged upstream in Pi, I'll remove that workaround and keep this extension focused on model filtering only.

## Requirements

- **Pi 1.12.0** (tested on 1.12.0; relies on Pi's provider registration and model store, so future Pi updates may need adjustments).
- **A Vercel AI Gateway API key**, via `AI_GATEWAY_API_KEY`, `/login` → Vercel AI Gateway, or `~/.pi/agent/auth.json`.

Built with Vercel's **"Restrict to Token Pass only"** key option in mind (**AI Gateway → API Keys → Create API Key → Advanced Configuration**, which Vercel's token-pass CLI setup enables automatically), though it works for any scoped key because it filters from the gateway's own eligibility response.

## Install

```sh
pi install git:github.com/404Mayank/pi-vercel-token-pass-filter
```

If Pi is already running, run `/reload`.

To try it for one session without adding it to your settings:

```sh
pi -e git:github.com/404Mayank/pi-vercel-token-pass-filter
```

Or from a local clone:

```sh
pi install .
# or try without installing:
pi -e ./extensions/vercel-token-pass-filter.ts
```

Once loaded, `/model` and `pi --list-models` list only the models your key can use.

## What it does

- **Replaces the built-in `vercel-ai-gateway` provider** instead of adding a second one, so your existing auth and `vercel-ai-gateway/...` model references keep working.
- **Shows only eligible chat models** from Vercel's `/v1/models?include_availability` endpoint (when the gateway reports HTTP availability as `available`). New gateway models show up automatically without hard-coded lists.
- **Wires thinking and effort levels** *(temporary until [#13895](https://github.com/earendil-works/pi/issues/13895) is merged)* by reading each model's `reasoning_options`: models with effort values use adaptive thinking and `output_config.effort` (`off` through `max` based on what the model supports), toggle-only or budget-only models stay on the budget path, and empty thinking signatures are allowed for non-Claude models.
- **Caches the catalog for 4 hours** per API key so startup stays fast; changing your API key refreshes on the next run.

## Good to know

- **Chat models only.** While active, the built-in provider's classifier and image models aren't exposed. Disable or remove the extension to go back to Pi's stock catalog.
- **Cold start and offline behavior.** Before the first online refresh finishes (or offline with no cache), Pi seeds from its built-in catalog (313 models in Pi 1.12.0) — which still includes ineligible models and lacks the thinking fix until the live fetch replaces it.
- **No manual refresh command.** Within the 4-hour cache window, `/model` serves the cached list without hitting the network. A changed API key, an expired cache, or removing the `vercel-ai-gateway` entry in `~/.pi/agent/models-store.json` triggers a fresh fetch. If a refresh fails or returns no eligible models, Pi keeps the cached list and `/model` warns about the failure.
- **`pi update --models` resets the cache.** It runs without extensions and writes the stock catalog entry into `models-store.json`; the next online Pi start refreshes and restores the filtered list.
- **Default model and pricing details.** Prefers `deepseek/deepseek-v4.1-flash` when eligible (otherwise the first eligible model), though your saved `/model` choice or default settings still win. Tiered long-context pricing isn't mapped (base rates are shown), and omitted cache-write prices fall back to the input rate.

## Maintenance

I built this for my own setup and am sharing it in good faith in case it's useful to someone. I maintain it while I'm using it myself, so active updates may stop down the line if my setup changes — still, feel free to open an issue or pull request, or fork it for your own setup.

## License

[MIT](LICENSE)
