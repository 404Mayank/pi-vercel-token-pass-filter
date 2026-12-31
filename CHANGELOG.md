# Changelog

## [0.1.0] - 2026-12-31

- Initial release.
- Replaces Pi's built-in `vercel-ai-gateway` provider with one filtered to `model_eligibility`-eligible HTTP models (token-pass key scope) and checks `request_context_availability`.
- Derives `reasoning`, `thinkingLevelMap`, and `compat.forceAdaptiveThinking` from the gateway's `reasoning_options`, so effort levels are sent as `output_config.effort` with adaptive thinking.
- Caches the mapped catalog in Pi's `models-store` with a 4-hour TTL and key fingerprint; restores from `context.stored`.
