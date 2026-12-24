# Press the Line

A browser game about ancient warfare: a Leaflet campaign map over the Achaemenid
world (499 BCE) that hands off to a Phaser real-time line-battle simulator.

There is **no build step, no package manager, no tests, and no server-side
code**. Four hand-written HTML files, each a self-contained monolith of inline
CSS + inline JS, are the whole game. Open `index.html` in a browser (or serve the
directory with any static file server) and it runs.

> This document was written from a complete line-by-line read of all four files.
> It is meant to steer an audit, so it records not only how the game is built but
> where it is fragile: duplicated sources of truth, dead code, stale comments, and
> defects found while reading. Section **§10 Audit register** is that list.
> Everything marked *(verified)* was checked with grep at the time of writing;
> line numbers drift, the facts should not.

---

## 1. Repo layout

| File | Size | Lines | Role |
|---|---|---|---|
| `index.html` | 32 KB | 639 | Title screen: faction choice, difficulty, load/import saved games |
| `intro.html` | 67 KB | 1,386 | Cinematic prologue (Leaflet camera flying between beats), then "Begin Campaign" |
| `ancient-map.html` | 931 KB | 17,794 | **The campaign layer** |
| `line-battle.html` | 897 KB | 17,782 | **The battle layer** |
| `icons/` | — | — | `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `icon-512-maskable.png` |
| `.gitattributes` | 66 B | — | `* text=auto` |

External dependencies are loaded from CDN, never vendored: Leaflet 1.9.4
(`intro.html`, `ancient-map.html`), Phaser 3.60.0 (`line-battle.html`), Google
Fonts (Cinzel / Cinzel Decorative). Satellite tiles come from
`https://mt{s}.google.com/vt/lyrs=s&...` with no API key and the attribution
control hidden by CSS.

**There is no `manifest.json` and no service worker** *(verified)* — despite
three files carrying comments that reason about `manifest start_url`. There are
also no test files: two comments claim validation by `test-popdraw.js`
(`ancient-map.html` ~l.5552) and `scan_harness.js` (`line-battle.html` ~l.14262),
and **neither file exists** *(verified)*.

`line-battle.html`'s JS lives in **two `<script>` blocks**: combat
(~l.1506–16647) and coach-marks + guided battle tutorial (~l.16709–17780). They
communicate only through `window` (see §8).

---

## 2. Page flow

```
index.html ──choose(side)──> intro.html ──beginCampaign()──> ancient-map.html
     │                                                          │   ▲
     └──ptlLoadSaveAndGo(slot)──────────────────────────────────┘   │
                                                                    │
        ancient-map.html ──window.location.href──> line-battle.html │
              (?from=map&mapType=…&city=…[&defenseMode=1][&roadBattle=1][&dryField=1])
                                                                    │
        line-battle.html ──_exitToMap('ancient-map.html?t='+Date.now())
```

Navigation is always a **full page load**. Nothing is shared in memory between
the map and the battle — the entire handoff is `sessionStorage` plus URL params.
The `?t=` cache-buster on the return trip forces the map to re-run its init and
consume the battle results.

`line-battle.html` is also embedded in an iframe by the map's "View Battlefield"
popup with `?preview=1`, which renders terrain only: no HUD, no deploy, no game
loop, and — critically — **preview must never read or clear staged battle
state** (every handoff-consuming block early-returns on `_isPreview`, including
the `battleHandoffSnap` IIFE).

Each of `intro.html`, `ancient-map.html`, `line-battle.html` carries a
**wrong-page install guard**: in a standalone (home-screen) launch with no
`playerSide` in sessionStorage, it `location.replace('index.html')`. iOS ignores
manifest `start_url`, so without this a home-screen install could cold-start
mid-game with every value falling back to its default.

---

## 3. `ancient-map.html` — campaign layer

Roughly in file order:

- **Player + campaign state** (~l.597) — armies, treasury, arms, tax, levies,
  uprisings; `UNIT_STATS` variant table (~l.622) and mercenary market (~l.657).
- **Shared visual code** (~l.743–930) — visual tier tables and the procedural
  troop icon, duplicated verbatim from `line-battle.html` (see §7).
- **Battle return processing** (~l.1180–1445) — runs on load, consumes every
  battle-result key, applies capture/spoils/casualties/XP, then clears them.
- **Leaflet map + play frame** (~l.1445–2250) — tile layers, starfield backdrop,
  geo-anchored play bounds, zoom-invariant road thickness. Monkey-patches
  Leaflet internals (version-pinned to 1.9.4).
- **Roads & supply** (~l.2247–3560) — road segment tables, road registry,
  adjacency graph, army movement/pathfinding (Dijkstra), supply status,
  formation XP.
- **Cities & rendering** (~l.3632–4600) — city icon generation, mode ring
  overlays (attack / merge / move), the city table, army medallion sprites.
- **Army systems** (~l.4734–6960) — movement ticks, supply attrition, road-battle
  contact detection, recruitment, multi-city levies, replenishment, split /
  merge / disband.
- **Dev tools** (~l.6891–7520) — add/edit/delete city, road editing, output
  panel, reset tutorial, unlock troops.
- **Economy & empire panel** (~l.7733–7830) — `getEmpireStats`, `calcIncome`,
  `calcBirthRate`, taxes, salaries, desertion.
- **AI system** (~l.8246–10430) — enemy army state, pathfinding, economy,
  recruitment, mercenary hiring, consolidation, strike/raid armies, articulation
  point scan (iterative Tarjan), replenishment, retreat, uprising suppression.
  All of it runs on the year tick.
- **The Gods** (~l.10869–12010) — per-temple tech trees, general-ability
  registry, effect metadata, temple placement/build/convert/burn, AI temple
  building. `getTechEffects(side)` collapses this into the flat effects object
  the battle reads.
