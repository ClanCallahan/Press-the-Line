# Press the Line

A browser game about ancient warfare: a Leaflet campaign map over the Achaemenid
world (499 BCE) that hands off to a Phaser real-time line-battle simulator.

There is **no build step, no package manager, and no server-side code**. Four
hand-written HTML files, each a self-contained monolith of inline CSS + inline JS,
are the whole game. Open `index.html` in a browser (or serve the directory with
any static file server) and it runs.

The game ships no tests. `tools/` holds an audit harness - a static server and a
browser-based scenario runner - but it is not wired into the game in any way and
the game does not reference it. See `tools/README.md` and §9.

> This document was written from a complete line-by-line read of all four files.
> It is meant to steer an audit, so it records not only how the game is built but
> where it is fragile: duplicated sources of truth, dead code, stale comments, and
> defects found while reading. The defect list itself is in **`AUDIT.md`**.
> Everything marked *(verified)* was checked with grep at the time of writing;
> line numbers drift, the facts should not.

---

## 1. Repo layout

| File | Size | Lines | Role |
|---|---|---|---|
| `index.html` | 32 KB | 639 | Title screen: faction choice, difficulty, load/import saved games |
| `intro.html` | 67 KB | 1,386 | Cinematic prologue (Leaflet camera flying between beats), then "Begin Campaign" |
| `ancient-map.html` | 931 KB | 17,818 | **The campaign layer** |
| `line-battle.html` | 897 KB | 17,794 | **The battle layer** |
| `icons/` | — | — | `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `icon-512-maskable.png` |
| `tools/` | 66 KB | 1,303 | **Audit harness** - static server, browser scenario runner, headless CI runner. Not part of the game; see `tools/README.md` |
| `.github/` | 2.7 KB | 63 | One Actions workflow: runs the harness on every push |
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

  **An outmatched AI army falls back** (owner rule, 2026-12-27, `AUDIT.md` §2.17).
  `aiBalancePass` runs with every AI re-order: field armies within a 4-city chain are
  compared by strength, 3 to 1 sends an army back one city at a time toward its capital
  (2 to 1 if beaten within a year), or toward the largest city in its supply network when
  cut off from the capital, and `fallFrom` makes it wait until the place it left
  is safe. Clearing `fallFrom` early makes armies bounce. The capital is always held,
  and player armies within a year's march of it are attacked. The older
  `aiState.momentum` / `doctrine` score never leaves its default; do not reason about AI
  behaviour from it.
- **The Gods** (~l.10869–12010) — per-temple tech trees, general-ability
  registry, effect metadata, temple placement/build/convert/burn, AI temple
  building. `getTechEffects(side)` collapses this into the flat effects object
  the battle reads.

  **What the trees actually grant, measured 2026-12-25.** `getTechEffects`'s
  switch handles **22** effect types; `TECH_TREES` uses exactly **7**:
  `unit_unlock`, `general_ability`, `shout_unlock`, `bar_linger_mult`,
  `bar_radius_mult`, `bar_extra_count`, `bar_wedge_deg`. So temples give you
  **units, general abilities, shouts and general-bar geometry — and nothing
  else**. Every stat and economy field on the effects object
  (`damagePct`, `armorPct`, `armsPct`, `armsPopThreshold`, `armoryAvailable`,
  `birthRateAdd`, `incomePct`, `incomeFlat`, and all six `speed*`) is
  **permanently at its default**, even though live consumers read each one —
  `calcIncome`, `calcBirthRate`, `getEmpireStats`, army movement, the AI
  economy, the whole empire-panel bonus section, and `BATTLE_TECH` on the other
  side of the handoff. Do not reason about a temple stat bonus as if it applies;
  it does not. **The owner confirmed on 2026-12-26 that this is intentional** —
  the Gods contribute nothing to the economy, and the stat/economy half is
  vestigial. It is **kept, not deleted**, because a planned rework of the
  general's circle may revive some of it; `AUDIT.md` §2.14 has the enumeration.
  Do not "restore" a missing economy tech on the assumption it was lost.

- **Year tick** (~l.12011–12370) — population growth, economy, desertion,
  uprisings, new-year report. **Growth runs first, before `getEmpireStats()`**,
  so the player's income and arms are drawn from this year's population — the
  same basis `aiYearTick` has always read live (fixed 2026-12-26, `AUDIT.md`
  §3.19). Do not move it back below the economy: that silently reverts the
  player to last year's population while leaving the AI on this year's.
- **Save engine + tutorial** (~l.14741–17300) — see §6.
- **Endgame** (~l.17296+) — capital capture victory/defeat.

Time runs **downward** in BCE years starting at 499 (`mapYear`), so "later" means
a numerically smaller year. Anything comparing years must respect that.

**The campaign runs in fixed steps of 1/60 s of real time** (fixed 2027-01-01,
`AUDIT.md` §5.2). `tick()` pays the time owed by calling `stepClock()`, which advances
the year (900 steps) and both sides' armies. Put anything that must keep pace with the
year inside that step, never in its own `requestAnimationFrame` loop. `orbitAngle` is
written to sessionStorage every step. The battle layer, by contrast, is fully delta-time
driven with a clamped timestep.

**The year fires on an angle crossing, and the de-bounce latch is derived from
the angle, not stored — fixed 2026-12-26.** `mapYear--` runs when the orbit
angle enters `270 ± SPEED*1.5`, de-bounced by a `crossedTop` flag. `orbitAngle`
persists in sessionStorage; **`crossedTop` has no storage key of its own**, and
defaulting it to `false` on load cost a year on *every* save load — because the
firing frame writes the in-window angle, then `showNewYearReport` autosaves
*and stops time*, so every save the game takes is parked inside the window.
`crossedTop` is now `nearTopAt(angle)`: an in-window angle in storage always
means that crossing has already been counted, because the angle is written
every frame **before** the `nearTop` test and the first in-window frame fires.
`AUDIT.md` §1.4 has the trace, the measurements and why deriving beats a stored
flag. Two harness scenarios guard it, and the second one matters most:
`s1-4-year-still-advances` asserts that a **real** crossing still fires, which
is the regression a careless latch fix causes. Anything that reads or writes
`orbitAngle` must keep the latch derived from it.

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

**Consumers 2 and 3 share `unitStrength(s)`** (fixed 2026-12-26, `AUDIT.md` §2.1; the
AI used to ignore hp and leave generals out, so it read a healthy small garrison as
58%). The rout check and `_startDmg` keep their own copies of the same formula: change
one, change all. The AI's `forceRatio` deliberately leaves generals out. A general has no
`unitDmg` or `maxHp` property, so any new strength maths must go through
`unitDmgRating` / `unitMaxHp` or it yields `NaN`.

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

`getMoveTarget(s)` returns null for generals, routing units, and **melee and cavalry
in a fight** (`_orderBusy`). Archers follow orders while they shoot (owner rule,
2026-12-31, `AUDIT.md` §2.18); only the flee reflex comes first. Use `_orderBusy`, not
`isEngaged`, in any new move-order code.

Four movement-target sources, in the order the loop consults them: move order →
follow-general → formation slot → nearest enemy / order-driven advance. **Only
three of the four can ever produce a target — measured 2026-12-26.** The button
`toggleFollowGeneral` was bound to is gone from the HUD, so that function has no
caller, `s.isFollowing` is permanently false for every soldier, and
`getFollowTarget` returns null at all three of its live per-frame call sites.
`AUDIT.md` §2.20 has the trace. Do not reason about follow-general as a live
movement source — and do not delete `getFollowTarget` either: restoring the
feature is a binding, not a rewrite.

### The tactical AI

`tickEnemyAI(time)` runs every `sm.tacticalTickMs` (500) of **game time**, whatever the
frame rate (`AUDIT.md` §5.3). Its per-tick order is a priority encoding and must not be rearranged:

```
state = _aiComputeBattleState(time)
_aiShieldGeneral          // #4 — "defense grabs cavalry before offense does"; only units past the AI line count (AUDIT.md 2.24)
_aiManageFlanks           // #1
_aiManageBlockingLine     // #5 — "defense claims melee before offense"
_aiManageBreach           // #3 — "breach pour pre-empts the ordinary peel"
_aiManageMeleeConcentration // #2
... skirmish latch and enemyOrder ...
_aiManageArchers          // #6, last: archers only, dodge cavalry / close in when outranged (AUDIT.md 2.24)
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
`salaryArrears`, `aiSalaryArrears`, `armies`, `armyUidSeq`, `formationIdCounter`, `enemyArmies`,
`aiState`, `aiTreasury`, `aiArms`, `aiMercMarket`, `mercMarket`,
`capturedCities`, `lostCities`, `neutralCities`, `neutralCityYear`,
`slavedCities`, `erasedCities`, `cityPopReductions`, `levyMusters`,
`temples`, `templeUnlocked`, `aiCaptureTempleCities`, `armoryCity_<side>`,
`techEffects`, `orbitAngle`, `gameEndedOutcome`.

