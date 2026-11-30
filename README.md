# opencode-model-discovery

An OpenCode server plugin that queries the `GET /v1/models` endpoint of openai-compatible providers and injects every missing model into the OpenCode registry. Each discovered model gets its name and real limits (`max_input_tokens` / `max_output_tokens`). A timer re-queries each provider and refreshes the registry with `ctx.model.reload()`.

Models you already define in your `opencode.json` stay untouched. Local config always wins for tuning names, limits or reasoning.

## Install

Add the plugin to `plugins` in your `opencode.json` and declare the providers:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "opencode-model-discovery@git+https://github.com/your-user/opencode-model-discovery.git",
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

The plugin takes `baseURL` and `apiKey` from the `providers` section of your `opencode.json`. You can also pass them directly in the plugin entry with `baseURL` and `apiKey`.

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

## Load behavior

1. The plugin loads the inventory of every provider.
2. It registers a `ctx.model.transform` that adds each missing model with the limits from the API.
3. One timer per provider reloads the inventory and calls `ctx.model.reload()`. The plugin ignores network failures and the next cycle retries.

## Development

Requires OpenCode 2.x. Test changes with `opencode models` after saving. The server reloads plugins from the config live.