- **Year tick** (~l.12011–12370) — economy, desertion, uprisings, new-year report.
- **Save engine + tutorial** (~l.14741–17300) — see §6.
- **Endgame** (~l.17296+) — capital capture victory/defeat.

Time runs **downward** in BCE years starting at 499 (`mapYear`), so "later" means
a numerically smaller year. Anything comparing years must respect that.

**The campaign loop is raw per-frame, not delta-timed.** The rAF loop advances
the year over a fixed ~900 frames, so campaign pacing is frame-rate dependent —
a 120 Hz display runs the campaign at double speed. `orbitAngle` is written to
sessionStorage every frame. The battle layer, by contrast, is fully delta-time
driven with a clamped timestep.

---

## 4. `line-battle.html` — battle layer

- **Markup + CSS** (~l.1–1506) — HUD, panels, the troop selector, tutorial
  banner/modal, debug overlays.
- **Constants** (~l.1522) — `MAP_TROOP_COUNTS` per city tier
  (`small|medium|large|grand|massive|greek|persian`), HP/damage tables.
- **Handoff-in** (~l.1766–3120) — URL params, `UNIT_STATS` mirror, tech-effects
  bridge, ability/shout registries, the reload-safe handoff snapshot, player
  troops, AI override troops.
- **Doctrine** (~l.2796–2990) — faction tactical doctrine and per-battle jitter
  that drive the AI's behaviour and ability picks.
- **Terrain + pivot-chain constraints** (~l.3262–3550) — the distance-spring /
  angle-limit solver that keeps a drawn formation line coherent.
- **Phaser scene + update loop** (~l.3549–4460) — one spatial grid rebuilt per
  frame feeds rout checks, separation, LOD (with hysteresis), frustum culling,
  animations.
- **Combat** (~l.4458–5930) — melee target assignment (chain-to-chain pairing,
  conflict resolution, overflow line), the spear mechanic, cavalry,
  vulnerability debuffs, ability damage modifiers, `applyDamage`.
- **Battlefield geography** (~l.5927–6990) — the graphics-call interception proxy
  (`makeCityProxy`), per-city `CITY_GEO`, the canonical "city on the right"
  offset model, the tiled bake, the corpse layer.
- **Terrain drawing** (~l.6985–9175) — seven procedural city renderers by tier,
  up to bespoke Greek and Persian capitals. The bulk of the file's line count.
- **Input / trail / preview** (~l.9174–9870) — draw-a-line orders, pinch zoom,
  deployment preview, `strokeFairCounts`.
- **Units** (~l.9869–11570) — general, `createUnit`, baked soldier sprites,
  combat helpers, the shared troop icon, the troop selector.
- **Commit + spawn** (~l.11700–12240) — `commitBattle`, `_spawnClassStrokes`,
  `spawnRedTroops`, `_finishSpawn`, `_startCountdown`.
- **Stats + diagnostics** (~l.12240–12700) — `initBattleStats`, the five debug
  overlays, the general bar.
- **Shouts + terrain FX** (~l.12700–13420) — shout engine, shockwaves, flood
  river, AI shout selection, status-effect badges.
- **Badges + HUD** (~l.13420–14065) — badge sync/render, aggression fill, the
  shout button, the order slider.
- **Tactical AI** (~l.14066–15245) — `_aiState`, the order state machine,
  flanking, breach, blocking line, general screen, melee concentration,
  `tickEnemyAI`.
- **AI placement + orders** (~l.15245–16400) — `generateAIPlacement`,
  `startDrawTimer`, the lasso/path/form-line move-order subsystem.
- **HUD + tutorial bridge** (~l.16430–16647) — strength bars, `gameSpeed`, the
  `window._btut*` API, `window.tutHand`.
- **Coach marks + guided battle tutorial** (~l.16709–17780) — the second script
  block.

### Team and colour mapping

Team **A is always the player** (`playerSide`), team B the enemy
(`enemySide = playerSide === 'greece' ? 'persia' : 'greece'`). The map calls the
same sides `blue` (player) and `red` (enemy) in the formation report.

**Unit colour follows FACTION, not team**: `createGeneral`/`createUnit` compute
`isBlue = (playerSide === 'greece') ? isA : !isA`. Greece is always blue.

### The city relocation proxy

`makeCityProxy` wraps a Phaser `Graphics` and intercepts every draw call,
classifying it by Y into drop / pass / city, then remapping the city band 90°
into a side strip (`MX`/`MY`). Two output layers: `realG` (depth 0) and `cityG`
(depth 2), with a region-limited bake that the source says "saves ~100MB on city
battles (the main mobile-crash cause)".

**Only the methods in the proxy's intercept list exist.** Calling anything else
on a proxied graphics throws. Notably absent: `lineBetween`, `fillPoints`,
`strokePoints`, `fillRoundedRect`, `arc`, `save`/`restore`. Geography drawing and
the man-bake therefore use a **raw** Graphics and are commented "REAL graphics —
must bypass the city proxy".

### Depth table (authoritative, from the `aggrFillGraphics` comment at depth 9)

| Depth | Layer |
|---|---|
| 0 | terrain (tiled bake) |
| 1 | geography |
| 2 | city walls / city strip |
| 3 | labels |
| 4, 6 | draw zones |
| 5 | flood river |
| 7 | deployment preview |
| 8 | corpses |
| 9 | aggression fill |
| 10 | units |
| 900 | projectiles |
| 995 | FX |
| 996 | fatigue / badge disc / aggr icons |
| 997 | badge glyphs, command path, move path |
| 998 | lightning bolt, lasso, selection outline |

`drawTerrain` sets `CITY_STRIP_DEPTH = 0` for road battles, which is how road
battles become clean open fields (together with the `dryField` profile
neutralisation and the `noCity` proxy drop).

### Army strength — the canonical metric