An `armies[]` entry is `{ cityName, lat, lon, troops, xp, uid }` plus movement
fields added by the tick system (`moving`, `moveWpIdx`, `moveSegProg`, …).
`troops` and `xp` are keyed by unit subtype (`hoplite`, `saparabara`, …).
Track an army across time by `uid` (`ensureArmyUid`, `indexByUid`), never by its position in
`armies`: every merge, loss or disband shifts the positions (`AUDIT.md` §2.8).
Routes from `findArmyPathKeys` start at the nearest road point, not at the army: set one with `setRouteFromHere`.
A road battle starts when either army marches at the other, even if the other has stopped (`marchesAt`).
Armies merge only where they meet; a merge march follows its target until then.

`lostCities` carries a **schema migration**: older saves hold an array of names,
current code an object `{name: yearLost}`. There are **five** readers of the raw
key; **four** detect the array form and migrate it in place *(verified
2026-12-26 — the file previously said three)*. The fifth, in
`aiHandleUprisings`, has no guard and would silently lose its write, since
`JSON.stringify` discards properties set on an array; it is unreachable only
because the init pass rewrites storage to the object form before any year tick
can run. Any new reader must handle both forms — do not rely on that ordering.

**Transient handoff state** (one battle only; consumed with `removeItem`):
listed in `_PTL_SAVE_DENY` in `ancient-map.html` (35 keys) and excluded from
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
end. **`tutGoToStep`'s switch covers ten of the eleven — `battle-sardis` has no
case** and lands in `default:`, which deactivates the tutorial. Unreachable
today (the step is written directly by the `doCityAttack` wrapper and the
resume path special-cases it), but adding the `tutAdvance()` call that every
other transition uses would silently end the walkthrough — `AUDIT.md` §3.21,
guarded by `s-tutorial-spine`. Only `battle-sardis`, `post-battle`, `done` and `skipped` are ever written
with a string literal *(verified)*; the rest are reached through the index walk.

