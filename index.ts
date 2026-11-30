import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { Model, Plugin, Provider } from "@opencode/plugin"

interface Remote {
  id: string
  input: number
  output: number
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

function readProviderSettings(providerID: string): { baseURL?: string; apiKey?: string } {
  try {
    const raw = readFileSync(join(homedir(), ".config", "opencode", "opencode.json"), "utf8")
    const config = JSON.parse(raw) as { providers?: Record<string, { settings?: Record<string, unknown> }> }
    const settings = config.providers?.[providerID]?.settings ?? {}
    return {
      baseURL: typeof settings.baseURL === "string" ? settings.baseURL : undefined,
      apiKey: typeof settings.apiKey === "string" ? settings.apiKey : undefined,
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

async function loadInventory(target: Target): Promise<Remote[]> {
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

    const inventories = new Map<string, Remote[]>()
    await Promise.all(
      targets.map(async (target) => {
        try {
          inventories.set(target.providerID, await loadInventory(target))
        } catch {}
      }),
    )

    await ctx.model.transform((editor) => {
      for (const target of targets) {
        for (const remote of inventories.get(target.providerID) ?? []) {
          const modelID = Model.ID.make(remote.id)
          if (editor.get(target.providerID, modelID)) continue
          editor.update(target.providerID, modelID, (draft) => {
            draft.name = remote.id
            draft.enabled = true
            draft.capabilities.tools = true
            draft.limit = {
              context: remote.input + remote.output,
              input: remote.input,
              output: remote.output,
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