**Strength = Σ (`unitDmg` × `hp`/`maxHp`) over alive units.** It drives four
consumers, and `blueStartStr` / `redStartStr` are its battle-start snapshots:

1. the **rout check** (~l.1478),
2. the **HUD strength bars** (`updateHUD`, which carries the comment "must match
   the rout check … so the side bars drop in lockstep with rout eligibility"),
3. the **AI's** `ownStrengthFrac` / `enemyStrengthFrac` (`_aiComputeBattleState`),
4. `_startCountdown`'s initial snapshot.

Note the distinction `_startCountdown` establishes: `blueStart`/`redStart` are
**formation counts**; `blueStartStr`/`redStartStr` are **Σ damage**. The rout
check uses the latter.

### The order system

Four global orders — **hold | fallback | march | charge** — indexed by the
slider through `ORDER_NAMES`; `globalOrder` is team A, `enemyOrder` team B.

- `orderFor(team)` → the team's order; `effectiveOrder(s)` → `s._orderOverride ||
  orderFor(s.team)`.
- `advanceSpeedFor(s)` returns full speed on charge, `min(baseSpeed,
  marchSpeed × 0.6)` on march, and **0 for both hold and fallback** — direction
  is the caller's job. `_marchSpeedA/B` is the team's *slowest* alive non-general
  class, recomputed every frame, so adding a slow unit type slows the whole
  army's March.
- `_orderOverride` is a per-soldier escape hatch set when a unit leaves a move
  order. It is cleared only by the player moving the slider or pressing
  Cancel Orders — both team-A-scoped, so **AI flank cavalry stay permanently on a
  charge override once their hook completes** and never rejoin `enemyOrder`.

### Move groups

`_aiAssignMoveGroup` (AI) and `_commitMovePathToSelection` /
`_commitFormLineToSelection` (player) build the same structure. A soldier has at
most one `_moveGroup`; joining one **detaches it from its pivot chain**
(`_detachFromLine`) and clears its order override. `_aiOwned: true` marks AI
groups. `size` is frozen at creation so `_waypointReachFor` stays stable as units
finish.

**Two group shapes, both of which every consumer must handle:**

- **path group** — `mg.path` + per-soldier `_movePathIdx`, plus `mg.holdAtEnd`
  for the 'move' (hold at destination) variant;
- **slot group** — `mg.slots` (a `Map<soldier, {x,y,facing}>`) + per-soldier
  `_lineDone`, used by Form-a-Line and by the AI's blocking line.

`getMoveTarget(s)` returns null for generals, routing units, and **engaged
units** — that last one is what implements "engaged melee remain engaged".

Four movement-target sources, in the order the loop consults them: move order →
follow-general → formation slot → nearest enemy / order-driven advance.

### The tactical AI

`tickEnemyAI(time)` runs every `sm.tacticalTickFrames` (30) **frames** — not on a
timer. Its per-tick order is a priority encoding and must not be rearranged:

```
state = _aiComputeBattleState(time)
_aiShieldGeneral          // #4 — "defense grabs cavalry before offense does"
_aiManageFlanks           // #1
_aiManageBlockingLine     // #5 — "defense claims melee before offense"
_aiManageBreach           // #3 — "breach pour pre-empts the ordinary peel"
_aiManageMeleeConcentration // #2
```

`enemyOrder` can be set in **four** places per tick — the doctrine state machine
(1.5 s hysteresis), the skirmish latch's `'hold'`, the archer-fire → charge
upgrade, and the melee-charge-under-fire override. The last two deliberately
bypass the hysteresis.

`_meleeAlive` and `_meleeCentroid` are **published as a side effect of
`assignMeleeTargets`**, which is throttled to every 3rd frame — so the AI and
`_closeUpToFight` read melee-centroid data up to two frames stale.

When the player's general dies, `playerLostControl` latches and
`_aiUpdateOrderForA` runs the player's army on the **player's own faction
doctrine**, visibly moving the (disabled) order slider. It reuses the
B-perspective state object with the fields swapped — `own = enemyStrengthFrac`,
`en = ownStrengthFrac` — so the names read backwards on purpose. Do not "fix"
them.

Surrender is implemented as a self-inflicted rout: `routWarningSide = 'A'`,
`globalOrder = 'fallback'`, then `endBattle('RED', 'rout-blue')` after
`ROUT_FALLBACK_MS`.

---

## 5. State contract

Two namespaces, two lifetimes. Getting this wrong is the most common way to break
the game.

### `sessionStorage` — the live campaign (per-tab, per-game)

Everything about the current game. It dies with the tab, and `index.html`
`choose()` does a full `sessionStorage.clear()` on New Game — which is why new
keys need no registration anywhere to be reset correctly.

**Persistent campaign state** (survives into a save):
`playerSide`, `difficulty`, `mapYear`, `treasury`, `advancedArms`, `taxRate`,
`salaryArrears`, `armies`, `armyUidSeq`, `formationIdCounter`, `enemyArmies`,
`aiState`, `aiTreasury`, `aiArms`, `aiMercMarket`, `mercMarket`,
`capturedCities`, `lostCities`, `neutralCities`, `neutralCityYear`,
`slavedCities`, `erasedCities`, `cityPopReductions`, `levyMusters`,
`temples`, `templeUnlocked`, `aiCaptureTempleCities`, `armoryCity_<side>`,
`techEffects`, `orbitAngle`, `gameEndedOutcome`.

An `armies[]` entry is `{ cityName, lat, lon, troops, xp, uid }` plus movement
fields added by the tick system (`moving`, `moveWpIdx`, `moveSegProg`, …).
`troops` and `xp` are keyed by unit subtype (`hoplite`, `saparabara`, …).

`lostCities` carries a **schema migration**: older saves hold an array of names,
current code an object `{name: yearLost}`. Three separate call sites detect the
array form and migrate it in place. Any new reader must handle both.

**Transient handoff state** (one battle only; consumed with `removeItem`):
listed in `_PTL_SAVE_DENY` in `ancient-map.html` (34 keys) and excluded from
saves.

### `localStorage` — the `ptl.*` namespace (cross-game, per-browser)

**Every localStorage key this project writes is prefixed `ptl.`.** Keep it that
way: `index.html` wipes `ptl.*` (except `ptl.save.*`) on New Game, and the map's
dev "Reset Tutorial" wipes all of `ptl.*` by prefix scan. An unprefixed key would
silently escape both.

Accessed through the shared accessors, defined **identically, verbatim** in
`ancient-map.html` (~l.14742) and `line-battle.html` (~l.16717):

```js
ptlGet(k, d)                   // JSON.parse(localStorage['ptl.'+k]) ?? d, swallows errors
ptlSet(k, v)                   // localStorage['ptl.'+k] = JSON.stringify(v)
ptlSeen(id) / ptlMarkSeen(id)  // on top of the seenTips map
```

Both wrap every access in `try/catch` — sandboxed or blocked storage must degrade
to defaults, never throw.

| Key | Type | Written by | Meaning |
|---|---|---|---|
| `ptl.tutorialActive` | bool | map | Guided Greek walkthrough is running |
| `ptl.tutorialStep` | string | map | Pointer into `TUT_STEPS` (below) |
| `ptl.tutorialAwaitingBattle` | bool | map | Set before launching the tutorial battle; consumed on return to resume at `post-battle` |
| `ptl.seenTips` | `{id: true}` | **battle only, in practice** | One-shot coach-mark tips, shared schema across both files |
| `ptl.showCoachMarks` | bool | map | Kill switch for all coach marks |
| `ptl.seenMapBriefing` | bool | map | Six-canvas campaign briefing shown |
| `ptl.seenBattleBriefing` | bool | battle | Battle briefing shown |
| `ptl.lastSlottedShout` | string | battle | Remembered pre-battle shout choice (stored as a bare string, not JSON-wrapped in a container) |
| `ptl.lastSlottedAbilities` | array | battle | Remembered pre-battle ability choices |
| `ptl.save.auto` / `.slot1` / `.slot2` | save meta | map, index | Saved games (§6) |

`ptl.tutorialStep`'s vocabulary is the **canonical ordered spine**
`TUT_STEPS` (`ancient-map.html` ~l.16004) *(verified)*:

```
intro-popup → raise-army → merge-with-miletus → advance-time-merge →
attack-sardis → advance-time-sardis → battle-sardis → post-battle →
set-tax → build-temples → closing
```

plus two terminal values set outside the spine: `done` and `skipped`.
`tutAdvance()` walks the array by index, falling through to `'closing'` off the
end. Only `battle-sardis`, `post-battle`, `done` and `skipped` are ever written
with a string literal *(verified)*; the rest are reached through the index walk.

`line-battle.html` reads `ptl.tutorialActive` + `ptl.tutorialStep ===
'battle-sardis'` (`_tutBattleActive()`) to know it is the scripted tutorial
battle; it otherwise only touches `seenTips` and the two `lastSlotted*` keys.

The **six** battle coach marks are the only ids ever written into
`ptl.seenTips` *(verified)*: `variantSelect`, `drawLines`, `commandGeneral`,
`aggression`, `followGeneral`, `routWarning`. The map's own coach marks are dead
(an unconditional `return`), so in practice the battle layer is `seenTips`'s only
writer even though both files read it.

`ptl.preBattleLat` / `ptl.preBattleLon` / `ptl.preBattleZoom` are the one
exception to the localStorage rule — they live in **sessionStorage** despite the
prefix, because they are per-game camera state. The map writes them via
`_ptlStorePreBattle()` at every battle launch and consumes them on return so the
camera lands back where it was. The save snapshot skips them by the same
`indexOf('ptl.') === 0` prefix test.

### Battle handoff protocol

**Map → battle**, before `window.location.href`:

- URL: `from=map`, `mapType`, `city`, and optionally `defenseMode=1`,
  `roadBattle=1`, `dryField=1`, `preview=1`.
- sessionStorage: `armyTroops` / `armyXp` (player formations), plus for defense
  `enemyTroops` / `enemyXp` / `defenseGarrMelee|Archer|Cavalry` /
  `defensePlayerArmyIdx` / `attackingEnemyArmyIdx`, or for a city attack
  `aiOverrideTroops` (merged with the garrison default).
- Bookkeeping the map needs on return: `attackingCity`, `attackingArmyIdx`,
  `attackingArmyTargetLat` / `attackingArmyTargetLon`, `conqueredCityPop`.
- **Always call `saveTechEffectsToSession()` before navigating** — it writes
  `techEffects` as `{greece:{…}, persia:{…}}`, which the battle's `BATTLE_TECH`
  bridge maps onto teams A/B. Skipping it silently strips every unlocked
  ability, shout, unit and stat bonus from the fight.

**Battle → map** — the complete set the battle writes *(verified by enumerating
every `sessionStorage.setItem` in the file)*:

| Key | Written in | Purpose |
|---|---|---|
| `lastBattleResult` | `dismissResults()` | `'win'` \| `'loss'` |
| `battleCasualties` | `endBattle` | class-level, for the replenish panel |
| `battleFormationReport` | `endBattle` | `{blue:{subtype:[{id,survived,kills,hpRem,hpCap,garrison}]}, red:{…}}` |
| `enemyTroopsKilled` | `endBattle` | drives spoils |
| `replenishCityOverride` | `endBattle` | which city replenishes |
| `conquestAction` / `conquestNewName` / `conquestHistory` | conquest panel | capture choice |
| `conquestGoldPayout` / `conquestArmsReward` | conquest panel | rewards |
| `conqueredCityRepName/Cost/Arms/Gold` | **dead** | see §10 |
| `battleHandoffSnap` | init IIFE | bfcache rehydration |

**`conquestHistory` is transient, not persistent** *(verified)*: the map reads it
at ~l.1234 into `erasedCities[city].history` and `removeItem`s it at l.1240. It
is **not** in `_PTL_SAVE_DENY` — a gap, though a narrow one since init clears it
before any save can be taken.

Rules that hold across the whole protocol:

1. **The consumer clears the key.** Every handoff key is read with `getItem`
   then `removeItem` so a later, unrelated battle can't inherit stale state.
2. **Consumption must be reload-safe.** The battle page reloads itself on a
   bfcache restore (mobile frees the GL context on `pagehide`). The
   `battleHandoffSnap` IIFE snapshots `HANDOFF_KEYS = ['armyTroops','armyXp',
   'enemyTroops','enemyXp','aiOverrideTroops','aiOverrideXp']` on a fresh launch
   and re-hydrates them on a reload. Any new handoff key that the army spawn
   depends on must be added there or the army will collapse to defaults after a
   bfcache restore. The fresh-launch/reload discrimination rests **solely on
   `armyTroops !== null`**, and `battleHandoffSnap` is never removed.
3. **Road battles ride the defence pathway** (`defenseMode=1` *and*
   `roadBattle=1`), so any branch distinguishing them must test `roadBattle`
   **first**.
4. A new transient key must be added to `_PTL_SAVE_DENY` in `ancient-map.html`,
   or it will be baked into saves and resurrect a phantom battle on load.
5. **`lastBattleResult` is derived by substring-matching the verdict text in the
   DOM** — see §10. Treat the results-panel copy as load-bearing.

### Save system

Saves are a straight copy of the campaign's sessionStorage into a localStorage
slot. `ptlCampaignSnapshot()` walks every sessionStorage key, skipping
`_PTL_SAVE_DENY` and anything starting with `ptl.`; loading is
`ptlRestoreSnapshot()` (clear, write back) followed by a navigation to
`ancient-map.html`, which rebuilds itself from sessionStorage exactly as in a
live session. That means **the map's init must always be able to reconstruct
itself from sessionStorage alone** — no state may live only in memory across a
year tick.

Slot metadata is `{ v:1, name, ts, year, faction, data }`. Three slots
(`auto`, `slot1`, `slot2`); autosave is suppressed while `ptl.tutorialActive`.
Export writes that JSON to a file; import validates `meta.data.playerSide`.

`index.html` contains a **deliberate partial mirror** of this engine
(`_ptlSaveSlotKey`, `ptlReadSave`, `ptlRestoreSnapshot`, `ptlLoadSaveAndGo`,
`ptlImportSave`, `ptlAnySave`) so the title screen can load a game without the
map. The slot key format and the meta shape must stay identical in both files.

---

## 6. Battle mechanics worth knowing before changing combat

These are the behaviours an audit will most often need to reason about. Each is
a real invariant in the code, not a design note.

- **Mercenary penalty.** `_mercMul = 0.7` is applied **once, at spawn**, to a
  mercenary's hp / dmg / speed / armor. That single multiplication in
  `createUnit` is the only place mercenary weakness exists — nothing downstream
  re-checks mercenary status for combat strength.
- **Engagement distance is inconsistent by class.** Melee uses OBB **edge**
  distance; **cavalry and archers use raw centre distance**. The in-code comment
  admits the fix was never applied to cavalry. The diagnostics overlay's
  "cd-ready out-of-range" counter exists to measure the symptom.
- **Damage is applied in two different ways.** Melee queues hits into `_hits` and
  flushes them; **cavalry and the general apply damage immediately**, making
  their strikes frame-order dependent.
- **Two damage paths bypass `applyDamage` entirely.** `_applyBoltDamage`
  (lightning) and the shout push code sidestep the 13-stage pipeline — bolt kills
  credit no `_formationKills` (so no XP and no results apportionment) and never
  appear in `_battleStats`. `_applyShoutPushes` also bypasses `moveUnit`, so it
  ignores `isBlocked` and the field clamp.
- **`_formationKills` is measured in HP, not bodies.** The map's
  `floor(kills/50)` XP and `killed × 4` spoils are therefore HP-denominated, and
  the results panel's "Killed" column is a *proportional estimate* apportioned by
  `_formationKills` share, not a measured count.
- **`die()` does not remove from `soldiers`** — it sets `alive = false` and
  defers the destroy, which is why every scan filters on
  `alive && container?.active`.
- **Column visibility rule, five copies.** "Only the front column swings / is
  visible / is healed" is re-implemented verbatim in five places (melee
  animation, `popMenOf`, `_healTroop`, the bolt damage block, and the unit
  create path). Change one, find the rest.
- **Two-pass troop allocation, three copies.** The tagged/untagged two-pass
  allocation appears in `showPreview` (`_renderClassPreview`),
  `countDeployedBySubtype`, and `_spawnClassStrokes`. They must agree or the
  preview will not match the spawn. `countDeployedBySubtype`'s Pass 2 uses a
  flattened FIFO queue, which makes `Object.keys(troops)` **insertion order
  gameplay-visible** on untagged lines.
- **Generals are immune** to water, bog and high-ground terrain effects, and
  shouts never affect generals. A dead general cannot shout.
- **Pre-placed team-B units are destroyed and rebuilt** at battle start;
  `spawnRedTroops` is the live fallback when the AI has no strokes.
- **`gameSpeed` is only ever 0 or 1**, and only the tutorial changes it (the
  speed UI was removed). Every `setTimeout` / `setInterval` /
  `time.delayedCall` in the battle is wall-clock and keeps running while the sim
  is frozen — which matters only during a tutorial pause, but matters there.

---

## 7. Shared code that must stay in sync

These blocks are duplicated across files on purpose, and are marked in-source.
Change one, change the other:

- `UNIT_STATS` — `ancient-map.html` ~l.622 ↔ `line-battle.html` ~l.1793
  (`// ── UNIT_STATS mirror — must match ancient-map.html ──`). **15 variants**
  (7 Greek + 8 Persian) *(verified)*.
- Visual tier tables + the procedural troop icon — `ancient-map.html` ~l.743/781
  ↔ `line-battle.html` ~l.11328. Both carry `(SHARED — keep identical …)`.
  `troopIconSVG` depends on `UNIT_STATS`, `UNIT_TIER`, `FACTION_RAMP`,
  `TIER_PARAMS` and `playerSide`, and hard-codes its own `var DENSITY = 2` — a
  third home for the troop-density constant.
- The per-formation grid replication inside the icon (`// ── Replicate the
  engine's per-formation grid EXACTLY (createUnit). ──`) — map ~l.820,
  battle ~l.11367.
- Garrison sizes: `ancient-map.html` ~l.8260 mirrors `MAP_TROOP_COUNTS`
  (`line-battle.html` ~l.1529).
- The effect-icon system — ported verbatim into `ancient-map.html` ~l.13742.
- `ptlGet` / `ptlSet` / `ptlSeen` / `ptlMarkSeen` in both large files.
- **`window.tutHand`** — the animated guide-hand overlay, "identical to the map
  copy minus the Leaflet resolver" (`line-battle.html` ~l.16570).
- **The tutorial modal shell** — `_btutShowModal` "mirrors the map modal". The
  battle copy binds buttons with `addEventListener`; the map copy is coupled to
  `onclick` **attribute strings** and calls `removeAttribute('onclick')`, which
  destroys handlers. Prefer the battle copy's pattern when touching either.

Beyond these marked duplicates, the following are *unmarked* repetitions found
while reading, and are the likeliest places for a change to be applied once and
missed elsewhere: five army-marker geometry copies and five capital hard-codings
in the map; four implementations of the Σ(dmg × hpFrac) strength formula; the
7×-copied per-renderer territory tint + vignette; the 7×-copied slinger volley
block.

---

## 8. Tutorial coupling (both layers)

The guided tutorial is the most tightly coupled subsystem in the repo, and the
easiest to break silently.

**Map → battle:** the map sets `ptl.tutorialActive` + `ptl.tutorialStep` and the
battle polls them. `ptl.tutorialAwaitingBattle` is set before launch and consumed
on return.

**Across `line-battle.html`'s two script blocks**, the entire interface is a
~12-function `window._btut*` surface, defined in the combat block because it
closes over combat state:

```
_btutSetSimFrozen(frozen)    gameSpeed = frozen ? 0 : 1
_btutForceShout(id)          slot a shout + refresh the button
_btutGeneralPathReady()      !isDrawingCommand && generalCommandPath.length >= 2
_btutClearGeneralPath()
_btutOrderKind()             -> _orderKind
_btutAttackArmed()           -> moveOrderMode !== null && _orderKind === 'attack'
_btutOrderMode()             -> moveOrderMode
_btutPendingShout()          -> _pendingShoutA
_btutPendingAbilityCount()   -> _pendingSlottedA.length
_btutFocusGeneralCircle()    camera follow + zoom to frame the general's ring
_btutRestoreGeneralZoom()
_btutWorldToScreen(wx, wy)   world → CSS px via cam.worldView
```

plus `window._btutShoutLocked`, which the shout button reads.

**The beats monkey-patch combat functions.** `_BTUT_BEATS` arming code saves
originals into `_btut_origSkirmish`, `_btut_origFireShout`,
`_btut_origCommitOrder` and restores them in `disarm`, and uses ~7 `setInterval`
polls plus DOM-visibility polling of panel ids. **Renaming
`toggleSkirmishOrder`, `fireShout`, the order-commit function, or any of the
panel element ids breaks the tutorial with no error.**

There are **four** independent ways player controls get locked, and a change to
input handling should be checked against all of them: `_setPlayerControlsEnabled`,
`playerLostControl`, the pre-battle curtain, and the tutorial's
`_btutApplyLockout` / `_BTUT_LOCKABLE` list.

The 11 battle beats double as a **behaviour spec** worth auditing against the
code, since they state intended mechanics in plain language — e.g. "Hold locks
shields for the best armor; … Charge … closing fast, but with lower armor and
heavier stamina drain", "at zero they are exhausted — slowed to a march, striking
weaker, and losing armor — and recover only while holding or marching", and the
rout rule "when strength falls below half *and* the enemy is punishing you, a
10-second retreat warning fires".

---

## 9. Workflow rules

**Editing.** These are ~900 KB single files; never rewrite one wholesale and
never reformat. Make surgical, targeted edits against exact existing text. Locate
work with `grep -n` on the banner comments (`═══` for major sections, `──` for
sub-sections) rather than reading the file top to bottom; the section maps above
give the anchors. Line numbers drift between commits — re-grep, don't trust a
remembered offset.

**Style.** Match what surrounds the edit. `ancient-map.html` is mostly ES5-ish
(`var`, `function`, IIFEs, string concatenation); `line-battle.html` uses
`const` / `let`, arrow functions and template literals. Comments are dense and
explain *why* — a mechanic's rationale, a mobile workaround, an invariant, and
often the history of a bug that was fixed. **Read the comment before changing the
line**: several record approaches that were tried and rejected, and re-applying
them reintroduces the bug (the AI's strength-based fallback threshold, the
doubled blue ghost rectangles, the reveal's wrong spacing). Keep the box-drawing
banner style when adding a section. Storage access is always wrapped in
`try/catch` with a sane default.

**Adding state.** Decide the lifetime first: per-game → `sessionStorage`;
cross-game / per-browser → `localStorage` under `ptl.`. A new transient battle
key goes in `_PTL_SAVE_DENY`, and in `HANDOFF_KEYS` if the army spawn depends on
it. A new persistent campaign key needs nothing — `sessionStorage.clear()` and
the snapshot walk both handle it automatically. Never write an unprefixed
localStorage key.

**Verifying.** There are no tests and no build, so the check is running it: open
`index.html`, or serve the folder statically.

```bash
python -m http.server 8000
```

`file://` works too — there is no fetch, no module loading, and no service
worker — but a static server is closer to how it ships. Exercise the path you
touched end to end: title → intro → map → launch a battle → return, since almost
every bug in this codebase is a handoff bug. The map's dev tools (Reset Tutorial,
Unlock Troops, city/road editors) exist to make that loop fast.

Two instruments already in the game are worth using instead of adding print
statements:

- the **gold `#s` button** opens `initBattleStats` / `refreshStatsPanel`
  (Dealt / Taken / DPS / Hit% per class) — the built-in balance-debugging tool;
- the **`D` key** toggles the five debug overlays, including the engagement
  readout whose own comments name the author's two standing suspicions (an
  `_hw`/`_hh` swap, and OBB extents exceeding `MELEE_RANGE`).