`line-battle.html` reads `ptl.tutorialActive` + `ptl.tutorialStep ===
'battle-sardis'` (`_tutBattleActive()`) to know it is the scripted tutorial
battle; it otherwise only touches `seenTips` and the two `lastSlotted*` keys.

The **six** battle coach marks are the only ids ever written into
`ptl.seenTips` *(verified)*: `variantSelect`, `drawLines`, `commandGeneral`,
`aggression`, `followGeneral`, `routWarning` — but only **five** can ever be
written. `followGeneral`'s tip guards on `#btn-follow-gen`, which no longer
exists, so it returns at its first line; two timers are still armed every battle
to show it (`AUDIT.md` §2.20). The map's own coach marks are dead
(an unconditional `return`), so in practice the battle layer is `seenTips`'s only
writer even though both files read it.

`ptl.preBattleLat` / `ptl.preBattleLon` / `ptl.preBattleZoom` are the one
exception to the localStorage rule — they live in **sessionStorage** despite the
prefix, because they are per-game camera state. The map writes them via
`_ptlStorePreBattle()` at every battle launch and consumes them on return so the
camera lands back where it was. The save snapshot skips them by the same
`indexOf('ptl.') === 0` prefix test. `ptl.autosaveSilenced` (the silenced
New Year autosave notice) is in sessionStorage for the same reason.

### Battle handoff protocol

**Map → battle**, before `window.location.href`:

- URL: `from=map`, `mapType`, `city`, and optionally `defenseMode=1`,
  `roadBattle=1`, `dryField=1`, `preview=1`.
