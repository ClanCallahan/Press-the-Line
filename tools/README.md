# `tools/` — audit harness

Nothing in here is part of the game. The four HTML files at the repo root still
run on their own, from `file://` or any static server, with no reference to this
directory. Deleting `tools/` changes nothing about the game.

It exists because the project has no build step and no tests, so the only way to
check a change is to run it — and running it by hand costs ten minutes of
clicking per scenario and proves nothing about the scenarios you did not click.

---

## Running it

```powershell
powershell -ExecutionPolicy Bypass -File tools/serve.ps1
```

Then open <http://127.0.0.1:8123/tools/harness.html> and press **Run all**.

`serve.ps1` is a ~70-line `System.Net.HttpListener` static server bound to
`127.0.0.1`. It exists because **this machine has neither Python nor Node**, and
because `file://` cannot prove anything: the CDN dependencies (Leaflet, Phaser)
may not load from a file origin, and without Leaflet `ancient-map.html` throws
before any of its own code runs — so a `file://` check can pass while testing
nothing. Any other static server on any port works just as well; the harness only
needs to be same-origin with the game.

### In CI

`.github/workflows/harness.yml` runs the harness on every push and pull
request. It installs puppeteer on a GitHub runner and calls:

```bash
node tools/ci-harness.mjs            # all scenarios
node tools/ci-harness.mjs --only s-save-roundtrip
node tools/ci-harness.mjs --headful  # watch it, if you have a display
```

`ci-harness.mjs` is self-contained: it serves the repo itself (same contract as
`serve.ps1`), drives `harness.html?auto=1`, waits for `__PTL_HARNESS_DONE`, and
exits **1** on a failed check or scenario error, **2** if the harness never
finished. It prints only the interesting lines — a plain pass is silent, a
known-open failure is silent, a regression dumps the page console. The result
object lands in `harness-result.json` (gitignored, uploaded as a CI artifact).

It blocks the Google satellite tiles and the web fonts. Those are cosmetic, no
check asserts on them, and they are several hundred third-party requests per
run — the largest source of CI flake. Leaflet and Phaser are **not** blocked:
without them the pages throw during init and every scenario fails, so a CDN
outage still reddens a run. Re-run the job if a failure looks like a network
error.

**The CI runner cannot be tested on the author's machine** — it has neither
Node nor Python. A change to `ci-harness.mjs` is only proven by a run on GitHub.

## What a run means

```
66 passed, 0 failed, 3 known-open, 0 scenario error(s), across 11 scenario(s)
```

| Outcome | Meaning |
|---|---|
| **passed** | The check held. |
| **failed** | A regression. Any non-zero value here means something that used to work is broken. |
| **known-open** | The check documents an *open, recorded defect* (`known:` names the `AUDIT.md` entry). Expected to fail; does not turn the run red. |
| **NOW FIXED** | A `known` check started passing. The defect is fixed — update `AUDIT.md` and drop the `known` field. |
| **scenario error** | The page never reached its `waitFor` expression, almost always because it threw during init. Open the console on the frame. |

The design goal is that **a red run always means a regression**, so the harness
stays worth running. That is what the `known` field buys.

## Driving it from a script or an agent

The runner mirrors everything to the DOM *and* to globals:

```js
window.ptlRunAll();                 // returns a promise
window.ptlRunOne('s1-1-verdict-win');
window.__PTL_HARNESS_DONE           // true once a run finishes
window.__PTL_HARNESS                // the full result object, JSON-serialisable
```

URL entry points for an unattended run:

- `tools/harness.html?auto=1` — run everything on load
- `tools/harness.html?only=<scenario-id>` — run one

A browser-automation agent should navigate to `?auto=1`, poll
`window.__PTL_HARNESS_DONE`, then read `window.__PTL_HARNESS`. A full run takes
roughly 30–60 s, mostly Phaser boot time, so allow for a wait longer than a
single tool-call timeout.

## Adding a scenario

Append an object to `SCENARIOS` in `scenarios.js`. No runner changes needed —
the dropdown and the report are generated from the list. The field reference is
in the header comment of that file. Two things in that header are not style
preferences and will silently waste your time if ignored:

**1. Read through `eval`, never through property access.** Both game files
declare top-level state with `let`/`const`, which does not become a `window`
property:

```js
frame._battlePlayerWon           // undefined, always — a let is not on window
frame.eval('_battlePlayerWon')   // null / true / false — correct
```

A check written as a property read compares `undefined` to `undefined` and
passes without testing anything. The runner flags a suspicious `undefined` in
the note column, but it cannot catch every case.

**2. The two layers are not equally reachable.** Verified 2026-12-25:

| Layer | Reachable from `eval` |
|---|---|
| `line-battle.html` | **Yes.** Top-level `let`/`const` — `_battlePlayerWon`, `MELEE_RANGE`, `playerSide`, `MAP_TROOP_COUNTS`, `_isPreview` all read correctly. |
| `ancient-map.html` | **Mostly no.** Almost everything is inside `window.addEventListener('load', function(){…})` (opens ~l.568), so it is closure-private. |

For the map, only these are global: `L`, `map`, `TUT_STEPS`, `_PTL_SAVE_DENY`,
and the `ptl*` save engine. **Not** global, and therefore not directly testable:
`armies`, `treasury`, `erasedCities`, `CITY_COORDS`, `UNIT_STATS`,
`cityDisplayName`, `esc`, `getEmpireStats`, `aiYearTick`, `advanceAiEconomy`,
`getAiEconomyStats`, `applyDesertion`.

Map-layer checks must therefore assert on **observable effects** — the DOM
(the `TIP()` helper matches Leaflet tooltip text), `sessionStorage`, and the
global save engine. This is the harness's main blind spot. The year tick is the way
round it: `window.onYearAdvance()` and `window.lastYearReport` **are** global, so a
scenario can seed an economy, run a year, and assert on what was saved. The
`s1-2-*`, `s2-2-*`, `s2-3-*`, `s2-21-*` and `s2-22-*` scenarios do exactly that.

## Files

| File | Role |
|---|---|
| `serve.ps1` | Static server, `127.0.0.1`, no caching, confined to the repo |
| `ci-harness.mjs` | Headless runner for CI: serves the repo, drives the harness, exits non-zero on a regression |
| `harness.html` | The runner: seeds storage, loads a page in an iframe, evaluates checks |
| `scenarios.js` | The scenario registry — data only, this is the file you edit |
| `README.md` | This file |