Before claiming a change works, say what was actually verified — a grep-verified
edit is not a played-through battle, and the two failure modes are different.

**Committing.** Commit messages here are short and descriptive of the change
("Road zooming", "enemy battle AI & replenishment after a fight"). Commit or push
only when asked.

**Mobile matters.** Much of the defensive code exists for phones and tablets: the
bfcache reload and GL release, the tiled terrain bake (`TILE_MAX` 2048,
`TILE_BLEED` 1) to avoid blank renders and `MAX_TEXTURE_SIZE` failures, the
region-limited city bake that "saves ~100MB on city battles (the main
mobile-crash cause)", the wrong-page install guard, `user-scalable=no` and
text-selection suppression. Don't strip these as redundant.

---

## 10. Audit register

Findings from the full read, grouped by kind. Nothing here has been fixed.
Items marked *(verified)* were confirmed by grep.

### Correctness — campaign layer

- **Lost cities still pay.** `getEmpireStats` builds the player's city list from
  natives + `capturedCities` and filters out `neutralCities` — but **not
  `lostCities` / `lostCitiesOnLoad`** *(verified)*. A native city captured by the
  enemy keeps contributing population, income, arms and city count. Other code
  (e.g. ~l.1410) does treat lost cities as not-player-owned, so this is an
  inconsistency, not a design choice.
