# AI Assistant widget for ArcGIS Experience Builder

A chat assistant widget for **ArcGIS Experience Builder Developer Edition 1.22**, for apps that use **ArcGIS Enterprise 12.1** data. Users ask questions in English or Bahasa Melayu. The assistant runs statistics and map actions in the browser and explains the results.

The AI provider never receives feature records. It sees field names, the tool definitions and aggregate results (counts, means, coefficients). Category values such as district names are replaced with codes (`G1`, `G2`…) before anything is sent, and turned back into names on screen. See [DESIGN.md](DESIGN.md) for the full design.

## Install

1. Copy `widgets/ai-assistant` into your Experience Builder install at `client/your-extensions/widgets/ai-assistant`.
2. Install the widget's own dependencies in that folder:
   ```bash
   cd client/your-extensions/widgets/ai-assistant
   npm ci
   ```
3. Restart the Experience Builder client (`npm start` in `client`). **AI Assistant** then appears in the widget list.

## Configure (in the builder)

- **Map:** choose the Map widget. The assistant uses its feature layers and tables.
- **AI provider:**
  - *Anthropic:* default model `claude-opus-5-5`.
  - *OpenAI-compatible:* OpenAI, Azure OpenAI, Ollama, vLLM, LM Studio and others; give the base URL.
  - *OpenRouter.*
  - For all three: model, token limit, timeout and streaming.
- **System prompt:** your own instructions, with `{appTitle}`, `{date}`, `{userName}` and `{layerCatalog}`. A fixed set of safety rules is always added after it.
- **Guardrails:**
  - topic scope
  - allowed layers, denied fields (`*ic_no*`, `*phone*`…), fields that may be sent unmasked
  - minimum group size, min/max on or off
  - feature limit, tool calls per question, questions per conversation, requests per minute, tool timeout
  - enabled tool groups
  - confirmation before map changes
  - personal-data warning
  - blocked phrases and a refusal message
- **Chat:** welcome message, suggested prompts, tool cards, and the "What was sent" inspector.

**API keys are never stored in the app.** Each user enters a key in the widget the first time. The key is kept in memory, or in the browser tab's session storage if they tick "remember". It is sent only to the chosen provider. Local OpenAI-compatible servers on `localhost` need no key.

The provider must accept requests from a browser (CORS). For example:
- **Ollama:** set `OLLAMA_ORIGINS` to your Experience Builder origin.
- **Azure OpenAI:** allow the app origin.

## What users can ask

| Tool | What it does |
|---|---|
| `list_layers` | Layers, fields and kinds (no values); map bookmarks |
| `stats_summary` | Count, nulls, mean, median, std, quartiles; top categories (coded); date spread |
| `stats_group` | Group by 1–3 fields with aggregates; small groups suppressed |
| `stats_histogram` | Distribution in equal, quantile or natural-break bins |
| `stats_correlation` | Pearson or Spearman with p-values |
| `stats_regression` | OLS: coefficients, standard errors, p-values, R², F test |
| `stats_trend` | Count, sum or mean per year, quarter, month, week or day, with a trend test |
| `stats_server` | Server-side aggregation for layers too large to load |
| `stats_spatial_summary` | Records in the map extent or near a point, compared with the whole layer |
| `stats_hotspot` | Getis-Ord Gi* hot spots and Moran's I, drawn on the map |
| `zoom_to`, `go_to_bookmark` | Navigation |
| `set_layer_visibility`, `set_layer_opacity` | Layer display |
| `filter_layer`, `highlight_features`, `select_features` | Filters and selection (shared with other widgets) |
| `set_renderer` | Class breaks, unique values, heat map, single colour |
| `reset_map` | Undo every assistant change |

Everything is read-only: the widget never edits services, and map changes last only for the session. The **Reset map** button undoes them.

## Development

From the repository root:

```bash
npm install                                     # dev tools (vitest, typescript, esbuild)
(cd widgets/ai-assistant && npm install)        # widget dependencies
npm run check                                   # type check + tests + browser bundle check
```

- `src/core/` holds the framework-free logic: providers, privacy, data access, statistics, tools, orchestrator. It is unit tested with fake feature layers in `tests/`.
- `src/runtime/` and `src/setting/` are the Experience Builder UI.
- `dev/types/` holds loose stand-ins for the jimu packages, used only to type-check outside an ExB install.

## Known limits (phase 1)

- **Not yet run inside Experience Builder:** it was type-checked and bundled outside ExB but not run inside Developer Edition 1.22. Please report any stack traces.
- **Layer types:** only feature layers and tables in the map are used. Map image sublayers and widget-level data sources are not.
- **Distances:** hot spot distances use a local flat projection. That's fine for a city or state, not for continental extents.
- **Planned for later phases:** charts and infographics (phase 2), simulation and animation (phase 3).
