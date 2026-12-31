import { createHash } from "node:crypto"
import { builtinProviders } from "@earendil-works/pi-ai/providers/all"

const PROVIDER_ID = "vercel-ai-gateway"
const CHAT_API = "anthropic-messages"
const FETCH_TIMEOUT_MS = 10_000
const CATALOG_TTL_MS = 4 * 60 * 60 * 1000
const STORE_VERSION = 1
const PI_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"]

type VercelModel = Record<string, any>

const baseProvider = builtinProviders().find((provider) => provider.id === PROVIDER_ID)
if (!baseProvider) throw new Error(`Built-in provider "${PROVIDER_ID}" is not available in this pi-ai`)

function positiveNumber(value: unknown): number | undefined {
  const number = typeof value === "string" ? Number(value) : value
  return typeof number === "number" && Number.isFinite(number) && number > 0 ? number : undefined
}

function perMillion(value: unknown): number | undefined {
  const number = typeof value === "string" ? Number(value) : value
  if (typeof number !== "number" || !Number.isFinite(number) || number < 0) return undefined
  return Math.round(number * 1e12) / 1e6
}

function credentialKey(credential: any): string | undefined {
  if (!credential) return undefined
  if (credential.type === "api_key") return typeof credential.key === "string" && credential.key ? credential.key : undefined
  if (credential.type === "oauth") return typeof credential.access === "string" && credential.access ? credential.access : undefined
  return undefined
}

function keyFingerprint(key: string): string {
  return createHash("sha256").update(key).digest("hex").slice(0, 16)
}

function reasoningInfo(row: VercelModel) {
  const options: any[] = Array.isArray(row.reasoning_options) ? row.reasoning_options : []
  const hasToggle = options.some((option) => option && option.type === "toggle")
  const hasBudget = options.some((option) => option && option.type === "budget_tokens")
  const efforts = new Set<string>()
  for (const option of options) {
    if (!option || option.type !== "effort" || !Array.isArray(option.values)) continue
    for (const value of option.values) {
      if (typeof value === "string" && value.length > 0) efforts.add(value)
    }
  }
  const tags = new Set<string>(Array.isArray(row.tags) ? row.tags : [])
  const reasoning = hasToggle || efforts.size > 0 || hasBudget || tags.has("reasoning")
  if (!reasoning) return { reasoning: false, thinkingLevelMap: undefined, adaptive: false }

  // No named effort levels: pi's default off..high levels apply, and a toggle lets
  // the request disable thinking. Budget-based APIs use the budget path for these.
  if (efforts.size === 0) {
    return { reasoning: true, thinkingLevelMap: hasToggle ? { off: "none" } : undefined, adaptive: false }
  }

  const map: Record<string, string | null> = {}
  for (const level of PI_LEVELS) {
    if (level === "off") {
      map[level] = efforts.has("none") || hasToggle ? "none" : null
    } else {
      map[level] = efforts.has(level) ? level : null
    }
  }
  // Effort levels are what the gateway honors on the Anthropic Messages route
  // (output_config.effort); the budget path ignores thinkingLevelMap values.
  return { reasoning: true, thinkingLevelMap: map, adaptive: true }
}

function mapModel(row: VercelModel, baseUrl: string) {
  const rawInput = Array.isArray(row.modalities?.input) ? row.modalities.input : []
  const input = [
    ...new Set(
      rawInput.filter((item: unknown): item is "text" | "image" => item === "text" || item === "image"),
    ),
  ]
  if (input.length === 0) input.push("text")

  const pricing = row.pricing && typeof row.pricing === "object" ? row.pricing : {}
  const inputCost = perMillion(pricing.input) ?? 0
  const outputCost = perMillion(pricing.output) ?? 0
  const cacheRead = perMillion(pricing.input_cache_read) ?? inputCost
  const cacheWrite = perMillion(pricing.input_cache_write) ?? inputCost
  const { reasoning, thinkingLevelMap, adaptive } = reasoningInfo(row)

  return {
    type: "chat" as const,
    id: row.id as string,
    name: typeof row.name === "string" && row.name.length > 0 ? row.name : (row.id as string),
    api: CHAT_API,
    baseUrl,
    provider: PROVIDER_ID,
    reasoning,
    input,
    cost: {
      input: inputCost,
      output: outputCost,
      cacheRead,
      cacheWrite,
    },
    contextWindow: Math.trunc(positiveNumber(row.context_window) ?? 200_000),
    maxTokens: Math.trunc(positiveNumber(row.max_tokens) ?? 32_000),
    ...(thinkingLevelMap ? { thinkingLevelMap } : {}),
    compat: { allowEmptySignature: true, ...(adaptive ? { forceAdaptiveThinking: true } : {}) },
  }
}

function isEligible(row: VercelModel) {
  return (
    row &&
    typeof row.id === "string" &&
    row.id.length > 0 &&
    row.type === "language" &&
    row.model_eligibility?.status === "eligible" &&
    row.model_eligibility?.evaluated_runtime === "http"
  )
}