- **`aiUpdateMomentum` can never see a battle result** *(verified)*.
  `lastBattleResult` is read at ~l.1170 and `removeItem`'d at ~l.1270, both
  during init; `aiUpdateMomentum` reads it at ~l.10002 on the year tick, by which
  time it is always null. AI momentum therefore never responds to battles.
- **`checkArmyContact` tests a field player armies never carry** *(verified)*.
  There are two parallel movement systems. The live player path —
  `startArmyMoveToCity` (~l.2821), `startArmyAttackMarch` (~l.2849),
  `startArmyMerge` (~l.2880) and the levy muster — sets
  `moving` / `moveWpIdx` / `moveSegProg` / `moveCityKeys`. The other, using
  `moveAction` / `moveSegIdx` / `moveFrac`, has one entry point,
  `startArmyMove` (~l.4896), **which is never called** *(verified)*; only the AI
  sets `moveAction`, on its own armies. `checkArmyContact` computes
  `paMoving = !!(pa.moveAction && pa.movePath)`, so **`paMoving` is always false**
  and a road battle can only ever be triggered by an enemy army marching into a
  stationary player army — never by the player marching into the enemy.
- **Defence-win blue report nested inside the enemy-index guard**, and garrison
  formations are never stripped on a defence win.
- **Formations with `id: null` are immortal** — they survive every culling pass.
- **Split armies are created without a `uid`.**
- **Three disagreeing population formulas** and **five replenish
  implementations** (one of which is dead, below).
