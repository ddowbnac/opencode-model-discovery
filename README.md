# opencode-model-discovery

An OpenCode server plugin that queries the `GET /v1/models` endpoint of openai-compatible providers and injects every missing model into the OpenCode registry. Each discovered model gets its name and real limits (`max_input_tokens` / `max_output_tokens`). A timer re-queries each provider and refreshes the registry with `ctx.model.reload()`.

Models you already define in your `opencode.json` stay untouched. Local config always wins for tuning names, limits or reasoning.

## Install

Add this to your `opencode.json` (global at `~/.config/opencode/opencode.json`, or per-project at `.opencode/opencode.json`):

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "opencode-model-discovery@git+https://github.com/ddowbnac/opencode-model-discovery.git",
      "options": {
        "providers": [
          {
            "providerID": "my-provider",
            "exclude": ["embed", "rerank"]
          }
        ]
      }
    }
  ]
}
```

Replace `my-provider` with a provider you already configure under `providers` in the same file. The plugin reuses its `baseURL` and `apiKey`:

```jsonc
{
  "providers": {
    "my-provider": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "My Provider",
      "options": {
        "baseURL": "https://api.example.com/v1",
        "apiKey": "sk-..."
      },
      "models": {
        "model-a": { "limit": { "context": 131072, "output": 32768 } }
      }
    }
  }
}
```

Restart OpenCode (or save the config and the server reloads plugins) and run `opencode models`. Every chat model the provider reports in `GET /v1/models` now appears as `my-provider/<model-id>`, except the IDs matching `exclude`. Models you define yourself keep their config untouched.

You can also pass `baseURL` and `apiKey` directly in the plugin entry instead of relying on the provider section.

## Options

| Option | Type | Default | Description |
|---|---|---|---|
| `refreshInterval` | seconds | `300` | Global refresh interval. A provider can override it. |
| `providers` | array | `[]` | Providers to discover. |
| `providers[].providerID` | string | required | Provider ID exactly as it appears in the `providers` section of your config. |
| `providers[].baseURL` | string | from config | API endpoint (with or without `/v1`). |
| `providers[].apiKey` | string | from config | Token for the `Authorization` header. |
| `providers[].exclude` | regex[] | `[]` | Regular expressions that drop models by ID. |
| `providers[].refreshInterval` | seconds | global value | Interval for this provider. |

## Filters

- The plugin drops entries whose `mode` is not `chat`.
- `exclude` drops IDs by regex. Use it for provider-internal aliases that duplicate one underlying model.

## Best-effort probing

On every load and refresh the plugin also requests `GET /get_model_info`, `/model_info`, `/get_server_info`, `/info`, `/props` and `/version` on the provider base URL. Servers that do not implement them answer 404 or the request fails, and the plugin ignores it. When a server does answer (vLLM, SGLang, TGI, llama.cpp expose some of these), the plugin reads:

- `max_position_embeddings` as fallback context limit when `/models` reports no token limits.
- `is_generation: false` to drop a non-generation server entirely.
- a non-empty `reasoning_parser` to mark injected models with `capabilities.reasoning`.

Effort levels are never guessed. Define `reasoning.variants` per model in your `opencode.json` when the server supports them.

## Load behavior

1. The plugin loads the inventory of every provider.
2. It registers a `ctx.model.transform` that adds each missing model with the limits from the API.
3. One timer per provider reloads the inventory and calls `ctx.model.reload()`. The plugin ignores network failures and the next cycle retries.

## Development

Requires OpenCode 2.x. Test changes with `opencode models` after saving. The server reloads plugins from the config live.
