# AI Assistant widget for ArcGIS Experience Builder — design

Status: **phases 1 and 2 built and tested (sections 13 and 14). Phases 3–4 need approval.**

Target: ArcGIS Experience Builder (Developer Edition) 1.22, apps hosted on or using data from ArcGIS Enterprise 12.1.

## 1. Goals

1. A chat interface that helps users with statistical analysis, map actions, infographics, data-change simulation and map animation.
2. A choice of LLM provider: OpenAI-compatible, Anthropic, OpenRouter.
3. A configurable system prompt and guardrails.
4. Feature records are never sent to the LLM provider. All analysis runs in the browser with the ArcGIS Maps SDK for JavaScript and the widget's own code.
5. Data is read only through ArcGIS REST endpoints (feature, map and image services, through the SDK). There is no database access.

## 2. Core idea: the LLM plans, the widget computes

The LLM never sees the data. It sees:

- the user's messages and the system prompt;
- a **layer catalog**: layer titles, field names, aliases and types, record counts, geometry type and time extent. There are no values;
- **tool definitions** (JSON schemas);
- **tool results**, which are aggregates only (counts, means, coefficients, class breaks), each with an id.

The LLM chooses tools. The widget runs them locally against the REST services and returns a compact, privacy-filtered summary. Charts, map changes, simulations and animations are drawn by the widget from local results. The LLM only refers to them by id.

```
User ──► Chat UI ──► Orchestrator ──► LLM adapter ──► provider API
                        │   ▲             (prompt, catalog, tool schemas, aggregates)
                        ▼   │
                  Tool executor ── Privacy filter
                        │
     ┌──────────┬───────┴─────┬───────────┬────────────┐
   Analysis   Map actions   Infographics  Simulation  Animation
     │            │                            │
  REST queries (FeatureLayer.queryFeatures / outStatistics / layer views)
     │
  ArcGIS Enterprise 12.1 services (signed in through the ExB / portal session)
```

## 3. Widget structure

```
widgets/ai-assistant/
  manifest.json           widget metadata, jimu version, properties
  config.json             default config
  icon.svg
  src/
    config.ts             config types (Immutable)
    runtime/
      widget.tsx          chat panel, map binding, message loop
      components/         ChatList, Composer, ToolCard, ChartCard, SimPanel, AnimationBar, DataSentInspector
    setting/
      setting.tsx         builder settings panel
      sections/           Provider, SystemPrompt, Guardrails, Layers, Features
    llm/
      types.ts            neutral message/tool format
      openai-compatible.ts
      anthropic.ts
      openrouter.ts       OpenAI-compatible with OpenRouter headers and model list
      stream.ts           SSE parsing
    orchestrator/
      loop.ts             tool-calling loop, max steps, cancellation
      catalog.ts          builds the layer catalog from the map and data sources
      prompt.ts           system prompt assembly (admin prompt + fixed safety rules)
    tools/                one file per tool group; schema + executor
    analysis/             stats engine (descriptive, group, correlation, regression, trend, hot spot)
    privacy/              field deny list, group suppression, category masking, output checks
    viz/                  SVG chart renderer, PNG/SVG export
    simulation/           in-memory what-if layers
    animation/            timeline player
    guardrails/           input/output checks, rate limits, confirmations
    translations/         en (default.ts) and ms (Bahasa Melayu)
  tests/                  jest unit tests
```

It uses the jimu packages that come with ExB (`jimu-core`, `jimu-ui`, `jimu-arcgis`, `jimu-for-builder`) and `JimuMapViewComponent` to bind to a Map widget. The ArcGIS Maps SDK for JavaScript version is the one bundled with ExB 1.22; the widget does not pin its own.

## 4. LLM provider adapters

All three implement one interface: `chat(messages, tools, options, signal) → stream of text deltas and tool calls`.

| Provider | Endpoint | Notes |
|---|---|---|
| OpenAI-compatible | `{baseUrl}/chat/completions` | Configurable base URL, so it also works with Azure OpenAI, Ollama, vLLM, LM Studio and similar. Uses `tools`/`tool_calls`. |
| Anthropic | `https://api.anthropic.com/v1/messages` | Messages API with `tool_use`/`tool_result`. Calling it from a browser requires the `anthropic-dangerous-direct-browser-access` header. |
| OpenRouter | `https://openrouter.ai/api/v1/chat/completions` | OpenAI format, plus optional `HTTP-Referer`/`X-Title` headers. |

