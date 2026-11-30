# opencode-model-discovery

Plugin server de OpenCode que consulta el endpoint `GET /v1/models` de proveedores openai-compatible e inyecta los modelos que faltan en el registro de OpenCode. Cada modelo descubierto recibe su nombre y sus límites reales (`max_input_tokens` / `max_output_tokens`). Un temporizador vuelve a consultar cada proveedor y refresca el registro con `ctx.model.reload()`.

Los modelos ya definidos en tu `opencode.json` no se tocan. La config local siempre manda para afinar nombres, límites o razonamiento.

## Instalación

Agrega el plugin a `plugins` en tu `opencode.json` y declara los proveedores:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "opencode-model-discovery@git+https://github.com/tu-usuario/opencode-model-discovery.git",
      "options": {
        "providers": [
          {
            "providerID": "mi-proveedor",
            "exclude": ["embed", "rerank"]
          }
        ]
      }
    }
  ]
}
```

El plugin toma `baseURL` y `apiKey` de la sección `providers` de tu `opencode.json`. Si prefieres, puedes pasarlos directamente en la entrada del plugin con `baseURL` y `apiKey`.

## Opciones

| Opción | Tipo | Default | Descripción |
|---|---|---|---|
| `refreshInterval` | segundos | `300` | Intervalo global de refresco. Un proveedor puede sobreescribirlo. |
| `providers` | array | `[]` | Proveedores a descubrir. |
| `providers[].providerID` | string | obligatorio | ID del proveedor tal como aparece en `providers` de tu config. |
| `providers[].baseURL` | string | del config | Endpoint del API (con o sin `/v1`). |
| `providers[].apiKey` | string | del config | Token para el header `Authorization`. |
| `providers[].exclude` | regex[] | `[]` | Expresiones regulares que descartan modelos por ID. |
| `providers[].refreshInterval` | segundos | valor global | Intervalo de este proveedor. |

## Filtros

- El plugin descarta entradas cuyo `mode` no sea `chat`.
- `exclude` descarta IDs por regex. Úsalo para alias internos del proveedor que duplican un mismo modelo.

## Comportamiento al cargar

1. El plugin carga los inventarios de todos los proveedores.
2. Registra un `ctx.model.transform` que agrega cada modelo ausente con límites del API.
3. Un temporizador por proveedor recarga el inventario y llama a `ctx.model.reload()`. Los fallos de red se ignoran y el siguiente ciclo reintenta.

## Desarrollo

Requiere OpenCode 2.x. Prueba los cambios con `opencode models` después de guardar; el servidor recarga plugins del config en vivo.