async function fetchModels(apiKey: string, baseUrl: string, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS)
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout
  const response = await fetch(`${baseUrl.replace(/\/+$/, "")}/v1/models?include_availability`, {
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    signal: combined,
  })
  if (!response.ok) throw new Error(`Vercel model discovery failed with HTTP ${response.status}`)
  const payload = await response.json()
  const httpStatus = payload?.request_context_availability?.http?.status
  if (typeof httpStatus === "string" && httpStatus !== "available") {
    throw new Error(`Vercel gateway HTTP availability is "${httpStatus}"`)
  }
  const rows: VercelModel[] = Array.isArray(payload?.data) ? payload.data : []
  const models = rows.filter(isEligible).map((row) => mapModel(row, baseUrl))
  if (models.length === 0) {
    const availability = payload?.availability_status ? ` (availability ${payload.availability_status})` : ""
    throw new Error(`empty model catalog${availability}`)
  }
  return models
}

function isCompleteModel(model: any): boolean {
  return (
    model &&
    (model.type ?? "chat") === "chat" &&
    typeof model.id === "string" &&
    model.id.length > 0 &&
    typeof model.name === "string" &&
    model.name.length > 0 &&
    typeof model.reasoning === "boolean" &&
    Array.isArray(model.input) &&
    model.input.length > 0 &&
    model.input.every((modality: unknown) => modality === "text" || modality === "image") &&
    model.cost &&
    ["input", "output", "cacheRead", "cacheWrite"].every(
      (key) => typeof model.cost[key] === "number" && Number.isFinite(model.cost[key]),
    ) &&
    typeof model.contextWindow === "number" &&
    Number.isFinite(model.contextWindow) &&
    model.contextWindow > 0 &&
    typeof model.maxTokens === "number" &&
    Number.isFinite(model.maxTokens) &&
    model.maxTokens > 0
  )
}

function builtinModels(): ReturnType<typeof mapModel>[] {
  return (baseProvider.getModels() as ReturnType<typeof mapModel>[]).filter(isCompleteModel)
}

function storedModels(stored: any, key: string | undefined): ReturnType<typeof mapModel>[] | undefined {
  if (!stored || stored.version !== STORE_VERSION || !Array.isArray(stored.models)) return undefined
  if (key && stored.keyHash !== keyFingerprint(key)) return undefined
  const supportedApis = new Set(baseProvider.chatApis ?? [])
  const models = stored.models.filter(
    (model: any) =>
      isCompleteModel(model) &&
      model.provider === PROVIDER_ID &&
      typeof model.baseUrl === "string" &&
      model.baseUrl.length > 0 &&
      typeof model.api === "string" &&
      supportedApis.has(model.api),
  )
  return models.length > 0 ? models : undefined
}

function catalogIsFresh(stored: any, key: string): boolean {
  return (
    stored?.version === STORE_VERSION &&
    typeof stored.checkedAt === "number" &&
    Date.now() - stored.checkedAt < CATALOG_TTL_MS &&
    stored.keyHash === keyFingerprint(key)
  )
}

function defaultModelId(models: ReturnType<typeof mapModel>[]) {
  const preferred = "deepseek/deepseek-v4.1-flash"
  return models.some((model) => model.id === preferred) ? preferred : models[0]?.id
}

export default function vercelTokenPassExtension(pi: any) {
  let currentModels: ReturnType<typeof mapModel>[] = builtinModels()

  const install = async (context: any, models: ReturnType<typeof mapModel>[]) => {
    await context.publish({ update: () => { currentModels = models } })
  }

  pi.registerProvider({
    ...baseProvider,
    getModels: () => currentModels,
    getAllModels: () => currentModels,
    getDefaultModelId: () => defaultModelId(currentModels),
    async refreshModels(context: any) {
      const key = credentialKey(context?.credential)
      const cached = storedModels(context?.stored, key)

      if (!context?.allowNetwork) {
        if (cached) await install(context, cached)
        return
      }

      if (!key) {
        if (cached) await install(context, cached)
        return
      }

      if (!context?.force && catalogIsFresh(context?.stored, key)) {
        if (cached) await install(context, cached)
        return
      }

      const baseUrl =
        typeof context?.baseUrl === "string" && context.baseUrl ? context.baseUrl : baseProvider.baseUrl
      try {
        const next = await fetchModels(key, baseUrl, context?.signal)
        if (context?.signal?.aborted) return
        await context.publish({
          persist: {
            version: STORE_VERSION,
            models: next,
            checkedAt: Date.now(),
            keyHash: keyFingerprint(key),
          },
          update: () => { currentModels = next },
        })
      } catch (error) {
        if (context?.signal?.aborted) return
        const message = error instanceof Error ? error.message : String(error)
        if (!process.stderr.isTTY) console.warn(`[vercel-token-pass-filter] model refresh failed: ${message}`)
        if (cached) await install(context, cached)
        throw error
      }
    },
  })
}