- sessionStorage: `armyTroops` / `armyXp` (player formations), plus for defense
  `enemyTroops` / `enemyXp` / `defenseGarrMelee|Archer|Cavalry` /
  `defensePlayerArmyIdx` / `attackingEnemyArmyIdx`, or for a city attack
  `aiOverrideTroops` / `aiOverrideXp` (enemy armies stationed there, merged with the
  garrison default; never staged for a city in revolt). On return the map applies
  `battleFormationReport.red` to those armies by formation id, won or lost
  (`AUDIT.md` §2.5).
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
| `battleCasualties` | `endBattle` | class-level, for the replenish panel; excludes the city garrison |
| `battleFormationReport` | `endBattle` | `{blue:{subtype:[{id,survived,kills,hpRem,hpCap,garrison}]}, red:{…}}` |
| `enemyTroopsKilled` | `endBattle` | drives spoils |
| `replenishCityOverride` | `endBattle` | which city replenishes |
| `conquestAction` / `conquestNewName` / `conquestHistory` | conquest panel | capture choice |
| `conquestGoldPayout` / `conquestArmsReward` | conquest panel | rewards |
| `conqueredCityRepName/Cost/Arms/Gold` | **dead** | see `AUDIT.md` §4.1 |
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
5. **`lastBattleResult` comes from `_battlePlayerWon`**, a flag `endBattle` sets
   from its own `winner` argument. It used to be re-derived by substring-matching
   the verdict text in the DOM, which made the results-panel copy load-bearing;
   fixed 2026-12-25 (`AUDIT.md` §1.1). Keep the decision at the producer.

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
- **`isEngaged` means three different things, not one — measured 2026-12-26.**
  Melee tests OBB **edge** distance and is correct by construction. Cavalry
  tests raw centre against `CAVALRY_RANGE` 50 and so engages with **13–29 px of
  open air** (contact is at 21–37 px). Archers test centre against their *shoot*
  range — 210 px, **420 for slingers**, up to 630 buffed — so an archer is
  "engaged" from across a 400 px no-man's land. The flag has ~50 readers that
  cannot tell which meaning they got. Move orders are the exception: they ask
  `_orderBusy`, which never counts an archer as busy (fixed 2026-12-31). See
  `AUDIT.md` §2.18; the `cd-ready out-of-range` counter exists to measure it and
  the cavalry half of the fix was never applied.
- **Damage is applied in two different ways.** Melee queues hits into `_hits` and
  flushes them; **cavalry and the general apply damage immediately**, making
  their strikes frame-order dependent.
- **Two damage paths bypass `applyDamage` entirely.** `_applyBoltDamage`
  (lightning) and the shout push code sidestep the 13-stage pipeline — bolt kills
  are credited to the casting general's `_formationKills`, like that general's melee
  kills (a "General" row in the results; generals have no XP). `_applyShoutPushes` also bypasses `moveUnit`
  and its separation pass, so it makes its own `isBlocked` check (fixed 2027-01-01). Any new
  position write needs one: `isBlocked` is the field clamp, the city strip, blocked terrain
  and deep water in one call.
  The bolt path also ignores **armor**, by owner decision (2026-12-28), making `boltFromAbove` 2.5× stronger
  against a hoplite and 4× against an Alexandrian than its nominal 20 damage.
  `AUDIT.md` §2.19 and §3.18.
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
- `ptlCleanSaveValue` — `ancient-map.html` and `index.html`, identical.
- **`window.tutHand`** — the animated guide-hand overlay, "identical to the map
  copy minus the Leaflet resolver" (`line-battle.html` ~l.16570).
- **The tutorial modal shell** — `_btutShowModal` "mirrors the map modal", and
  **both copies build buttons the same way**: `createElement`, `textContent`,
  `addEventListener('click', b.fn)`. They differ only in element ids, the class
  prefix, and the map's extra `danger` / `_isConfirm` handling. (Earlier drafts
  of this file said the map copy used `onclick` attribute strings and destroyed
  handlers with `removeAttribute('onclick')`. It does not — corrected
  2026-12-26, `AUDIT.md` §7 pass 6. The two `removeAttribute('onclick')` calls
  are in `tutApplyRaiseLock`, stripping `armyNumboxEdit` off the troop number
  boxes so the player cannot type past the 25-hoplite cap; the next render of
  the panel restores the attribute from its own template.)