Settings for each provider: model, base URL (where allowed), temperature, max output tokens, request timeout, streaming on or off.

**API keys (decided): entered at runtime only.** An ExB app's config is downloaded by every viewer, so the key is never stored in the widget config. Each user enters a key in the chat panel when they first use it. The key is held in memory, or in sessionStorage if the user ticks "remember for this tab", and is cleared by a "forget key" button. It is sent only to the selected provider and never logged. The builder settings choose provider, model and base URL, but have no key field. (A proxy option can be added in a later version.)

## 5. Tools

Every tool has a JSON schema, a guardrail check, a local executor and a result summariser.

**Discovery**
- `list_layers`: the catalog (titles, fields, types, counts).
- `describe_field(layer, field)`: type, null count, numeric range, or number of distinct values. Values follow the privacy rules.

**Statistics** (run locally; uses `outStatistics` server-side aggregation where that avoids downloading records)
- `stats_summary`: count, mean, median, standard deviation, min/max (if allowed), quartiles.
- `stats_group`: group by up to 3 fields with aggregates, sorting and a limit.
- `stats_histogram`: class breaks and frequencies.
- `stats_correlation`: Pearson and Spearman correlations.
- `stats_regression`: linear (OLS) regression with coefficients, R² and p-values.
- `stats_trend`: change over time buckets, with slope and a significance test.
- `stats_hotspot`: Getis-Ord Gi* and Moran's I. Results are drawn on the map and only class counts go to the LLM.
- `stats_spatial_summary`: counts and statistics within a drawn or selected area or a buffer (geometry engine).

**Map actions**
- Navigation: `zoom_to` (layer, result, selection, place found by the geocoder if configured), `go_to_bookmark`.
- Layers: `set_layer_visibility`, `set_opacity`, `filter_layer` (definition expression or feature filter on the layer view), `highlight`, `clear_filters`.
- Selection: `select_features`, which also publishes the selection to the ExB data source so other widgets react.
- Styling: `set_renderer` (class breaks, unique values, heat map, size; from Smart Mapping) and `set_basemap`.
- `reset_map`: undoes every change the assistant made.

**Infographics**
- `make_chart`: bar, column, line, pie or donut, histogram, scatter.
- `make_infographic`: a KPI card grid plus charts plus a short narrative.

The LLM passes a **result id** and chart options. The widget fills in the numbers from the local result. Output is drawn as SVG in the chat, with PNG/SVG download and an optional "send to map" overlay.

**Simulation** (what-if, in memory only)
- `simulate_change`: for example "increase POPULATION by 10% where DISTRICT = X" or "remove features in area". This clones the affected features into a client-side `FeatureLayer` (source = graphics), applies the change, and shows the result next to the original or instead of it.
- `compare_scenario`: before/after statistics on the simulated layer.
- `discard_scenario`.

`applyEdits` is never called on services; the widget is read-only by design. Scenarios disappear on reset, when the page reloads or when the session ends.

**Animation**
- `animate_time`: steps through the layer's time extent (a time slider driven by the widget) at a chosen interval.
- `animate_scenario`: morphs the renderer from before to after values (interpolating visual variables over frames).
- `animate_tour`: a sequence of `goTo` stops (results, bookmarks, extents) with durations.

A player bar provides play, pause, step, speed and loop. Animations respect `prefers-reduced-motion`.

## 6. Privacy model (goal 4)