- **Duplicate `CITY_COORDS` keys.**
- **Default divergences between files**: `advancedArms` defaults to `'0'` in one
  place and `'30000'` in another; `treasury` defaults to `'100000'` in
  `line-battle.html` and the map's return block but 350,000 for Greece at game
  start.
- **AI is exempt from desertion**, and AI mercenary hiring has **no spend cap**.
- Mercenaries can be healed above their cap; `ARMS_POP_THRESHOLD` is hard-coded
  alongside the tech-driven `fx.armsPopThreshold`; `getTechEffects` relies on a
  hoisting guard; `gameEndedOutcome` is saved into snapshots; `burnTemple` is
  free, instant and unconfirmed; only `'P'` cities revolt; neutral cities always
  defend as Persia with an 18-formation literal fallback; capital-tier garrisons
  are smaller than `'massive'`.
- `ptlImportSave`'s name clamp diverges from the map's.

### Correctness — battle layer

- **`lastBattleResult` is decided by reading the DOM.** `dismissResults()` sets
  win/loss by substring-matching the verdict text:
  `verdictText.includes('victorious') || includes('Enemy army retreated')`.
  Rewording the results panel silently flips campaign outcomes. **The single most
  dangerous coupling in the handoff.**
- **Cavalry and archers use centre distance where melee uses OBB edge
  distance** (see §6) — the known fix was never applied.