Beyond these marked duplicates, the following are *unmarked* repetitions found
while reading, and are the likeliest places for a change to be applied once and
missed elsewhere: five army-marker geometry copies and five capital hard-codings
in the map; three write sites of the Σ(dmg × hpFrac) strength formula
(`unitStrength`, the rout check, `_startDmg`), which agree; the
7×-copied per-renderer territory tint + vignette; the 7×-copied slinger volley
block.

---

## 8. Tutorial coupling (both layers)

The guided tutorial is the most tightly coupled subsystem in the repo, and the
easiest to break silently.

**Map → battle:** the map sets `ptl.tutorialActive` + `ptl.tutorialStep` and the
battle polls them. `ptl.tutorialAwaitingBattle` is set before launch and consumed
on return.

**Across `line-battle.html`'s two script blocks**, the interface is a
12-function `window._btut*` surface, defined in the combat block because it
closes over combat state — **plus two flags going the other way** (below):

```
_btutSetSimFrozen(frozen)    gameSpeed = frozen ? 0 : 1
_btutForceShout(id)          slot a shout + refresh the button
_btutGeneralPathReady()      !isDrawingCommand && generalCommandPath.length >= 2
_btutClearGeneralPath()
_btutOrderKind()             -> _orderKind        (DEAD: no caller)
_btutAttackArmed()           -> moveOrderMode !== null && _orderKind === 'attack'
_btutOrderMode()             -> moveOrderMode
_btutPendingShout()          -> _pendingShoutA
_btutPendingAbilityCount()   -> _pendingSlottedA.length
_btutFocusGeneralCircle()    camera follow + zoom to frame the general's ring
_btutRestoreGeneralZoom()
_btutWorldToScreen(wx, wy)   world → CSS px via cam.worldView
```

Two flags run the **opposite** way — set in the tutorial block, read in the
combat block: `window._btutShoutLocked`, which the shout button reads, and
`window._btutForceFatigueFlash`, read inside the per-frame exhaustion-outline
draw so every soldier's fatigue ring can be shown while the sim is paused. The
surface is bidirectional, not a one-way API. `_btutOrderKind` is defined and
never called — `AUDIT.md` §4.11.

**The beats monkey-patch combat functions.** `_BTUT_BEATS` arming code saves
originals into `_btut_origSkirmish`, `_btut_origFireShout` and
`_btut_origConfirmAbility` and restores them in `disarm`, and uses **13**
`setInterval` polls plus DOM-visibility polling of panel ids. (`_btut_origCommitOrder`
is declared and never used; earlier drafts named it as the third — §4.11.)

**The three patched targets must stay `function` declarations.** The patch is
`window.toggleSkirmishOrder = ...` across the script boundary, and in a classic
script only `function` declarations become window properties — `const` and `let`
do not. So converting `toggleSkirmishOrder`, `fireShout` or
`confirmAbilitySelection` to a `const` arrow function, which matches this file's
dialect everywhere else, makes `window.X` undefined, the wrapper lands on a
property nobody calls, the beat's `done()` never fires, and **the tutorial hangs
mid-walkthrough with no error and no log** (`AUDIT.md` §3.22). Renaming them, or
any of the panel element ids, breaks it the same silent way.

There are **four** independent ways player controls get locked, and a change to
input handling should be checked against all of them: `_setPlayerControlsEnabled`,
`playerLostControl`, the pre-battle curtain, and the tutorial's
`_btutApplyLockout` / `_BTUT_LOCKABLE` list.

There are **three** beat arrays, not one: `_BTUT_BEATS` (11, the battle phase),
`_BTUT_DRAW_BEATS` and `_BTUT_ABILITY_BEATS` (5 more across deploy, ability
slotting and shout slotting). And **`_BTUT_BEATS`'s literal order is not the
play order** — an IIFE 230 lines below rewrites the array in place from a
hard-coded id list, and a typo there moves a beat silently to the tail rather
than erroring (§3.23). The play order is `moveGeneral, genCircle, genFocus,
shout, skirmish, armyCharge, stamina, attack, attackStop, moveFormInfo,
release`.

The 11 battle beats double as a **behaviour spec** worth auditing against the
code, since they state intended mechanics in plain language — e.g. "Hold locks
shields for the best armor; … Charge … closing fast, but with lower armor and
heavier stamina drain", "at zero they are exhausted — slowed to a march, striking
weaker, and losing armor — and recover only while holding or marching", and the
rout rule "when strength falls below half *and* the enemy is punishing you, a
10-second retreat warning fires".