- **No records go to the LLM.** Tool results are aggregates. The result summariser is the only code path that builds LLM-bound content, and it checks every result.
- **Denied fields** (patterns such as `*ic*`, `*phone*`, `*email*`, `*name*`, editable by the admin) are never queried and are left out of the catalog.
- **Minimum group size:** groups smaller than *k* (default 5) are suppressed or merged into "Other".
- **Category values (decided): replaced with codes.** Category values (for example district names) are replaced with codes (`G1`, `G2`…) per layer and field, stable for the session. The LLM reasons with the codes. The widget maps them back to the real names in the chat text, tool cards, charts and map, so users still see real names. When a user types a real category value, the widget swaps it for its code before sending.
- **Extremes:** min/max can be switched off (they can reveal a single record).
- **User text:** an optional check warns before sending messages that look like IC numbers, phone numbers or e-mail addresses.
- **Transparency:** a "What was sent" inspector shows the exact payload of each LLM request.
- **Logging:** none by default. An optional debug console log can be switched on and never includes keys or tokens.

## 7. Data access (goal 5)

- Layers come from the bound Map widget's web map and from the data sources configured for the widget (`useDataSources`).
- All reads use the Maps SDK (`FeatureLayer.queryFeatures`, `queryFeatureCount`, `outStatistics`, layer-view queries for what is already drawn). Each of these is a REST request to the Enterprise 12.1 service.
- Authentication is the ExB/portal session (IdentityManager), so users only see layers they already have access to.
- Admins can limit which layers the assistant may use (an allow list in settings).
- Feature loading is capped (`maxFeatures`, default 50,000, paged by `maxRecordCount`). Above the cap, the widget uses server-side statistics or asks the user to filter.

## 8. Builder settings (goals 2 and 3)

- **Provider:** type, model, base URL, temperature, max tokens, timeout, streaming. (No key field: keys are entered at runtime.)
- **System prompt:** an editable admin prompt, with variables such as `{appTitle}`, `{layerCatalog}`, `{date}`, `{userName}`. The widget always adds a short fixed block of safety rules (no records, use tools for numbers, read-only) that the admin prompt cannot remove.
- **Guardrails:**
  - topic scope (GIS and data analysis only, or open)
  - allowed layers; denied fields
  - minimum group size; allow min/max; category masking
  - max features loaded; max tool calls per turn (default 8); max turns per conversation
  - requests per minute
  - enabled tool groups (statistics, map actions, infographics, simulation, animation)
  - confirm before map-changing actions
  - blocked phrases or topics; a refusal message
- **Features and UI:** welcome message, suggested prompts, chat position and size, show tool cards, show the "What was sent" inspector. UI text in English and Bahasa Melayu, following the ExB app locale.

## 9. Runtime UX

- A chat panel with streaming replies, a stop button and a new-chat button.
- Each tool call is shown as a small card (for example "Grouped Parcels by Zone — 7 groups"). Cards expand to show the parameters and the local result.
- Chart and infographic cards have download buttons.
- Simulation panel: the active scenario, a before/after toggle and discard.
- Animation bar when an animation is active.
- "Reset map" undoes all assistant changes.
- Accessible: keyboard navigation, ARIA live region for replies, reduced motion.

## 10. Testing

- Jest unit tests for the stats engine (checked against reference values), privacy filters, adapters (with a mock `fetch`, including streaming and tool-call parsing for each provider), the orchestrator loop, and the simulation and animation logic.
- A privacy test that runs fixture layers through every tool and checks that no record value appears in any LLM-bound payload.
- Manual test plan in an ExB 1.22 app with an Enterprise 12.1 web map.

## 11. Delivery phases (approval before each)

1. **Core:** widget skeleton, settings, the three adapters, orchestrator, catalog, privacy layer, statistics tools, basic map actions, chat UI, tests.
2. **Infographics:** chart and infographic renderer, export.
3. **Simulation and animation:** scenarios, comparisons, time, scenario and tour animations.
4. **Hardening:** accessibility pass, Bahasa Melayu review, docs. (English and Bahasa Melayu strings are written from phase 1.)

## 12. Decisions

1. **API key:** entered at runtime by each user; never stored in the app config (section 4).
2. **Category values:** replaced with codes before anything goes to the LLM (section 6).
3. **Experience Builder:** Developer Edition 1.22. The widget is coded to the public jimu APIs and the Maps SDK bundled with it.
4. **npm dependencies:** small libraries are acceptable. Proposed: `simple-statistics` (statistics), `jstat` (p-values and distributions), `d3-scale`/`d3-shape` (chart scales and paths). Each is pure JavaScript with no network access.
5. **Languages:** English and Bahasa Melayu.