- **`_applyBoltDamage` and `_applyShoutPushes` bypass the main damage and
  movement paths** (see §6).
- **`aiOverrideXp` is never written** *(verified — its only occurrence in
  `ancient-map.html` is inside `_PTL_SAVE_DENY`)*, so the battle's merge-XP
  branch that reads it is dead.
- `samplePath` fills with `Array(n).fill({x,y})`, so every element aliases one
  object.
- The general's deployment preview passes `(w, h)` where melee, archer and
  `revealLines` all pass `(h, w)`.
- Three non-matching separation implementations, plus `allies.some(...)` full
  scans inside `moveUnit`.
- Pass-2 Y-sort assumes world axes; `safePos`'s worst case is unbounded;
  `makeTrees`' `attempts` is never decremented; `VARIANT_VISUAL` diverges from
  `hasBowSub`/`hasJavelinSub`.
- `_aiComputeBattleState` falls back to `s.dmg`, which `createUnit` never sets,
  so a subtype-less (sandbox) unit contributes zero strength to the AI's view.
- `_assignSlots` clamps surplus troops with `min(i, slots.length-1)`, so every
  extra unit shares the last slot.
- `clearDrawing`'s reset branch nulls `noMansLandGraphics` without destroying it
  (leak), and is a third place every per-battle global must be reset.