---

## 9. Workflow rules

**Line endings are unstable in the working tree, and tooling lies about them.**
The repository stores **pure LF** for every file (`.gitattributes` has
`* text=auto`, and `core.autocrlf=true` here), so a commit is unaffected by what
is on disk. The *working copy* is a different matter: git writes CRLF whenever it
checks a file out, while a file written by any other tool keeps whatever that tool
wrote. The two big files can therefore disagree with each other, and **a file can
flip mid-session** — a `git stash` round-trip rewrote `ancient-map.html` from LF
to CRLF during the 2026-12-25 pass, invalidating a note in this very section that
had asserted a fixed per-file convention.

Consequences for a scripted edit, which is the only sane way to touch a 900 KB
file:

- A multi-line search string built with `\n` **silently fails to match** a CRLF
  copy. Build the separator from the file you are about to edit, or match
  line-by-line.
- A replacement built with `\n` written into a CRLF file leaves mixed endings.
- Git Bash's `cat -A`, `awk` and `grep` all strip `\r` here and will confidently
  report a CRLF file as LF. Count the bytes instead, right before you edit:

```bash
perl -ne 'END { print "CRLF: $c\n" } $c++ if /\r\n/' <file>
```

- A script that mixes byte-mode I/O with `\x{...}` escapes re-encodes the entire
  file as latin-1 and corrupts every non-ASCII character in it — which the box-
  drawing banner comments are full of. Keep inserted text ASCII, or write the
  UTF-8 bytes literally. `git diff --stat` catches this instantly: a two-line
  change that reports a thousand modified lines has mangled the encoding, and
  `git checkout --` is the fix.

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

**Verifying.** There is no build and the game ships no tests, so the check is
running it — and it *is* worth running. Start the harness server:

```powershell
powershell -ExecutionPolicy Bypass -File tools/serve.ps1
```

then open `http://127.0.0.1:8123/tools/harness.html`. Any other static server
works too; the harness only has to be same-origin with the game.

`file://` mostly works — no fetch, no module loading, no service worker — but
**the CDN dependencies may not load from a `file://` origin**, and without Leaflet
the map's init throws before any of its own code runs, so a `file://` check can
silently prove nothing. Serve over HTTP. If neither Python nor Node is on the
machine — and on the author's, **neither is** — a twenty-line PowerShell
`System.Net.HttpListener` script serves the folder well enough; bind it to
`127.0.0.1` on a spare port and point the browser there.

**There is a harness: use it.** `tools/` holds a static server and a
browser-based scenario runner (`tools/harness.html`) that seeds storage, loads a
game page in an iframe and evaluates assertions against it. `tools/README.md` has
the details. Run it before and after any change to the handoff, the save engine
or the escaping, and add a scenario for whatever you touched. A run is green only
when there is no regression: checks that document an open defect are tagged
`known` and counted separately, so a red run always means something broke.

**CI runs it for you on every push.** `.github/workflows/harness.yml` drives
`tools/harness.html` headlessly through `tools/ci-harness.mjs` (Node + puppeteer,
serving the repo itself) and fails the job on any regression, so a pull request
shows a red check before it is merged. That is the only automated check in the
repo. Two things follow. First, **the author's machine still has neither Node
nor Python**, so the CI runner cannot be tested locally at all — a change to it
is only proven by a run on GitHub. Second, CI is not a substitute for playing
the game: the harness asserts on storage, the DOM and the global save engine,
and it has never fought a battle.

Driving a page from the console by hand is still the fastest way to probe a
one-off: seed `sessionStorage`, navigate to `ancient-map.html` or
`line-battle.html` directly, then read state back. The install guard only fires
in a standalone launch, so a plain tab needs nothing but `playerSide` in
`sessionStorage`. `function`-declared globals like `_exitToMap` are real window
properties and can be stubbed to intercept a navigation.

**But the two layers are not equally reachable, and this is easy to get wrong**
*(measured 2026-12-25, correcting an earlier claim in this file)*:

