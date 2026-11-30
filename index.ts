import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { Model, Plugin, Provider } from "@opencode/plugin"

interface Remote {
  id: string
  input: number
  output: number
}

interface Probe {
  context?: number
  reasoning?: boolean
  generation?: boolean
}

interface Target {
  providerID: Provider.ID
  baseURL: string
  apiKey?: string
  patterns: RegExp[]
  interval: number
}

interface ProviderOption {
  providerID?: unknown
  baseURL?: unknown
  apiKey?: unknown
  exclude?: unknown
  refreshInterval?: unknown
}

const PROBE_PATHS = ["/get_model_info", "/model_info", "/get_server_info", "/info", "/props", "/version"]

function collectProbe(value: unknown, probe: Probe, depth: number): void {
  if (depth > 6 || typeof value !== "object" || value === null) return
  if (Array.isArray(value)) {
    for (const item of value) collectProbe(item, probe, depth + 1)
    return
  }
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    const lower = key.toLowerCase()
    if (probe.context === undefined && lower === "max_position_embeddings" && typeof item === "number" && item > 0) {
      probe.context = item
    }
    if (probe.reasoning === undefined && lower === "reasoning_parser") {
      if (typeof item === "string" && item.length > 0) probe.reasoning = true
      else if (item === null || item === "" || item === false) probe.reasoning = false
    }
    if (probe.generation === undefined && lower === "is_generation" && typeof item === "boolean") {
      probe.generation = item
    }
    collectProbe(item, probe, depth + 1)
  }
}

async function probeProvider(target: Target): Promise<Probe> {
  const probe: Probe = {}
  const base = target.baseURL.replace(/\/+$/, "")
  const headers = target.apiKey ? { Authorization: `Bearer ${target.apiKey}` } : {}
  await Promise.all(
    PROBE_PATHS.map(async (path) => {
      try {
        const response = await fetch(`${base}${path}`, { headers })
        if (!response.ok) return
        const body: unknown = await response.json()
        collectProbe(body, probe, 0)
      } catch {}
    }),
  )
  return probe
}

function readProviderSettings(providerID: string): { baseURL?: string; apiKey?: string } {
  try {
    const raw = readFileSync(join(homedir(), ".config", "opencode", "opencode.json"), "utf8")
    const config = JSON.parse(raw) as {
      provider?: Record<string, { options?: Record<string, unknown> }>
      providers?: Record<string, { settings?: Record<string, unknown> }>
    }
    const options = config.provider?.[providerID]?.options ?? config.providers?.[providerID]?.settings ?? {}
    return {
      baseURL: typeof options.baseURL === "string" ? options.baseURL : undefined,
      apiKey: typeof options.apiKey === "string" ? options.apiKey : undefined,
    }
  } catch {
    return {}
  }
}

function parseTargets(options: Record<string, unknown>, fallbackInterval: number): Target[] {
  const entries = Array.isArray(options.providers) ? (options.providers as ProviderOption[]) : []
  const targets: Target[] = []
  for (const entry of entries) {
    if (typeof entry?.providerID !== "string") continue
    const stored = readProviderSettings(entry.providerID)
    const baseURL = typeof entry.baseURL === "string" ? entry.baseURL : stored.baseURL
    if (!baseURL) continue
    const apiKey = typeof entry.apiKey === "string" ? entry.apiKey : stored.apiKey
    const patterns = Array.isArray(entry.exclude)
      ? entry.exclude.filter((pattern): pattern is string => typeof pattern === "string").map((pattern) => new RegExp(pattern))
      : []
    const interval = typeof entry.refreshInterval === "number" ? entry.refreshInterval * 1000 : fallbackInterval
    targets.push({
      providerID: Provider.ID.make(entry.providerID),
      baseURL,
      apiKey,
      patterns,
      interval,
    })
  }
  return targets
}

async function loadInventory(target: Target): Promise<{ models: Remote[]; probe: Probe }> {
  const [models, probe] = await Promise.all([loadModels(target), probeProvider(target)])
  const usable = probe.generation === false ? [] : models
  return { models: usable, probe }
}

async function loadModels(target: Target): Promise<Remote[]> {
  const response = await fetch(`${target.baseURL.replace(/\/+$/, "")}/models`, {
    headers: target.apiKey ? { Authorization: `Bearer ${target.apiKey}` } : {},
  })
  if (!response.ok) throw new Error(`model discovery fetch failed for ${target.providerID}: ${response.status}`)
  const body = (await response.json()) as {
    data?: Array<{ id: string; mode?: string; max_input_tokens?: number; max_output_tokens?: number }>
  }
  return (body.data ?? [])
    .filter((entry) => (entry.mode ?? "chat") === "chat")
    .filter((entry) => !target.patterns.some((pattern) => pattern.test(entry.id)))
    .map((entry) => ({
      id: entry.id,
      input: entry.max_input_tokens ?? 0,
      output: entry.max_output_tokens ?? 0,
    }))
}

export default Plugin.define({
  id: "model-discovery",
  async setup(ctx) {
    const options = (ctx.options ?? {}) as Record<string, unknown>
    const fallbackInterval =
      typeof options.refreshInterval === "number" ? options.refreshInterval * 1000 : 5 * 60_000
    const targets = parseTargets(options, fallbackInterval)
    if (targets.length === 0) return

    const inventories = new Map<string, { models: Remote[]; probe: Probe }>()
    await Promise.all(
      targets.map(async (target) => {
        try {
          inventories.set(target.providerID, await loadInventory(target))
        } catch {}
      }),
    )

    await ctx.model.transform((editor) => {
      for (const target of targets) {
        const inventory = inventories.get(target.providerID)
        if (!inventory) continue
        for (const remote of inventory.models) {
          const modelID = Model.ID.make(remote.id)
          if (editor.get(target.providerID, modelID)) continue
          editor.update(target.providerID, modelID, (draft) => {
            draft.name = remote.id
            draft.enabled = true
            draft.capabilities.tools = true
            if (inventory.probe.reasoning === true) draft.capabilities.reasoning = true
            const reported = remote.input + remote.output
            if (reported > 0) {
              draft.limit = { context: reported, input: remote.input, output: remote.output }
            } else if (inventory.probe.context) {
              draft.limit = { ...draft.limit, context: inventory.probe.context }
            }
          })
        }
      }
    })

    const timers = targets.map((target) =>
      setInterval(() => {
        void loadInventory(target)
          .then(async (next) => {
            inventories.set(target.providerID, next)
            await ctx.model.reload()
          })
          .catch(() => {})
      }, target.interval),
    )

    return () => timers.forEach(clearInterval)
  },
})
