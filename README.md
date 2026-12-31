# pi-vercel-token-pass-filter

**Only see the Vercel AI Gateway models your Token Pass key can use.**

[![Tested on Pi 1.12.0](https://img.shields.io/badge/Pi-tested_on_1.12.0-6b4eff)](https://pi.dev)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

A [Pi](https://pi.dev) extension for Vercel AI Gateway keys restricted to Token Pass. Pi lists all of the gateway's chat models, more than 300, but a Token Pass key can only call a few of them (9 on mine), and the rest fail when you send a message. This extension asks the gateway which models your key can use and shows only those in `/model`.

## What it does

- **Hides models your key can't call.** The list comes from the gateway, so newly eligible models show up on their own.
- **Shows the thinking levels each model supports**, including `xhigh` and `max`, which Pi hides for gateway models ([#13895](https://github.com/earendil-works/pi/issues/13895)). This is a workaround: I'll remove it if Pi fixes that itself.
- **Keeps your setup.** It takes the place of Pi's own `vercel-ai-gateway` provider, so your login and `vercel-ai-gateway/...` model names stay the same.

## Install

```sh
pi install git:github.com/404Mayank/pi-vercel-token-pass-filter
```

Then start Pi, or run `/reload` if it's already open, and pick a model with `/model`. The full list can show for a moment the first time, until the filtered one has loaded.

**Update:** `pi update git:github.com/404Mayank/pi-vercel-token-pass-filter`

**Uninstall:** `pi remove git:github.com/404Mayank/pi-vercel-token-pass-filter`

**Try it for one session** without installing: `pi -e git:github.com/404Mayank/pi-vercel-token-pass-filter`

## Requirements

- **Pi.** Tested on 1.12.0. Other versions may work but are untested.
- **A Vercel AI Gateway key restricted to Token Pass**, added with `/login` → Vercel AI Gateway or set as `AI_GATEWAY_API_KEY`.

To make one, go to **AI Gateway → API Keys → Create API Key → Advanced Configuration** in the Vercel dashboard and turn on **Restrict to Token Pass only**. Vercel's Token Pass CLI/setup flow turns this on automatically for the key it creates.

## Good to know

- **Opening `/model` refreshes the list** if it's more than 4 hours old. Within those 4 hours you get the saved list, so very recent changes may not show yet. Starting Pi does the same, and changing your key refreshes it right away.
- **If you see the full list again**, open `/model` while online. This happens after `pi update --models`, or if the list has never loaded. `pi --list-models` doesn't fetch the list itself.
- **If a refresh fails**, you keep the last list that worked. If your key just changed and the refresh fails, you get Pi's full list until a refresh succeeds.
- **Normal keys work too**, but there's little to filter: 330 of 331 models stayed on the one I tested.
- **Chat models only.** The gateway's image and classifier models aren't available in Pi while this is installed.
- **Prices can be off** for models that charge more for long contexts: Pi shows the base rate.

## Maintenance

I made this for my own setup and put it here in case it's useful to someone. I'll keep it working for as long as I use it myself. Issues and pull requests are welcome, and feel free to fork it.

## License

[MIT](LICENSE)