- `line-battle.html` keeps its state in top-level `let`/`const`. Global `eval`
  sees those, so `_battlePlayerWon`, `MELEE_RANGE`, `playerSide`,
  `MAP_TROOP_COUNTS` and `_isPreview` all read correctly from the console.
- `ancient-map.html` wraps almost everything in
  `window.addEventListener('load', function() { ... })` (opens ~l.568), so its
  campaign state is **closure-private**. Only `L`, `map`, `TUT_STEPS`,
  `_PTL_SAVE_DENY` and the `ptl*` save engine are global. `armies`, `treasury`,
  `erasedCities`, `CITY_COORDS`, `UNIT_STATS`, `cityDisplayName`, `esc`,
  `getEmpireStats`, `aiYearTick`, `advanceAiEconomy`, `getAiEconomyStats` and
  `applyDesertion` are **not** readable or callable from the console at all. The year tick is the
  exception: `window.onYearAdvance()` and `window.lastYearReport` are global, so the
  whole economy can be driven and read back through `sessionStorage`.

So a map-layer check has to assert on observable effects - the DOM, 
`sessionStorage`, and the global save engine - not on internal variables. Note
that a `let` is not a property of `window` either: `frame._battlePlayerWon` is
`undefined` whatever the value is, while `frame.eval('_battlePlayerWon')` is
correct. A check written the first way compares `undefined` to `undefined` and
passes without testing anything.

For a security or injection finding, **reproduce before fixing and again after**:
stash the fix, confirm the payload fires, restore it, confirm it does not. The
difference between that and a grep-verified edit is the difference between
knowing and guessing. `git stash push <file>` / `git stash pop` is the cheap way
to flip between the two states — just re-check line endings afterwards, because
the round-trip rewrites them.

Where a change is not isolated to one mechanism, exercise the path end to end:
title → intro → map → launch a battle → return, since almost every bug in this
codebase is a handoff bug. The map's dev tools (Reset Tutorial, Unlock Troops,
Unlock Temple Tech, city/road editors) exist to make that loop fast. The two unlocks
stay on across battles through `sessionStorage.devUnlocks`, which is kept out of saves.

Two instruments already in the game are worth using instead of adding print
statements:

- the **gold `#s` button** opens `initBattleStats` / `refreshStatsPanel`
  (Dealt / Taken / DPS / Hit% per class) — the built-in balance-debugging tool;
- the **`D` key** toggles the five debug overlays, including the engagement
  readout. Its comments name two standing suspicions, and **both are now
  settled**: the `_hw`/`_hh` swap was the *old* bug and the extent cache above
  it records the fix (measured: melee `_hw` 12.5 / `_hh` 26.5, matching the
  visible 25×53 block, not rotated) — that comment is stale, `AUDIT.md` §6. OBB
  extents exceeding `MELEE_RANGE` is real and is the basis of §2.18.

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

The defect inventory lives in **[`AUDIT.md`](AUDIT.md)**, not here — it is
reference material rather than working instructions, and keeping it out of this
file keeps the per-session context cost down. **`AUDIT.md` §8 holds the agreed
audit plan**: five phases, fixing deliberately deferred to phase 3 until the
register is trustworthy. **Phases 0 and 1 are done** (the harness in `tools/`,
and every lead resolved). **Phase 2 is in progress:** of its five axes, 1 (the
handoff contract), 2 (the save round trip), 3 (combat correctness) and 4 (the
year tick) are audited — each with its own record in §8 naming what it found and
what it corrected. **Axis 5 (the tutorial spine) is done too, so phase 2 is
closed** — it produced §2.20, four S3 entries and §4.11, and corrected four
claims in *this* file (§7 pass 6). One axis-3 lead is still open: melee queues
hits into `_hits` while cavalry and the general apply damage immediately.
**Phase 3 has begun out of band:** §1.4 and §3.19 were
pulled forward and fixed on 2026-12-26 at the owner's direction — §1.4 because
it is a save-integrity defect live on the published build. The batches in §8
are otherwise untouched, except that the **cheap wins** (§4.6, §5.5) and
**economy** (§1.2, §2.2, §2.3) batches are done as of 2026-12-26.