- `toggleFollowGeneral` snapshots the follow set at toggle time but clears
  `isFollowing` on **every** soldier, team B included.

### Dead code and dead data *(all verified)*

- **The battle-side replenish panel is unreachable.** `showLbReplenishPanel`
  occurs exactly once in the repo — its own definition — so
  `#replenish-panel-lb`, `lbReplenishYes/No` and the four `conqueredCityRep*`
  keys are never written, yet `ancient-map.html` still reads and consumes them
  (~l.1297–1320) and all four sit in `_PTL_SAVE_DENY`.
- **`VARIANT_ICON`** — declared, never read, ~28 lines.
- `highGround` is only ever `'rear'` or `'none'`, so the mid/top/bottom branches
  (~30 lines) are unreachable; `basin.at` is never `'TL'`.
- Every renderer draws a top-band mountain range that the city proxy then drops
  (~175 lines of drawing).
- Five renderers `push(null)` into `_terrainObjects`; `const W2 = W, H2 = H` is
  vestigial.
- The three `textures.remove('terrain_baked'|'terrain_geo'|'terrain_city')` calls
  are no-ops, because the proxy ignores `generateTexture`'s key.
- `_drawGenCircle`, `_aiInitFlanking` and `revealBlueLines` are deliberate
  no-ops (nothing sets `_isBlue` any more).
- `drawTimerInterval` / `drawSecondsLeft = 30` survive a removed timer;
  `startDrawTimer` no longer times anything.
- The same per-class troop summation is written twice, 60 lines apart, in
  `getAIFormations` and `startDrawTimer`.
- `updateHUD` computes `bAlive`/`rAlive` and never uses them.
- Map-side: `_crestSVG`, `AI_CONSOLIDATE_NODES`, `AI_TEMPLE_GIFT_WEIGHTS`,
  `royalRoadCityKeys`, `_tutShowSardisBrief`, `#btn-confirm`, `MOUNTAINS`,
  `_drawSpearGfx`'s `frontShift`, the intro's prologue CSS.
- 14 effect types are supported but only 6 are reachable; `demoralize` and the
  Arsenal are fully wired yet unreachable; the map's coach marks are disabled by
  an unconditional `return`.

### Stale comments

`"y=1360"` (H is now 4800); `startGame` (×3); "Five temples per empire";
`test-popdraw.js` and `scan_harness.js` (neither exists); the flood "deferred";
`BAR_PERIOD_MS = 2 s` vs the constant 4000; bar opacity "~0.85/~0.95" vs the
code's 0.40; "Three interactions" listing two; "badges in a row above the troop"
(offset is 0); the shockwave "front passed this frame"; `WLEN 10/20` vs 22/40;
`generateAIPlacement`'s "mountain bands are y<0.15H and y>0.85H" immediately
contradicted by "mountains gone — use the full height"; `_aiUpdateOrder`'s
promise that high armor lowers the fallback threshold (only the damage term is
implemented); the btut header's "B2–B8 land in following increments" (they
landed); `geoBlockedAt` treating river bands as impassable while
`geoImpassableWaterAt`'s comment calls rivers "crossable".

### Performance

- **~10 full O(n) passes over `soldiers` per frame**, on top of the spatial grid
  that exists to avoid exactly that: the grid rebuild, three `allies.some` scans
  inside `moveUnit` per unit, `flushDamageTickers`, `updateGlobalOrderState`,
  `_syncTroopBadges` (which also runs `Object.keys(s._fxBadges)` per living
  soldier), `_updateTerrainFx`, `_applyShoutPushes`, `_advanceMoveGroupPaths`,
  `updateShockwaves` (per wave), `updateAggrOutlines`, plus `assignMeleeTargets`
  every 3rd frame and `_aiComputeBattleState` every 30th. **The single biggest
  structural performance finding in the battle layer.**
- `drainCorpseStamps` uses `Array.prototype.shift()` (O(n) per call).
- The campaign layer runs its simulation per-frame with no delta time, and writes
  `orbitAngle` to sessionStorage every frame.
- `tickEnemyAI` throttles on frame count, not elapsed time, so the AI thinks
  faster on a fast display.

### Security / robustness

- **`line-battle.html` has no HTML-escaping helper at all** *(verified)*, yet
  `renderBattleBreakdown` and the conquest panels build HTML by string
  concatenation from player-supplied city names. `ancient-map.html` has `esc()`.
- The map's tutorial is coupled to `onclick` attribute strings and calls
  `removeAttribute('onclick')`, destroying handlers.
- `window.attackFromArmy` stages handoff keys on mode entry, not on commit.
- `index.html`'s SVG contains a literal U+2212 minus sign.
- iOS Safari ITP can evict `localStorage` after 7 days, taking saves with it.
- Google satellite tiles are scraped with no API key and the attribution hidden —
  a licensing exposure, not a bug.
