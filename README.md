# OMP Model Picker

A keyboard-driven model switcher for [OMP](https://omp.sh), forked from [Pi Model Picker](https://github.com/KyleLavorato/pi-model-picker). Compare cost, context limits, thinking levels, and LiveBench scores before switching models.

![Pi Model Picker TUI](docs/model-picker-tui.png)

## Install

```bash
omp plugin link /absolute/path/to/omp-model-picker
```

Restart OMP, then type **`/model-picker`** or press **Ctrl+Shift+L**. The built-in `/models` command remains unchanged. This is a live link to the local directory; restart OMP after editing it.

Requires OMP 19.4 or newer in the 19.x series. Scope follows `--models` when supplied, otherwise the active `enabledModels` setting, including pinned thinking suffixes. The all-models view lists authenticated chat models, not models without credentials.

Favorites, per-model thinking levels, and benchmark caches live in OMP's agent directory, normally `~/.omp/agent/`. Pi's files are not changed. Accepting a model without an explicit level preserves OMP's automatic/default thinking mode.

For development, run `npm install`, `npm run typecheck`, and `npm test`. The regression check uses an isolated temporary agent directory and makes no model or benchmark requests.

## Pick with confidence

- **Compare models at a glance.** See context window, input and output price per million tokens, blended cost, and supported thinking levels. The detail panel adds cost and context bars plus text, vision, video, and reasoning capabilities.
- **Check benchmark results.** View LiveBench overall, agentic, and coding scores, category breakdowns, and leaderboard rank alongside each model. Data is cached locally, refreshed in the background at most once a day, and dated in the picker. Press `r` to refresh it manually.
- **Find and organize your options.** Models are grouped by provider, with favorites pinned to the top. Type to fuzzy-filter and press `s` to cycle through default, price, context, score overall, score coding (the number in parentheses), and name. Switch between scoped models and all authenticated chat models.
- **Trim duplicate long-context lanes.** Press `1` with an empty filter to toggle explicitly named 1M variants while keeping models without a 1M marker visible. The choice is remembered between sessions.
- **Pick your favourites.** Press `f` on any model to set it as a favourite so it always appears at the top of the list and is easy to access.
- **Set thinking per model.** Preview and change a model's supported thinking level before switching. The picker remembers the last level used for each model. `max` stays selectable on models that support it and uses the same theme color as `xhigh`.
- **Keep the overview in view.** A two-pane comparison appears in wide terminals; narrower terminals switch to a compact layout.

## Keyboard controls

| Key | Action |
|---|---|
| Type | Fuzzy-filter models |
| `↑` / `↓` | Move through the list |
| `Enter` | Switch to the selected model |
| `←` / `→` | Change its thinking level |
| `f` | Add or remove a favorite |
| `s` | Cycle sort order |
| `1` | Toggle 1M variants (empty filter) |
| `Tab` | Toggle scoped/all models |
| `r` | Refresh LiveBench data |
| `Esc` | Clear the filter or close the picker |

The shortcut requires a terminal that reports shifted control chords distinctly.

## Benchmark scores

Scores come from the [LiveBench v2](https://livebench.ai) leaderboard. Overall scores use the per-release category weights published in `categories.json` (falling back to a plain mean for older releases); the number in brackets is the average of the coding and agentic scores. Each score is colour-coded by band:

If a release stops matching the aggregation advertised by LiveBench, the detail panel shows a warning instead of silently presenting an unchecked overall.

| Range | Colour | Meaning |
|---|---|---|
| 80+ | Dark green | Elite |
| 70–79.9 | Light green | Strong |
| 60–69.9 | Yellow | Mid |
| 50–59.9 | Red | Weak |
| Below 50 | Dark red | Poor |

GitHub Copilot's `-1m` context variants show the base model's score when the catalog confirms they use the same upstream model and LiveBench has no separate result for the variant.

Models missing from the current leaderboard fall back to their most recent available historical result, including legacy v1 releases. Historical scores show `@YYYY-MM-DD` in the list and the release date in the details. They have no current leaderboard rank and are excluded from score sorting, appearing after current scored models: tasks and categories differ between releases, so these scores are not directly comparable.

MAI Code models without a LiveBench result use a Microsoft-published external fallback, marked `†`. The number is the unweighted mean of the available public coding pass rates: two benchmarks for MAI Code 1/1.1 Flash, four for MAI Code 2, and three for MAI Code 2 Flash. The detail pane lists those benchmark scores and the source date. External scores have no LiveBench rank, are excluded from score sorting, and should be treated as directional rather than directly comparable to LiveBench because the benchmark sets and harnesses differ. A LiveBench result automatically takes precedence if one becomes available.

Sources: [MAI Code 1 Flash](https://microsoft.ai/news/introducingmai-code-1-flash/), [MAI Code 1.1 Flash model card](https://microsoft.ai/pdf/MAI-Code-1.1-Flash-Model-Card.PDF), and [MAI Code 2 / 2 Flash](https://microsoft.ai/news/introducing-mai-code-2-and-mai-code-2-flash/).

The first refresh downloads available older releases in the background. Later refreshes reuse successfully cached historical releases and retry unavailable ones. The cache keeps the newest result per tested row, not a complete score history.