`AUDIT.md` groups findings by severity (S1 breaks play → S4 cleanup), marks each
`CONFIRMED` / `UNVERIFIED` / `HARMLESS` / `FIXED`, and locates every one with a
**grep anchor** rather than a line number, since line numbers drift. As of
2026-12-25 **nothing in §1–§5 is UNVERIFIED**; §6's stale-comment list is the
only material still carrying that status.

**Read its §7 before acting on any entry.** Twenty-three claims from earlier drafts
were withdrawn or corrected under verification, and §7 names the recurring
mistake behind them: reading one half of a condition, one branch of a pair, or
one producer of a value, and inferring the whole mechanism. In a file this size
the fix is to *trace the data in, not just the code at the site* — ask what
actually writes the field before concluding anything about who reads it. Three
corollaries, each learned from an entry that was wrong more than once:

1. **The absence of a key is not evidence that the behaviour is absent** — §2.2
   survived two passes while wrong on exactly this.
2. **A symbol that looks dead is usually read somewhere you did not grep** —
   four of pass 4's six withdrawals were "this is vestigial" claims about live
   code.
3. **A lead written from one grep hit misses scope as often as it invents it.**
   Pass 5 corrected leads in *both* directions: two were overcounted (five
   replenish engines are two; three population formulas are one helper plus two
   copies) and four were understated (one Y-sort is six; two dead features are
   fifteen; three separation paths are five). Re-derive the count, don't inherit
   it.


S1 status:

1. ~~`lastBattleResult` decided by DOM text~~ — **fixed 2026-12-25** (§1.1).
   Guarded by three harness scenarios; see §9.
2. ~~Lost cities keep paying~~ — **fixed 2026-12-26** (§1.2). Guarded by two
   harness scenarios.
3. ~~Script injection through an imported save~~ — **fixed 2026-12-25** (§1.3),
   after being reproduced as a live exploit. `erasedCities` text is stripped of
   `<` and `>` at the map's parse choke point; do not undo that in favour of
   per-site escaping, and remember that several consumers use `textContent`.
   Guarded by two harness scenarios, one of them for benign names.
4. ~~Loading any save costs a year~~ — **fixed 2026-12-26** (§1.4), after
   being reproduced end to end through the game's own save/load. `crossedTop`
   is derived from the restored `orbitAngle` rather than defaulting to
   `false`. Guarded by two harness scenarios — one for the suppression, one
   for the crossing that must **still** fire.
5. ~~Script injection through army records in a save~~ — **fixed 2026-12-27** (§1.5).
   `loadArmyRecords` cleans both arrays at the parse; load them no other way.
6. ~~Script injection through any other saved value~~ — **fixed 2026-12-27** (§1.6).
   `ptlRestoreSnapshot` cleans every value with `ptlCleanSaveValue`, in both copies.

The AI economy is settled and **fixed 2026-12-26**: the AI runs the player's **full
arrears-and-desertion model** (§2.2, `aiSalaryArrears`; a negative `aiTreasury` is
debt), and **temple building stays where it is in the spending chain** (§2.12).
Mercenaries follow an owner policy (§2.3): the AI always buys ones better than its
best native of that class, and buys lesser ones only when out of arms, up to half
its total salary bill. A city the AI captures pays the AI, a neutral city pays neither
side, and the AI recruits and builds temples only in cities it holds: all three read
`aiOwnedCities()` (§2.21, §2.22). A city can be in `capturedCities` *and*
`neutralCities` after a revolt, so never read `capturedCities` alone as "held" (§2.23).

Two Persian-side asymmetries (one-sided uprisings, Persian neutral-city
garrisons) are **confirmed design choices**, not defects — they balance Persia's
much larger starting empire. `AUDIT.md` §2.11 has the detail. Do not "fix" them.
The two capitals hold the biggest garrisons in the game (100 melee, 50 ranged, 30
cavalry, set by the owner on 2026-12-27, §2.13); do not trim them back to `massive`.

**A city garrison is not an army** (owner rule, 2026-12-27). It is a fixed count by
`mapType`, added fresh to every battle at the city. It never joins an army, never moves
on the map, never needs replenishing and is never paid; `battleCasualties` leaves it out,
and only the results breakdown lists it. Do not confuse it with `role: 'garrison'` on an
`enemyArmies[]` entry, which just means a field army with no strike or raid orders and is
labelled "Field Army" on the map. Guarded by `s-garrison-not-in-replenish`.