## 13. Phase 1 as built

Built: widget skeleton, builder settings, the three provider adapters, orchestrator, layer catalog, privacy layer, statistics tools, map actions, chat UI (English and Bahasa Melayu), tests.

Differences from the plan above:

- **`describe_field`** is folded into `stats_summary` (pass one field).
- **`stats_server`** was added: server-side aggregation (outStatistics) for layers above the feature limit, with the same suppression and coding.
- **`set_basemap`** is deferred. Enterprise basemaps come from the portal's basemap gallery, which needs its own lookup.
- **Data sources:** the assistant uses the feature layers and tables of the connected Map widget. Widget-level data sources (`useDataSources`) and map image sublayers are not yet supported.
- **Category values typed by users:** before the first message is sent, the widget fetches the distinct values of every coded field over REST (`returnDistinctValues`, values stay in the browser) or reads them from coded-value domains. Without this, a value named in the first question would reach the LLM before any data was loaded. The orchestrator privacy test covers this case.
- **Anthropic** uses the official SDK (`@anthropic-ai/sdk`) in browser mode. Assistant content blocks are replayed unchanged. Temperature is not sent (current Claude models reject it). Server-side fallback on declined requests is on by default and can be switched off in settings.
- **Hot spots** draw a results layer on the map. Only class counts and Moran's I go to the LLM.

Not verified yet: running inside Experience Builder Developer Edition 1.22 against an Enterprise 12.1 portal. The code was type-checked against stand-in jimu types and bundled for the browser, but not run in ExB.

## 14. Phase 2 as built

Built: `make_chart` and `make_infographic` in a new **infographics** tool group (on by default, with a checkbox under Guardrails › Enabled tools), an SVG chart renderer, chart and infographic cards, and export.

How it works:

- The LLM passes a `result_id` from an earlier statistics tool and names columns (`values`, `x`, `y`). The widget turns the stored result into a table (`core/viz/table.ts`), builds a chart model with codes turned back into names (`core/viz/chart.ts`) and draws it (`core/viz/render.ts`). The LLM gets back only what was drawn (type, number of items, notes), never new figures.
- Key figures in infographics are read from stored results by path, for example `groups[DISTRICT=G3].count` or `trend.change_first_to_last_pct`. A wrong path returns an error listing the available keys, so the model can correct it. The model cannot type its own numbers into a key figure.
- Charts are built as a plain SVG node tree. React renders it for display; the same tree is serialised (with all text escaped) for SVG and PNG export. No HTML is built from strings.
- Local-only detail: scatter plots use up to 2,000 sampled records, and long trend series are kept for charts. Neither is sent to the LLM; tests check this.
- Chart wording (notes, "Other", hot spot classes, statistic names) follows the app language.

Design choices from the chart guidelines used:

- Types: bar, column, line, **share** (a tall segmented bar), histogram and scatter. Pie and donut are drawn as share charts; parts beyond six are folded into "Other".
- One value axis per chart; at most four series; a legend only for two or more series.
- Bars at most 24 px thick with 4 px rounded data ends, 2 px lines, 8 px end dots with a surface ring, hairline grid, text always in text colours.
- A colour-blind-checked palette (validated for light and dark surfaces). Light-mode slots 2–5 are below 3:1 contrast, so every chart has a data table view.
- Hover and keyboard focus show values; every chart has a table view and CSV download.

Differences from the plan:

- **No d3:** scales, ticks and layout are a few hundred lines in `core/viz/`, so the d3 packages listed in section 12 were not needed.
- **Pie and donut** are drawn as share charts (above).
- **Infographic export** is a self-contained HTML file rather than PNG. Single charts export as SVG, PNG or CSV.
- **"Send to map" overlay** is deferred.
- **Existing apps** keep their saved tool groups, so charts must be ticked on in apps configured before phase 2.

Checks: type check clean, 61 tests pass (18 new), browser bundle about 163 KB gzipped. The sample charts were rendered to PNG and checked by eye for label collisions and clipping. Not yet run inside Experience Builder.

