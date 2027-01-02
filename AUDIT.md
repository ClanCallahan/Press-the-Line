# Press the Line — audit register

Companion to `CLAUDE.md`. That file is the steering document (architecture, state
contract, workflow rules); this one is the **defect inventory**. It is reference
material, deliberately kept out of `CLAUDE.md` so it does not load as project
instructions in every session.

## How to read an entry

Each finding carries:

- a **severity** — see the scale below;
- a **status** — `CONFIRMED` (checked against the code in a verification pass,
  with the failing mechanism identified), `UNVERIFIED` (recorded during the
  read-through, mechanism not re-checked), or `NOT REACHABLE` /
  `HARMLESS` (checked, and the concern dissolved or was downgraded);
- a **grep anchor** — a literal string to locate it with. Use
  `grep -nF '<anchor>' <file>`. **Anchors, not line numbers**: line numbers drift
  between commits, anchors do not. Where an anchor matches more than once, the
  duplication *is* the finding and the expected count is stated.

### Severity scale

| Severity | Meaning |
|---|---|
| **S1 — breaks play** | Wrong game state the player can reach in normal play: free troops, immortal units, lost progress, a flipped campaign outcome. |
| **S2 — silently wrong** | Produces incorrect numbers or behaviour but not obviously broken on screen: AI mis-assessment, balance asymmetry, a bonus that never applies. |
| **S3 — fragile** | Correct today, but a one-line edit elsewhere breaks it with no error. Text-as-protocol, unsynchronised duplicates. |
| **S4 — cleanup** | Dead code, dead data, stale comments, vestigial locals. No behavioural effect. |

### Verification status at a glance

Five passes so far. **Twenty-one claims from earlier drafts did not survive them**
and are recorded in [§7 Dissolved](#7-dissolved-checked-and-withdrawn) rather than
deleted, so the same wrong conclusion is not re-derived.

- **Pass 2 (2026-12-24)** withdrew four of the seven S1 entries and confirmed a
  fifth as intentional. Read §7 first: its closing note names the single mistake
  that produced four of those five, and it is easy to repeat when reading a
  17,000-line file by grep.
- **Pass 3 (2026-12-25)** was the first to *run the game*. Two S1 entries (§1.1,
  §1.3) were fixed and verified in a browser, §1.3 having first been reproduced
  as a live exploit. §2.2 was corrected for the second time, in the same
  over-claiming direction as before. Two findings were added that reading could
  not have produced: §2.12 (the AI spending chain, traced end to end at the
  owner's request) and §4.6 (found in the console, not the source).
- **Pass 4 (2026-12-25)** built the harness in `tools/` and worked the two lead
  buckets (§3.9, §4.4). Of 21 leads, 13 were resolved: four confirmed dead,
  two promoted to entries of their own (§2.13 the capital garrisons, §5.5 the
  per-frame discarded passes), six withdrawn, one reframed. The pass also
  produced two findings about the code's *shape* rather than its behaviour, both
  now in `CLAUDE.md` §9: a `let` is not a window property, and the map's
  campaign state is closure-private and therefore not directly testable.
- **Pass 5 (2026-12-25)** closed both lead buckets and the last two UNVERIFIED
  entries. **Nothing in §1–§5 is marked UNVERIFIED any more**; only §6's comment
  list still is, by its own header. The eight remaining code leads produced nine
  new entries — §2.14, §2.15, §3.13, §3.14, §3.15, §4.7, §4.8, §4.9, §4.10 — and
  three more §7 rows; §3.7 and §3.8 were confirmed in place. The two non-code
  leads (iOS ITP eviction, Google tile licensing) are reclassified as accepted
  platform risks. Two leads were **overcounted** rather than wrong (five
  replenish engines are two; three population formulas are one helper plus two
  copies) and four were **understated** (the Y-sort is six sorts, not one; 15 of
  22 tech-effect types are inert, not the claimed two features; the separation
  divergence is five paths, not three). The pattern across both directions is
  the same: a lead written from one grep hit is as likely to miss scope as to
  invent it.

**Status vocabulary.** `CONFIRMED` means "the mechanism was traced in the
source" — not "observed in play". `FIXED` means the change is committed *and*
exercised in a running browser, with what was exercised stated in the entry.
`known` in `tools/scenarios.js` marks a harness check that documents an open
entry here, so a red harness run always means a regression rather than a
standing gap. Where an entry says none of these, assume it has not been run.

---

## 1. S1 — breaks play

> **Revised 2026-12-24** after a second verification pass and owner review. This
> section went from seven entries to three: three were withdrawn outright (§7),
> one was confirmed intentional (§2.11), and one was downgraded (§3.11). Read §7
> before re-deriving anything that used to be here.

### 1.1 `lastBattleResult` is decided by substring-matching DOM text
**FIXED 2026-12-25.** `line-battle.html`
Anchor: `let _battlePlayerWon = null;`

`dismissResults()` reads `#results-verdict`'s `textContent` and decides the
campaign outcome by matching `'victorious'` or `'Enemy army retreated'`. The
producers are the two literals `'You are victorious!'` and
`'Enemy army retreated!'`.

*Failure:* reword either string — a copy edit, a localisation, an added emoji
before the word — and the battle silently reports the opposite result to the
campaign. No error, no log.

*Fix shape:* set a boolean when the verdict is chosen and have `dismissResults`
read that.

**Fix applied.** `endBattle` now records its own `winner` argument into a
module-scope `_battlePlayerWon`, and `dismissResults` reads that, falling back to
the DOM read only if the flag is still `null`. *Verified in a browser* on a local
static server: with the panel copy deliberately reworded, a win still writes
`lastBattleResult = 'win'` and a loss still writes `'loss'`, across all four
verdict paths (`normal` win, `normal` loss, `rout-red`, `rout-blue`).

### 1.2 Lost cities keep paying
**FIXED 2026-12-26 (phase 3, economy).** `getEmpireStats` now excludes
`lostCitiesOnLoad`, and the growth pass in `onYearAdvance` moves lost cities to
the enemy's rate and out of the player's reported growth. Guarded by
`s1-2-lost-city-pays-nothing` and its control `s1-2-held-city-still-pays`.
*Correction:* the `lost to player` site cited below is not supporting evidence;
it is a separate defect, §2.21. Original entry, was CONFIRMED: `ancient-map.html`
Anchor: `function getEmpireStats`

The player's city list is built from natives + `capturedCities` and filtered
against `neutralCities` — but **not** against `lostCitiesOnLoad`, which is the
live array of cities lost to the enemy (pushed on city loss, on defence loss,
and on the AI capture path).

*Failure:* a native city captured by the enemy keeps contributing population,
income, arms production and city count indefinitely. Two other sites (anchors
`lost to enemy` and `lost to player`) do treat lost cities as not-owned, so this
is an inconsistency rather than a design choice.

*Fix shape:* add a `lostCitiesOnLoad` filter alongside the existing
`neutralCities` one.

### 1.3 Script injection through an imported save
**FIXED 2026-12-25 — and reproduced first.** `line-battle.html` → `ancient-map.html`
Anchors: `const newName = (document.getElementById('erase-newname')` and
`'<div class="pname '+cls+'">'+displayName+'</div>'`

Complete chain:
1. The battle's conquest panel takes **free text** for a conquered city's new
   name and its history.
2. Both are stored unescaped in `erasedCities`, a *persistent* campaign key, so
   they go into saves and into exported save files.
3. The map interpolates them into `innerHTML` at **five** sites (`pname` /
   `psub` blocks in the city popup, the dev-tool editor, and the city-attack
   panel) with no escaping — even though the map *has* an `esc()` helper
   (anchor: `function esc(s)`, with only 8 call sites, none of them these).
4. `ptlImportSave` validates only that `meta.data.playerSide` exists (anchor:
   `sanity check it's a PtL save`). Everything else in the file is trusted.

*Failure:* a shared or downloaded save file executes arbitrary script in the
game's origin as soon as the player opens the relevant city popup. Typing it
yourself is harmless; receiving it is not.

*Fix shape:* escape at the five render sites (the helper already exists), and
treat imported `erasedCities` text as untrusted on the way in.
*Reproduced.* Seeding `erasedCities` with
`{newName: '<img src=x onerror="window.__PWNED=1">Neo-Sardis'}` and loading the
map set `window.__PWNED = 1` **on page load, with no interaction at all** — the
zoom-invariant city label is rendered eagerly, so the popup never has to be
opened. The original entry understated this by describing it as popup-triggered.

**Fix applied.** Escaping at the render sites was rejected: the count was wrong
(the name reaches eight-plus interpolation sites through `cityDisplayName`, not
five), and several consumers use `textContent`, which would then display the
entities literally. Instead `<` and `>` are stripped at the single choke point
every reader passes through — the `erasedCities` parse at map init — with the
cleaned object written back to `sessionStorage` so a payload that arrived in an
imported save is not carried into the next save. The conquest write site, which
runs after that parse, is sanitized too. Without `<`, no tag can be formed, so
the whole class is closed rather than site-by-site.

*Verified in a browser:* same payload, `window.__PWNED` undefined, zero injected
`<img>` elements, the label rendering the brackets as inert text, and
`sessionStorage` holding the defanged value afterwards.

### 1.4 Loading any save costs a year, because the year latch is memory-only
**FIXED 2026-12-26 — reproduced end to end first, then re-verified after.**
`ancient-map.html`
Anchors: `var crossedTop  = nearTopAt(angle);` (was `= false;` before the
fix), `sessionStorage.setItem('orbitAngle', angle);`,
`if (window.ptlAutoSave) ptlAutoSave();   // autosave at each new-year boundary`.

The campaign clock advances the year when the orbit angle crosses the top:

```js
angle = (angle + SPEED) % 360;            // SPEED 0.4 deg/frame
sessionStorage.setItem('orbitAngle', angle);
var nearTop = Math.abs(angle - TOP_ANGLE) < CROSS_WINDOW;   // 270 +/- 0.6
if (nearTop && !crossedTop) { crossedTop = true; mapYear--; ... onYearAdvance(); }
else if (!nearTop) { crossedTop = false; }
```

`CROSS_WINDOW` is `SPEED * 1.5`, so the window (269.4, 270.6) always contains at
least one frame and `crossedTop` de-bounces the two or three that land inside.
Within one page load this is correct. **Across a reload it is not:** `angle` is
restored from `sessionStorage` (`var angle = parseFloat(sessionStorage.getItem('orbitAngle') || '0')`)
while **`crossedTop` has no storage key at all** and always initialises `false`.

That alone would be a rare edge case — roughly 1.2° of 360. It is not rare,
because of what happens on the firing frame itself:

1. The frame writes the **in-window** angle to `orbitAngle` *before* advancing.
2. `onYearAdvance()` → `showNewYearReport()`, whose **first line** is
   `ptlAutoSave()`.
3. `showNewYearReport` then **stops time** (`window.toggleTime()`), so no later
   frame ever moves the angle out of the window.

So **every autosave the game takes is written with the orbit angle parked inside
the crossing window**, and `orbitAngle` is *not* in `_PTL_SAVE_DENY` (verified:
zero matches), so it goes into the slot.

**Measured, using the game's own save/load path** (local HTTP, real
`ptlReadSave` / `ptlRestoreSnapshot`):

| step | observed |
|---|---|
| autosave written by `showNewYearReport` | `mapYear` **489**, `orbitAngle` **"270"** — inside the window; no latch key in the snapshot |
| restore that save, reload | shows **489 BCE**, correct |
| press Start Time for **300 ms** (one frame: 270 → 270.4) | **488 BCE**, and a complete `lastYearReport` for 488 |
| control: same test with `orbitAngle` 100, **2000 ms** (25.6° of orbit) | year unchanged at 490 |

*Failure:* loading a save does not restore the game that was saved. The extra
`onYearAdvance` is not a bare decrement — it runs the **whole tick**: income,
salary, the desertion check, temple construction progress, `aiYearTick` (AI
recruitment, mercenary hiring, temple building, strike and raid armies), the +1
XP bump on every formation, and an uprising roll. The player loses a year and
both sides get a free turn, the AI's included.

It also **re-poisons itself**: the second advance fires at 270.4, still inside the
window, and that frame autosaves again. Measured, a 269.6 start loses a year on
two consecutive load cycles before the angle walks out at 270.8 — so it is
self-limiting at two, not infinite, but each cycle is a full free year.

*Why S1 rather than S2.* It is silent, it fires on **every** save load rather
than in an edge case, it corrupts the campaign timeline monotonically, and it
hands the AI a complete extra turn each time. Save integrity is the one thing
`CLAUDE.md` §5 asks the map to guarantee — "the map's init must always be able to
reconstruct itself from sessionStorage alone".

*Fix shape (not applied — phase 3).* Three independent fixes, any one of which
closes it; prefer the first two together:
- **Persist the latch.** Write a `crossedYearAt` (or the boolean) alongside
  `orbitAngle` so the de-bounce survives a reload. This is the minimal change and
  the only one that also fixes a mid-window battle return.
- **Leave the angle outside the window.** After firing, advance `angle` past
  `TOP_ANGLE + CROSS_WINDOW` before `onYearAdvance()` stops time.
- **Deny `orbitAngle` from saves.** Cheapest, but it resets the clock phase on
  every load and does not help the battle-return path, which is the same reload.

Guarded by `s1-4-year-double-advance` and `s1-4-year-still-advances`.

**Fix applied — the latch is derived, not stored.** A fourth shape, not one of
the three above, and strictly better than the first: the restore now reads
`var crossedTop = nearTopAt(angle)`, where `nearTopAt` is a small helper shared
with the per-frame test so the two can never drift apart.

*Why deriving is sound.* `orbitAngle` is written **every frame, before** the
`nearTop` test, and the first in-window frame always fires. So storage can
never hold an in-window angle whose year is still owed — an in-window angle
means that crossing has already been counted, and suppressing it is correct.

*Why it beats persisting a flag.* A stored latch would only protect saves
written **after** the fix; every save already on a player's machine is parked
in-window and would still cost a year on its next load. Deriving repairs those
too, and adds no storage key, so nothing needs a `_PTL_SAVE_DENY` row or a
migration.

*Verified in a browser* on a local static server, through the game's own
`ptlReadSave` / `ptlRestoreSnapshot`:

| case | before | after |
|---|---|---|
| restore the game's own boundary autosave (`mapYear` 489, `orbitAngle` 269.7 — still written in-window, confirmed again) then run time | 489 → **488** in one frame, full report | **489 held** over 4 frames, angle walked 269.7 → 271.3 straight out of the window, no report |
| seed 269.6 (in-window) and start time | fires immediately | suppressed, year held at 490 |
| seed 268.9 (**outside** the window) and start time | fires at 269.7 | **unchanged — still fires at 269.7**, report for 489, time auto-paused |

That third row is the one that matters: a latch that suppressed everything
would also pass the first two. `s1-4-year-still-advances` is the standing guard
for it, and its `waitFor` deliberately has **no** time-based escape — a runner
starved of animation frames errors loudly rather than reporting a red FAIL for
a clock it never let run.

*Not re-run:* a full 900-frame orbit back round to the next crossing. The
latch's reset arm (`else if (!nearTop) crossedTop = false;`) is untouched by the
fix and was observed resetting inside the 268.9 trace, but the full
suppress-then-fire-again cycle was not driven end to end.

### 1.5 A doctored army record in an imported save runs as code on the map
**FIXED 2026-12-27, after being reproduced in a browser.** `ancient-map.html`
Anchor: `function loadArmyRecords(key)`

The same class as §1.3, through `armies` and `enemyArmies`. Unit counts were written
straight into marker and popup HTML, and so was `moveDestName`, so cleaning the counts
alone would have left it open. `loadArmyRecords` now cleans the whole record at the
parse: counts and formation health become numbers, and text loses `<`, `>` and `"`. It
writes back only when something changed. Guarded by `s1-5-army-records-cleaned` and a
control, `s1-5-ordinary-armies-untouched`.

### 1.6 Any other value in an imported save could do the same
**FIXED 2026-12-27, after being reproduced in a browser.** `ancient-map.html` / `index.html`
Anchor: `function ptlCleanSaveValue(v)` (one copy per file, kept identical)

After §1.5, probing other fields found the years in `lostCities` and `neutralCityYear`
reaching the city popup unescaped. Rather than chase fields one by one,
`ptlRestoreSnapshot`, the only way a save becomes a live campaign, now passes every value
through `ptlCleanSaveValue`, which strips `<` and `>` and decodes `\u003c` spellings
first. A value with none of those is returned untouched, so ordinary saves load byte for
byte.

Stripping tags does not cover a **quote** in a value placed inside an `onclick`. The one
such value found was a temple's `tid` (Burn / Convert), which ran on click; it is reduced
to letters and digits where `temples` is parsed. City names there were already escaped,
and unit types are looked up in `UNIT_STATS` first. Any new `onclick` built from saved
text needs the same care. Guarded by the five `s1-6-*` scenarios, two of them controls.

## 2. S2 — silently wrong

### 2.1 The AI's strength view diverges from the canonical metric three ways
**FIXED 2026-12-26 (phase 3, AI strength).** `updateHUD`'s helpers moved to module scope
and gained `unitStrength(s)`; the side bars, `_aiComputeBattleState` and
`_aiScanWeakSector` all use it. The two fractions now include generals, as the bars do;
`forceRatio` counts remaining soldiers but still leaves generals out. Guarded by
`s2-1-ai-strength-view` and `s2-1-greek-garrison-can-charge`. Six battles stepped frame
by frame to the first rout warning kept the AI's reading within 0.5 points of the bars.
The anchor below no longer matches. Original entry, was CONFIRMED — rewritten and MEASURED 2026-12-26 (axis 3). Was narrower than the
truth, mislocated one of its two anchors, and had the general mechanism wrong.
`line-battle.html`
Anchor: `(s.unitDmg != null ? s.unitDmg : s.dmg) || 0` (**2 matches** — one in
`_aiComputeBattleState`, one in `_aiScanWeakSector`. The earlier entry put both
in the former.)

`CLAUDE.md` §4 names Σ(`unitDmg` × hp/maxHp) over alive units as the canonical
strength metric and lists four consumers. Three agree with each other. The AI's
copy differs in **three independent ways**, and the two that matter most were
missed for three passes.

**(a) The `s.dmg` fallback is always zero — but narrow.**
`unitDmg` has exactly one writer (anchor `unitDmg: _st ? _st.dmg * _mercMul : null`)
and **`s.dmg` is never assigned anywhere in the file** — zero matches for a write
to `.dmg`. So the fallback collapses to `0` whenever `unitDmg` is null, which is
whenever `createUnit` is given no subtype or an unknown one
(anchor `const _st = (subtype && UNIT_STATS[subtype])`).

Of the six `createUnit` call sites, two pass no subtype and reach the body: both
are inside `spawnRedTroops`, which fires only under `if (!_redHasJobs)` — the AI
enqueued nothing. So this is a genuine fallback path, not the normal flow.
**In that path it is total:** every team-B unit reads 0, so `ownStrengthFrac` is
0 from the first frame and the AI believes it has already been annihilated.
(Three further call sites pass `'general'`, but those never reach the body — see
(c).)

**(b) No health weighting at all — every battle.**
`aStr += dmg` and `bStr += dmg`, with no `hp / maxHp` factor anywhere in the
loop. The rout check and `strengthScore` both multiply by `hpFrac`; `_startDmg`
correctly does not, being a full-health snapshot taken once. So the AI's fraction
is a **survivor-count ratio, not a strength ratio**: it does not move as units
are wounded, only as they die.

**(c) Generals sit in the denominator but not the numerator — every battle.**
`_aiComputeBattleState` skips `s.kind === 'general'`. `_startDmg`, which produces
`blueStartStr` / `redStartStr`, has **no kind filter** and an explicit
`GENERAL_DMG` branch. Both generals are `soldiers.push`-ed, and `_startCountdown`
is called from `_finishSpawn`, which runs only once the deferred spawn queue has
drained — so both are alive and counted in the denominator. `GENERAL_DMG` is
**20**, twice the strongest cavalry subtype (`heavyCav` 10), so the fractions
start well below 1.0 with zero casualties.

*Mechanism, corrected after measuring.* `createUnit` **delegates generals away on
its first line** — anchor `if (kind === 'general') return createGeneral(scene, x, y, team);`
— so a general never gets the `unitDmg: … : null` treatment at all. The object
`createGeneral` returns has **no `unitDmg` property and no `maxHp` property**:
absent, not null. Every formula tests `!= null` loosely, which is true of
`undefined` too, so each falls through to its `kind === 'general'` branch and the
observable effect is identical. But the *reason* all four copies carry explicit
general fallbacks is this absence, and **any new code doing `s.hp / s.maxHp`
without the `maxHp != null` guard yields `NaN` for a general** — a trap worth
knowing before touching any strength or health maths.

**Measured in a running page** (local HTTP, `line-battle.html?from=map&mapType=small&city=Sardis`,
units built with the real `createUnit` and the real `UNIT_STATS`, snapshots set
exactly as `_startCountdown` sets them; the canonical column reproduces the rout
check's own fallbacks and reads 1.0000 at full health, which validates it):

B = a `small` Persian garrison, 5 saparabara / 2 skirmisher / 1 medianCav
cavalry → army Σ dmg **28**, `redStartStr` **48** (the general's 20 is the
difference), AI numerator `bStr` **28**.

| state of the AI's army | AI reads `ownStrengthFrac` | canonical truth |
|---|---|---|
| full health, no losses | **0.5833** | 1.0000 |
| every unit at 1 hp, **none dead** | **0.5833** | 0.0041 |
| 3 of 8 units dead, the rest at full health | **0.3958** | 0.8125 |

The reading is wrong in **both** directions and never equals the truth: it
under-reads an intact army by 42%, is completely blind to an army reduced to 1 hp,
and over-panics when a few units die while the rest are healthy.

*Failure:* the charge gate is `en <= chargeEnemyMax && own >= chargeOwnMin`.
Because (c) depresses `own` and `en` alike, it helps the `en` half of the gate
and hurts the `own` half; the `own` half is the binding one. Thresholds are
doctrine- and jitter-dependent, so this is **tier- and faction-specific, not
universal** — but it is real at both ends:

- A **Greek** AI (`chargeOwnStrengthMin` 0.70) defending a small city reads
  **0.6875** at full health — measured, from a 5 hoplite / 2 toxotai / 1 hippeus
  garrison (Σ 44, `blueStartStr` 64). It **can never reach the charge branch**,
  at full health, having taken no losses at all. The same number gates team A
  through `_aiUpdateOrderForA` once `playerLostControl` latches.
- A **Persian** AI (0.50 base) clears a small city at 0.583 — but the per-battle
  jitter variants span 0.38–0.80 and `_jitterVal` clamps to 0.30–0.90, so some
  rolls are locked out the same way.

Separately, (b) means that once melee is joined the AI's self-estimate stops
tracking its condition at all, while the HUD bars and the rout check — which the
HUD's own comment says *must* match — fall continuously. The AI is the only one
of the four consumers reading a different battle.

*Note on scope.* (a) is the claim the register has carried since pass 2 and is
the least consequential of the three. (b) and (c) were found only by reading the
whole loop and tracing `blueStartStr` / `redStartStr` back to their producer, and
the general mechanism was only corrected by building the objects and looking —
`AUDIT.md` §7 again, in both of its usual forms: one grep hit on the anchor shows
the fallback and not the formula around it, and a mechanism inferred from the
constructor was wrong because the constructor is never reached.

### 2.2 An AI salary shortfall is forgiven instead of becoming arrears
**FIXED 2026-12-26 (phase 3, economy).** `advanceAiEconomy(aiState)` runs the
player's six steps under an `aiSalaryArrears` key, through the player's own
helpers, which now take an army list and side. Desertion can empty an army, so
it also reindexes `strikeArmyIdx` / `raidArmyIdx`. Guarded by `s2-2-ai-arrears` and
`s2-2-desertion-keeps-strike-army`. In a seeded 20-year run with no battles the
Greek AI is in debt from year 2 and the Persian AI from year 16; both stop
growing exactly where they did before. Original entry, was CONFIRMED, scope corrected twice (2026-12-24, 2026-12-25).** `ancient-map.html`
Anchor: `treasury = Math.max(0, treasury + eco.income - eco.salary);` (**1 match**)

> Two earlier drafts of this entry were wrong in the same direction — each
> claimed the AI was missing more than it is. The record is kept so the same
> over-claim is not made a third time. See §7's closing note.

What the AI *does* have:

- **Recurring annual salary.** `advanceAiEconomy` runs first on every year tick
  and charges `eco.salary` from `getAiEconomyStats()`, which walks every enemy
  army and sums `goldCost × (hpRem/maxHp)` per formation — the same pro-rated,
  damage-discounted basis as the player's `calcArmySalary`. The second draft's
  claim that the AI "pays once at recruitment and never again" was **false**.
- **Starvation attrition**, at the player's rate, via a full parallel
  implementation — anchor
  `ea.attritionAccum = (ea.attritionAccum || 0) + etotal * 0.25 / FULL_ORBIT_FRAMES`.
- **A one-off recruitment charge** on top — `aiTreasury -= comp.salaryCost`.

What it lacks is narrow and specific: **the shortfall is clamped away.**
`Math.max(0, treasury + income - salary)` floors the treasury at zero, so an AI
that cannot pay its army simply has the debt forgiven. The player's treasury is
allowed to go negative, and that negative balance *is* the arrears state — it
drives the six-step sequence at the `_priorArrears` anchor: a one-year grace
period, `unpaid` flags on every formation, `flaggedSalaryBill()` as the
denominator, and `applyDesertion(f)` draining `hpRem` from flagged formations
until they fall below one soldier and are pruned.

*Effect:* the AI can field an army it provably cannot afford, indefinitely, with
no consequence. Starvation remains its only ongoing drain.

*Design intent (owner, 2026-12-24):* the AI gets the player's **full**
arrears-and-desertion model. Tax-driven desertion does not apply — `AI_TAX_RATE`
is fixed at 10%, well under any desertion threshold — so this is the arrears half
only.

*Fix shape:* let `aiTreasury` go negative, mirror the six-step block with an
`aiSalaryArrears` key and `unpaid` flags on enemy formations, and generalise
`applyDesertion` / `flaggedSalaryBill` / `setUnpaidFlag` to take an army list
instead of closing over `armies`.

### 2.3 AI mercenary hiring has no budget fraction
**FIXED 2026-12-26 (phase 3, economy) to a new owner policy, not the 25% budget
suggested below** (that cap changed nothing in four paired 20-year runs):
- **Best mercenaries** — even after the 0.7 penalty, better than the AI's best
  unlocked native of the same class (hp / (1 - armor) x dmg): always bought,
  strongest first, limited only by gold and stock.
- **Comparable or worse** — never bought while the AI has arms. When its stockpile
  cannot equip even its cheapest unlocked native, bought until mercenaries draw
  50% of the total salary bill. The best ones count toward that share but are
  never blocked by it.

Guarded by the three `s2-3-mercs-*` scenarios. The measure ignores the Javelin
Skirmisher's vulnerability debuff. Original entry, was CONFIRMED, magnitude corrected 2026-12-24.** `ancient-map.html`
Anchor: `function aiHireMercenaries(aiState)`

A `while ((sub = nextPick()) !== null)` loop buys the cheapest affordable
mercenary repeatedly. The only bounds are market stock and the treasury hitting
zero — there is no budget fraction and nothing is held back. The call site runs
"before temple gifts", so mercenaries get first claim each year.

**The first draft claimed this drains the whole treasury. It does not.** The
market is rolled at `N = 5 + Math.floor(Math.random() * 11)` — 5 to 15
formations — weighted toward cheap units (weight = `1 / goldCost`), and the AI
pays `goldCost * 5` per formation. With unit costs running 1,000 to 25,000 and
the weighting favouring the low end, clearing a typical market costs roughly
75,000–110,000 gold: a slice of the treasury, not all of it.

*Effect, accurately stated:* the AI buys the **entire market every year it can
afford to**, with no discipline about reserving gold for recruitment or temples.
Market size, not judgement, is the only limiter.

*Design intent (owner, 2026-12-24):* AI mercenary access should be limited, and
spending should follow a priority chain: **salaries → arrears → temples →
recruitment → mercenaries**. §2.12 records how much of that chain exists today.

The code says so itself. The function's own banner reads "No reserved budget"
and carries a TUNING note proposing the exact fix:
`var budget = Math.floor(aiTreasury * 0.25);`.

### 2.4 The levy warning ignores the arms-threshold tech
**CONFIRMED.** `ancient-map.html`
Anchor: `var ARMS_POP_THRESHOLD = 20000;` (**1 match**)

Eleven sites read the tech-driven `fx.armsPopThreshold`; the levy-confirmation
check hard-codes 20,000 in a local.

*Failure:* a player who unlocks the arms-threshold tech gets the wrong
blacksmith warning when raising a multi-city levy — warned when the city will
stay above its real threshold, or not warned when it will drop below.

### 2.5 Co-located enemy armies fight as fresh formations and record no losses
**FIXED 2026-12-27.** The original entry (below) called this a two-line fix. It was
not: besides `aiOverrideXp` having no writer, **the map never applied the red half of
the report after a city attack at all**, won or lost, so ids alone would have changed
nothing. `attackCity` now stages each stationed army's records in `aiOverrideXp`, and
the return processing applies `_formReport.red` to them before the retreat, removing
an army with no survivors. Two traps: `applyFormationReport` sets the troop count from
the number of records, so `ensureFormationRecords` fills in missing ones at launch and
the return only touches armies whose own ids are in the report; and the attack briefing
totals count records, so the garrison gets blank ones. Reproduced on the old version,
then guarded by the five `s2-5-*` scenarios, one of them map to battle and back.

Original entry:

**CONFIRMED; producer pinpointed 2026-12-26.** `ancient-map.html` /
`line-battle.html`
Anchor: `aiOverrideXp` (**4 matches** — read and removed in the battle, listed in
`HANDOFF_KEYS`, listed in `_PTL_SAVE_DENY`; **no writer anywhere in the repo**)

Phase 2 re-derived this independently, by enumerating every `_PTL_SAVE_DENY`
entry against every `sessionStorage.setItem` in the repo: `aiOverrideXp` was the
one deny-list row nothing writes.

The producer is now located exactly. `attackCity`'s co-location scan copies
**counts only**:

```js
Object.keys(a.troops).forEach(function(sub) {
  extraTroops[sub] = (extraTroops[sub] || 0) + (a.troops[sub] || 0);
});
```

`a.xp` — the per-formation array carrying the ids — is never touched, and
`aiOverrideXp` is never written. The merge branch's own comment states what was
intended: "preserves ids so the battle report can be applied back to the
defending enemy army."

*Failure:* attack a city with an enemy army stationed on it and that army enters
the battle as id-less formations. Its casualties cannot be written back by id, so
the army survives the fight intact on the campaign map.

*Fix shape:* two lines in that same loop — accumulate `a.xp[sub]` into an
`extraXp` object and `setItem('aiOverrideXp', …)` beside the existing write. The
whole consuming half already exists and is correct.

**Related:** §2.16 is the other half of the same producer. When the target is a
*revolted* city the override is not merged at all, so the co-located army is
dropped from the battle rather than merely id-less.

### 2.6 `attackCity` can inherit a stale enemy stack
**FIXED 2026-12-27.** `attackCity` clears both override keys before staging anything.
Guarded by `s2-16-rebel-city-fights-alone`, which seeds a stale one. Original entry:

**CONFIRMED.** `ancient-map.html`
Anchor: `if (Object.keys(extraTroops).length > 0) {`

`attackCity` writes `aiOverrideTroops` only when enemy armies are co-located,
and never clears it otherwise. The road-battle launcher does clear it, with the
comment `don't let a stale city-attack override inflate the enemy` — so the
hazard was known and fixed in one path only.

The battle removes the key on consumption, which bounds the exposure to paths
that stage the key without reaching a battle. `window.attackFromArmy` is exactly
such a path: it stages handoff keys on **mode entry**, not on commit, so
entering attack mode and cancelling leaves them set.

### 2.7 ~~Every extra troop shares the last formation slot~~
**WITHDRAWN 2026-12-30.** There are never extra troops. The owner caught it with
screenshots of evenly spaced lines; see the seventh pass in §7.

### 2.8 A marching army could merge into the wrong army
**FIXED 2026-12-30, after being reproduced in a browser.** `ancient-map.html`
Anchors: `function startArmyMerge` and `a.mergeTargetUid = ensureArmyUid`

A merge order stored only the target's position in `armies`. Any `splice` (another
merge, a battle loss, a disband, desertion) shifts those positions, so the army
could arrive and join a stranger: 5 units reaching Miletus joined Smyrna. Every
merge march now follows `mergeTargetUid`, as levies already did; a march from an
older save is pinned to a uid on its first tick. If the target is gone, the army
stops where it is and stays its own army. Guarded by `s2-8-merge-right-army`,
`s2-8-merge-target-gone` and `s2-8-merge-older-save`.

**Corrected:** this entry used to say split armies carry no `uid`. True, but harmless:
every reader calls `ensureArmyUid` on the army it needs to track.

**Also fixed 2026-12-30, by owner decision:** the arriving army used to join its target
at any distance if the target had marched away. Now armies join only where they meet
(`armiesMeet`), and a merge march follows its target (`followMergeTarget`). A
target attacking a city is followed down the contested (purple) road, to just short of
the enemy gates (`contestedLeg`). Only when enemy cities cut every road between them does
the army stop, and a popup pauses the game: "Army is blocked from merging, issue new
orders." (`haltBlockedMerge`; owner's rule and wording, 2026-12-31). Armies sent to join each
other all head for the player city nearest the middle of the road between them
(`halfwayCity`, kept as `mergeRally`); whoever gets there first waits. Levies follow the
same rules. An attacker can hold just outside the city with "Wait
Here" (`doCityWait`, `attackWait`), always offered (owner, 2026-12-31). The briefing opens
again once another army has joined it. If one was already on its way when it was told to
wait and stops coming, it goes on alone; otherwise it holds until new orders. An army
outside an enemy city can be ordered to attack that city and is briefed at once. Guarded
by the `s2-8-chase-*`, `s2-8-wait-here*` and `s2-8-attack-from-gates` scenarios.

### 2.9 `burnTemple` is free, instant and unconfirmed
**FIXED 2026-12-27** by a confirmation in the temple's own row (`_burnTid`,
`templeBurnConfirm`). Burning stays free and instant once confirmed: owner's choice.
"Keep" takes the place Burn had, so a double tap is safe. Guarded by
`s2-9-burn-asks-first`. Original entry:

`ancient-map.html`
Anchor: `window.templeBurnAction`

The player-facing action calls `burnTemple(tid)` directly: no cost, no
construction time, no confirmation dialog. Compare `convertTemple`, immediately
below it, which charges 90% of a fresh build.

### 2.10 Revolted cities always defend with Persian troops
**CONFIRMED.** `ancient-map.html`
Anchor: `var _ngS = (GARRISON_BY_MAPTYPE`

The neutral-city garrison is hard-coded to `saparabara` / `skirmisher` /
`medianCav`, with a literal `{ melee:10, archer:5, cavalry:3 }` fallback — the
18 formations. A Persian player therefore assaults their own unit types when
reclaiming a revolted city. Follows from the design decision at §2.11, and is
equally intended.

### 2.11 Uprisings fire only on Persian cities — BY DESIGN
**CONFIRMED, intentional (owner, 2026-12-24).** `ancient-map.html`
Anchor: `if (factionLookup[key] !== 'P') return;`

`rollUprisings` skips every city whose **native** faction is not `'P'`, so as
Greece the mechanic benefits the player and as Persia it only costs them.

This is deliberate: Persia starts with a far larger empire, and one-sided revolt
pressure is the counterweight. **Do not "fix" this to be ownership-based.** The
related hard-coding at §2.10 — revolted cities always defend with Persian unit
types — follows from the same decision and is equally intended.

### 2.12 The AI spending priority chain is missing its arrears link
**CLOSED 2026-12-26:** the arrears link exists now (§2.2) and step 5 follows the
policy in §2.3. The order is unchanged, as the owner asked. Original entry:
**CONFIRMED 2026-12-25; scope narrowed by the owner 2026-12-25.** `ancient-map.html`
Anchor: `function aiYearTick()` (**1 match**)

Checked against the intended chain **salaries → arrears → temples → recruitment →
mercenaries**. `aiYearTick` runs, in order:

| # | Call | Chain position |
|---|---|---|
| 1 | `advanceAiEconomy()` | **salaries — correct.** Income in, pro-rated salary out, before anything else spends |
| 2 | — | **arrears — missing.** The shortfall is clamped to zero; see §2.2 |
| 3 | `aiReplenishArmies()` | topping up damaged formations, ahead of everything below |
| 4 | `aiRaiseArmies()` | recruitment |
| 5 | `aiHireMercenaries()` | mercenaries, **uncapped**; see §2.3 |
| 6 | `aiConsolidate()` / strike / raid / uprisings | free |
| 7 | `aiAllocateAndPayTempleGifts()` | **temples — last, not third** |

So two of the five links hold. Salaries genuinely come first, and recruitment
genuinely precedes mercenaries. One link is genuinely missing, and one is a
deliberate departure:

- **Arrears are absent entirely** (§2.2). This is the only part of the chain the
  owner has asked to be closed.
- **Temples are last, not third — AND THAT IS NOW THE INTENDED ORDER.** The owner
  reviewed this on 2026-12-25 and chose to keep temple building where it sits,
  as the residual claimant after recruitment and mercenaries. So the ordering
  below is recorded as built, not as a defect. Do not reorder it.

  For the record, since it shapes any future change: `aiAllocateAndPayTempleGifts`
  is now a one-line wrapper around `aiBuildTemples`, called with the comment
  "last - spends whatever aiTreasury is left". The only protection is inside
  `aiBuildTemples`: `if (aiTreasury - bd.cost < AI_TEMPLE_RESERVE) continue;` with
  `AI_TEMPLE_RESERVE = 30000`, which gates *whether a temple is started at all*.
  It protects armies from temples rather than the reverse. Should the chain ever
  be reordered, that reserve has to be re-pointed in the same change or temple
  building stalls outright.

*Fix shape:* **arrears only** (§2.2). No reordering, no change to
`AI_TEMPLE_RESERVE`. With temples confirmed as the residual claimant, the
uncapped mercenary buying at step 5 (§2.3) becomes the thing that starves them,
which makes §2.3 the companion fix rather than a chain-order change.

*Also found while tracing this:* `AI_TEMPLE_GIFT_WEIGHTS` and
`TEMPLE_GIFT_MAX_PER_YEAR`-driven AI allocation are dead — the gift-allocation body
was replaced by the `aiBuildTemples` call and the weights table is never read
(§4.2). The banner comment above it still describes the removed behaviour (§6).

---

### 2.13 The two capitals have the weakest large garrisons in the game
**FIXED 2026-12-27, at sizes the owner chose:** both capitals now hold 100 melee,
50 ranged and 30 cavalry (180), the largest garrison in the game, in both copies of
the table. The table is still keyed by `mapType`; the capital tiers just carry their
own numbers. All 180 reach the field at both cities, and a full battle was stepped by
script at each. Guarded by `s2-13-athens-garrison-deploys`,
`s2-13-persepolis-garrison-deploys` and the two `s2-13-*-attack-panel` scenarios,
which read the map's copy. Side effect: §3.26. Original entry, with the old sizes:

**CONFIRMED 2026-12-25 (pass 4, promoted from the §3.9 lead bucket).**
`ancient-map.html` + `line-battle.html`
Anchor: `greek:   { melee: 14, archer:  6, cavalry: 4 },` (**1 match per file**)

`mapType` does two unrelated jobs. It selects the procedural battle-map renderer,
and it keys the garrison table. The two capitals are given identity-based tiers
`greek` and `persian` so they get their bespoke renderers — and that silently
gives them a bespoke garrison as well:

| Tier | melee | archer | cavalry | total |
|---|---|---|---|---|
| `grand` | 22 | 9 | 6 | 37 |
| `massive` | 28 | 12 | 8 | **48** |
| `greek` → Athens | 14 | 6 | 4 | **24** |
| `persian` → Persepolis | 18 | 8 | 5 | **31** |

The tables agree between the two files, so this is not a mirror divergence — it
is what both copies say. What makes it a defect rather than a tuning choice is
what the cities would otherwise be. `popToMapType` returns `massive` above
250,000, and **Athens is 347,318 and Persepolis 536,417** — so both would be
`massive` (48) if the tier were derived from population as every other city's is.
The capital tier is an override applied for the renderer's sake, and it halves
Athens's garrison on the way past.

The consequence is pointed: these two cities **are the victory condition**
(`checkVictory` / `checkDefeat` fire on `CAPITAL[side]`), and they are the
softest large targets on the map. Athens at 24 defends barely better than a
`medium` city at 18.

No capital multiplier exists anywhere to compensate — `isCapitalTier` is read in
seven places and every one of them is tier assignment, tooltip class or icon
offset, never garrison size *(verified)*.

*Fix shape:* decouple the two jobs. Either give `greek`/`persian` garrison
entries at or above `massive`, or key the garrison table off `popToMapType(pop)`
while leaving `mapType` to choose the renderer. The second is the real fix and
touches both files, since `MAP_TROOP_COUNTS` is a mirror (`CLAUDE.md` §7).

*Not to be confused with §2.11.* The Persian-side asymmetries are a confirmed
design choice. This is not one of them: it penalises **both** capitals, and the
Greek one twice as hard.

---

### 2.14 Fifteen of the twenty-two tech-effect types are never granted — BY DESIGN
**CONFIRMED by set difference 2026-12-25; confirmed intentional by the owner
2026-12-26.** `ancient-map.html`
Anchors: `case 'armory_available':  out.armoryAvailable = true; break;`
(**1 match**) and `var TECH_TREES = {` (**1 match**)

`getTechEffects`'s switch handles **22** effect types. Extracting every
`effect:{type:…}` from the whole of `TECH_TREES` (l.11097–11191, no mutation
anywhere — *verified*) yields exactly **7**:

```
shout_unlock (12)  general_ability (12)  bar_radius_mult (12)  bar_linger_mult (12)
unit_unlock (7)    bar_wedge_deg (6)     bar_extra_count (6)
```

The other fifteen — `damage_pct`, `armor_pct`, `arms_pct`,
`arms_pop_threshold`, `armory_available`, `birth_rate_add`, `income_pct`,
`income_flat`, `speed_campaign`, `speed_melee`, `speed_archer`,
`speed_cavalry`, `speed_general`, `speed_all`, `shout_placeholder` — have **no
producer**. So the Gods grant units, abilities, shouts and general-bar geometry,
and never a stat or an economy bonus.

**The consumers are live and numerous**, which is what makes this a finding
rather than a tidy-up:

| Consumer | Field | Effect of it being permanently zero |
|---|---|---|
| `calcIncome` (anchor `Math.floor(base * (1 + fx.incomePct / 100)) + fx.incomeFlat`) | `incomePct`, `incomeFlat` | no temple ever raises income |
| `calcBirthRate` (anchor `return base + fx.birthRateAdd;`) | `birthRateAdd` | no temple ever raises births |
| `getEmpireStats` (anchor `if (pop >= fx.armsPopThreshold) {`) | `armsPct`, `armsPopThreshold` | arms output and the 20 000 blacksmith floor are fixed |
| army movement (anchor `var techMult = 1 + (fx.speedCampaign / 100);`) | `speedCampaign` | `techMult` is always exactly 1 |
| `advanceAiEconomy` (anchor `totalArmsProduction = Math.floor(totalArmsProduction * (1 + aiFx.armsPct / 100));`) | same, AI side | same |
| the empire panel's tech-bonus rows (anchor `if (fx.damagePct)     addRow(`) | 9 fields | **every one of those rows is permanently hidden** |
| the Arsenal subsystem (anchor `if (fx.armoryAvailable && !placed) {`) | `armoryAvailable` | build UI, AI build and the +50 % arms bonus are all unreachable |
| `BATTLE_TECH` in `line-battle.html` | `damagePct`, `armorPct`, `speed*` | every tech stat bonus crossing the handoff is zero |

**Owner's decision, 2026-12-26: this is BY DESIGN for now — keep it.** The Gods
contribute nothing to the economy, and the stat/economy half of the effects
object is vestigial. The owner is considering reviving some of these concepts
when the **general's circle** is reworked, so the plumbing stays.

**Severity accordingly downgraded from S2 to S4 (retained vestigial), with one
exception carved out below.** The recommendation taken: *document, do not
delete*. Deleting 15 switch cases, 9 panel rows and the effects-object fields
would be ~100 lines across two files plus the handoff bridge, and the four live
types (`bar_linger_mult`, `bar_radius_mult`, `bar_extra_count`,
`bar_wedge_deg`) are precisely the general-bar family a circle rework touches —
so `speed_general`, `armor_pct` and `damage_pct` are the plausible revivals, not
dead ends. The only cost of keeping them is a reader believing they apply, and
that is now answered in `CLAUDE.md` §3.

**Carved out, and still open: the Arsenal.** Unlike the zero-valued fields, this
is a complete user-facing subsystem behind `armoryAvailable` — a placement flow
(`Build Arsenal of <god>`), a `armoryCity_<side>` sessionStorage key listed as
persistent campaign state in `CLAUDE.md` §5, an AI build branch, an empire-panel
row, and a +50 % arms bonus in both economies. It is **economy, not general-bar**,
so a circle rework will not revive it. Left in place pending a separate call;
it costs nothing at runtime but it is the one piece that is genuinely finished
and unreachable rather than merely zeroed.

Note the shape of the evidence — this is *not* an inference from one site. Every
consumer above was located by grep and read; the producer side was enumerated
exhaustively from a table that nothing mutates.

### 2.15 An erased city shows its full pre-erasure population
**FIXED 2026-12-27.** Both sites call `getEffectiveCityPop`. Guarded by
`s2-15-razed-city-population`.

**The size on page load: FIXED 2027-01-01.** `city()` picked the size tier from the full base
population, and only the next refresh used the current one. This was not just visual: the tier
also sets the battlefield and the garrison, so on a fresh load a razed city could stage a far
bigger battle (an enslaved Gordion loaded as `massive`, and became `medium` at the next
refresh). Any city whose population had crossed a tier was affected, not only razed ones. It now
uses `getEffectiveCityPop`. A fresh campaign is unchanged: all 121 markers and tiers are
identical. Guarded by `s2-15-marker-size-on-load`. Original entry:

**CONFIRMED 2026-12-25.** `ancient-map.html`
Anchors: `var dispPop = slaved ? Math.round(pop * 0.1) : (pop + (popBonuses[name] || 0));`
(**1 match**, the city table) and
`var dispPop  = slaved ? Math.round(basePop * 0.1) : (basePop + (popBonuses[cityName] || 0));`
(**1 match**, the marker refresh)

The canonical helper is `getEffectiveCityPop` (anchor
`function getEffectiveCityPop(name) {`, **24 callers** — levies, recruitment,
replenish, the AI economy, the growth tick, `getEmpireStats`, and even the dev
city editor). It reduces a city to 10 % when

```js
var razed = slavedCities.indexOf(name) >= 0 || erasedCities.hasOwnProperty(name);
```

Two display sites hand-roll the same formula and **test `slaved` only**. Both
compute `erased` on the very next line and use it for the display name, then
drop it from the population expression.

*Consequence, and it is visible:* an **erased-and-colonized** city — whose
population the conquest panel put to the sword, with no redistribution — renders
its **full base population** in the city table and on its map marker. The marker
case is worse than a wrong number, because the icon tier is re-derived from
`dispPop` (the comment right below reads "marker size tracks the city's CURRENT
population"), so an erased city also keeps a full-size icon. Meanwhile the
empire panel, the levy system and the AI all see 10 %.

*Fix shape:* replace both expressions with a call to `getEffectiveCityPop`,
which is already in scope at both sites. Two lines.

### 2.16 `aiOverrideTroops` leaks past a neutral-city attack and inflates the next city's garrison
**FIXED 2026-12-27.** The map's return processing clears `aiOverrideTroops` and
`aiOverrideXp` with the other transient keys. A city in revolt is defended by its
rebels alone: the attack no longer stages an enemy army standing beside it, and the
briefing no longer lists one. Guarded by `s2-16-rebel-city-fights-alone`, which
replaced `s2-16-override-leak`. Original entry:

**CONFIRMED 2026-12-26 (phase 2, handoff axis), and REPRODUCED in a running
browser the same day.** `ancient-map.html` / `line-battle.html`
Harness scenario: `s2-16-override-leak` (two `known` checks — they flip to NOW
PASSING when it is fixed)
Anchors: `sessionStorage.setItem('aiOverrideTroops', JSON.stringify(extraTroops));`
(**1 match** — the only producer) and
`sessionStorage.removeItem('aiOverrideTroops'); // don't let a stale city-attack override inflate the enemy`
(**1 match** — the only launch-side clear)

`CLAUDE.md` §5 rule 1 says the consumer clears the key. For `aiOverrideTroops`
there is exactly one consumer, and it sits in the **`else`** half of a branch
that the neutral-city path never reaches.

The three parts:

1. **Producer.** `attackCity` scans `enemyArmies` for anything within 0.15° of
   the target city and writes their combined `troops` to `aiOverrideTroops`,
   then navigates immediately. It is the only writer.
2. **Consumer.** The battle's third handoff IIFE branches on **`enemyTroops`
   being present**, not on `defenseMode`:
   ```js
   let eTroopsJson = sessionStorage.getItem('enemyTroops');
   if (eTroopsJson) { /* defence: enemyTroops overrides the AI side entirely */ }
   else            { /* attack-city: garrison defaults + merge aiOverrideTroops, then removeItem */ }
   ```
   So whenever a launch stages `enemyTroops`, the merge-and-clear never runs.
3. **Missing clears.** The **road-battle** launch removes the key explicitly,
   with a comment that shows the author already hit this class of bug. The
   **city-defence** launch (which also stages `enemyTroops`) does not. Neither
   does the map's return processing, which `removeItem`s **25** keys — every
   other transient key in the protocol — but not this one or `aiOverrideXp`.

**The one path that starts the leak** is an attack on a **neutral (revolted)
city**, because that is the only *attack* launch that also stages `enemyTroops`
(the Persian-variant revolt garrison of §2.10, which is live — the branch above
is what makes it so). The AI reaches revolted cities routinely:
`aiHandleUprisings` dispatches a suppression force at `armyPower × 1.5` and
`resolveAiVsNeutral` settles it on arrival, so an enemy army sitting on or beside
a revolted city is an ordinary mid-campaign state.

*Two failures from one cause:*

- **In that battle**, the co-located enemy army is silently dropped — its troops
  were written to `aiOverrideTroops`, which nothing reads on that path. The
  player fights the revolt garrison alone.
- **In the next ordinary city attack**, the stale key is finally merged, so that
  city's garrison is inflated by the army that was standing at the revolted city
  one or more battles ago. `AI_MELEE_COUNT` / `AI_ARCHER_COUNT` /
  `AI_CAV_COUNT` are incremented from it too, so the inflation reaches the AI's
  placement and spawn counts, not just the roster.

It cannot reach a save — the key is in `_PTL_SAVE_DENY` — so the blast radius is
one session.

*Measured, not inferred.* Seeding `enemyTroops` (a revolt garrison of 16/7/4)
alongside `aiOverrideTroops` (12 immortals + 6 heavy cavalry) and loading an
attack-mode battle gives: `enemyTroops` consumed ✓, `_enemyTroops.saparabara`
= 16 ✓, `_enemyTroops.immortals` = **0** (expected 12), and
`aiOverrideTroops` **still present** in sessionStorage. Both halves of the
failure reproduce.

*Fix shape:* clear `aiOverrideTroops` and `aiOverrideXp` in the map's return
processing, alongside the other 25. That is one place rather than three launch
sites, and it is the only clear that cannot be forgotten by a future launch path.
Dropping the co-located army from the revolt battle is the separate half, and
needs a decision: merge it into the revolt garrison, or keep the revolt fight
garrison-only on purpose.

**This entry is why the axis was worth auditing.** Nothing about it is visible at
either site alone: the producer looks correct, the consumer looks correct, the
road-battle clear looks like belt-and-braces. Only enumerating all three
together shows the gap.

### 2.17 The AI's momentum is permanently zero, so its doctrine is a constant
**SUPERSEDED 2026-12-27 by an owner-designed rule.** Connecting the score as described
below was simulated and rejected: one loss made the AI defensive, and only winning a
battle could end that, so it never attacked again. Instead each AI army judges the
balance of power around it (`aiBalancePass`, anchor `var AI_CHAIN_CITIES   = 4;`):

- It compares field armies only, by the strength figure in the attack briefing, within
  a chain of 4 cities in every direction.
- At 3 to 1 against it, or worse than 2 to 1 if it lost a battle in the last year, it
  falls back one friendly city at a time along the road to its capital.
- It returns when the ratio is no longer broken **both** where it stands and at the place
  it left (`fallFrom`). Checking only where it stands made armies walk straight back.
  Reaching the capital must not clear `fallFrom`, for the same reason: that took one
  simulated case from 26 fall-backs in ten years to 4.
- Falling-back armies come first for recruits, mercenaries and healing.
- An army in the capital never falls back. Player armies within a year's march of the
  capital are attacked by the nearest free armies, unless even together they face 3 to 1.
- Cut off from the capital, an army falls back the same way toward the largest city in
  its own supply network, and stands there once it arrives (`aiLargestCityInNetwork`).
  Cities are ranked by size before recruiting: on current population an army marched back
  and forth between Miletus and Ephesus as each was drained by recruits.

`momentum` and `doctrine` are still computed and still never leave their defaults; the
rule does not use them. Guarded by the sixteen `ai-*` scenarios. Tuning: the four `AI_*`
constants at the anchor. Original entry:

**CONFIRMED 2026-12-26 (phase 2, save axis).** `ancient-map.html`
Anchors: `var result = sessionStorage.getItem('lastBattleResult');` (**1 match**)
and `aiState.momentum` (**3 matches** — one default, two writers)

A producer/consumer ordering bug, found while enumerating which `_PTL_SAVE_DENY`
keys the map reads. `lastBattleResult` is read **twice**: at l.1193 in the
battle-return processing, and again by `aiUpdateMomentum`. The first read is
followed by `removeItem` at l.1294 — both inside the map's `load` handler.
`aiUpdateMomentum` runs from `aiYearTick`, which the year tick calls long
afterwards.

So on every year tick `result` is `null`, and neither branch fires:

```js
if      (result === 'win')  aiState.momentum = Math.max(-10, aiState.momentum - 2);
else if (result === 'loss') aiState.momentum = Math.min(10,  aiState.momentum + 2);
```

Those are the **only two writers of `aiState.momentum` in the repo** — the third
occurrence is the `momentum:0` default in `loadAiState`. Momentum is therefore
permanently 0, and the thresholds are unreachable in both directions
(`AI_MOMENTUM_OFFENSIVE = 3`, `AI_MOMENTUM_DEFENSIVE = -2`). The next three
lines then pin the doctrine:

```js
if      (aiState.momentum >= AI_MOMENTUM_OFFENSIVE) aiState.doctrine = 'offensive';
else if (aiState.momentum <= AI_MOMENTUM_DEFENSIVE) aiState.doctrine = 'defensive';
else                                                 aiState.doctrine = 'consolidating';
```

`aiState.doctrine` is set to `'consolidating'` on the **first** year tick and
never changes again, overwriting the `'defensive'` default it was seeded with.

**The consequence is narrower than it first looks, and worth stating precisely.**
`aiState.doctrine` has exactly **two** consumers, and both test the same thing:

| Site | Gate | Guards |
|---|---|---|
| `aiLightReorder` | `aiState.doctrine !== 'defensive'` | `aiOrderStrikeArmy` + the cached-choke re-route |
| `aiYearTick` | `aiState.doctrine !== 'defensive'` | `aiOrderRaidArmy` + `aiOrderStrikeArmy` |

Nothing reads `'offensive'` versus `'consolidating'`, so that half of the
distinction costs nothing. What *is* lost is the defensive posture: **the AI can
never stop ordering strike and raid armies**, however badly the campaign is going
for it. A losing AI keeps pushing raids at the player's articulation points
instead of consolidating. Before the first year tick the persisted default makes
it briefly defensive; after that, never.

*Fix shape:* three options, in increasing order of change —
(a) have the battle-return block at l.1193 stash the verdict into `aiState` while
it still has it, which keeps the decision at the one place that legitimately
owns the key; (b) add the verdict to a persistent key the year tick can read;
(c) drive momentum from something the tick can already see (cities gained or
lost since the last tick), which removes the cross-page dependency entirely.
**(a) is the smallest and matches `CLAUDE.md` §5 rule 5** — keep the decision at
the producer. It needs a play-test either way, since it switches on a doctrine
branch that has effectively never run.

### 2.18 `isEngaged` means three incompatible things and ~50 readers cannot tell which
**PARTLY FIXED 2026-12-31: archers now follow move orders. The rest is CONFIRMED, measured 2026-12-26 (axis 3).** `line-battle.html`

*Fixed (owner rule: archers obey and shoot, but still flee a close enemy).* Being in
shooting range no longer blocks, cancels or finishes an archer's order. The five
move-order sites ask `_orderBusy(s)`, which is `isEngaged` for melee and cavalry and
never true for archers. `isSkirmishing` also ignored Form a Line for ranged units (it
only recognised path orders); it now waits until they reach their spot. The flag still
has three meanings and every other reader is unchanged. Guarded by the `s2-18-*`
scenarios. The two archer bullets below describe the old behaviour.

Anchors: `s.isEngaged = (_meleeEdgeDist <= _engageThreshold)` (melee),
`s.isEngaged = (nearDist <= shootRange)` (archer),
`s.isEngaged = (nearDist <= CAVALRY_RANGE)` (cavalry) — **5 writes, 3 meanings**
(the other two are the `nearest` null guards setting it false).

`CLAUDE.md` §6 records that "engagement distance is inconsistent by class — melee
uses OBB **edge** distance, cavalry and archers use raw centre distance". That is
true but understates it: the three writers do not merely measure differently, they
mean **different things**, and the ~50 read sites take the flag at face value.

| class | test | threshold | centre distance at actual contact | engaged with this much air |
|---|---|---|---|---|
| melee | OBB **edge** ≤ 0 (+ spear reach) | edge-based | — | **0 px — correct by construction** |
| cavalry | **centre** ≤ `CAVALRY_RANGE` 50 | 50 px | 21–37 px | **13–29 px** |
| archer | **centre** ≤ shoot range | 210 px bow, **420 slinger**, ×1.5 buffed → 630 | ~23–33 px | **~180–600 px** |

Measured extents, reproducing the cache at anchor `s._hw = (kd.h - 16) / 2 + 2.5`
with the real `KIND_DIMS` and `cavTriVerts`: melee `_hw` 12.5 / `_hh` 26.5 (a
block 25 px deep, 53 px wide), archer 20.5 / 12.5, cavalry 10.5 / 16, general
10 / 13. Cavalry-into-melee contact is therefore at centre 23 head-on and 37 into
the flank, against a flag that trips at 50 — **27 px of gap head-on, more than a
whole melee formation's depth**. Every pairing checked gives a positive gap
(13–29 px), so cavalry **always** engages early, never late.

The archer case is the severe one, and the comment beside it shows why it was
written that way: *"that makes them a blocker for friendly passage"*. That single
consumer wants a wide radius. The flag has about fifty others.

**No-man's land is 400 px wide** (`NO_MAN_X1` 3190 → `NO_MAN_X2` 3590).
`SLING_SHOOT_RANGE` is `ARCHER_SHOOT_RANGE * 2` = **420**. So a slinger can
satisfy `nearDist <= shootRange` **across the gap before anyone has moved** —
engaged at deployment, by construction.

*Failure:* `getMoveTarget` is **not kind-filtered** — anchor
`if (s.isEngaged) return null;`, and its own doc comment says it "returns null for
general/routing/engaged soldiers". `CLAUDE.md` §4 glosses that as implementing
"engaged melee remain engaged". It does far more than that:

- **A move order to archers is largely inoperative.** Any archer with an enemy
  inside 210 px (420 for slingers) returns null and ignores its path.
- **Move groups shed them.** Anchor `if (s.isEngaged) { _leaveMoveOrder(s, mg); continue; }`
  drops a unit out of a path group on becoming engaged; the Form-a-Line variant
  (`s._lineDone = true; s._orderOverride = 'hold'`) marks it finished without ever
  reaching its slot.
- **The AI stops counting them as available.** Six "free unit" scans skip
  `isEngaged` (anchor `if (s._moveGroup || s.isEngaged || s.isRouting) continue;`),
  so archers are never picked for flanking, screening or the blocking line, and
  cavalry becomes unavailable 13–29 px before it is actually committed.
- **Player selection excludes them** (`!s.isEngaged` in two eligibility scans).

Cavalry's own comment already names the problem and leaves it: *"Out-of-range
fraction = same OBB stop-distance vs `CAVALRY_RANGE` mismatch indicator."* The
`cdReadyNoSwing` / `cdReadyEngaged` counters in `_battleStats` exist to measure
exactly this and are wired for both melee and cavalry — the melee half of the fix
was applied and the cavalry half never was.

*Fix shape (not applied — phase 3).* The three meanings want separate fields:
an edge-based `isInContact` for the passage/move/AI-availability consumers, and
the existing wide radii kept only for the animation and friendly-blocking cases
that actually want them. Splitting the flag is a wide change across ~50 sites, so
it needs its own batch; do not narrow `CAVALRY_RANGE` or the shoot range as a
shortcut, since both are load-bearing for striking and firing.

### 2.19 Lightning damage skips the whole damage pipeline, armor included
**FIXED 2026-12-28 (kill credit); ignoring armor is intentional.** `line-battle.html`
Anchor: `function _applyBoltDamage(s, dmg, caster)` (**1 definition, 1 call site**).

**Owner decision, 2026-12-28:** lightning keeps bypassing armor and every other
modifier (consequence 1 below is a design choice, do not "fix" it), but its kills are
credited. Damage dealt, capped at the hp the target had left, now goes to the casting
general's `_formationKills`, even if that general has died since. `createGeneral` now
starts that counter at 0, so the general's melee kills, which `applyDamage` used to
skip, count too. `buildBattleBreakdown` gives them a "General" row and their own share
of the enemy's losses, so Killed still adds up. Lightning also feeds `_battleStats` `dealt` / `taken`, but not `hits`, which
would skew Hit%. Generals have no XP and troops get none for lightning, so nothing new
goes to the map. Guarded by `s2-19-lightning-credited`.

What follows is the finding as first written.

`applyDamage` is the single damage choke point and carries about twelve
modifiers before it touches `hp` — exhausted attacker, attacker health fraction,
attacker and defender XP, `defenseBuff`, `attackBuff`, shout damage buff,
`demoralize`, `fearAura`, armor (with `armorPierce`, status and stance deltas,
clamped to `[0, 0.95)`), the damage/armor tech percentages, and vulnerability —
then stamps `_lastHitTime`, credits `_formationKills`, hides rear columns, stamps
corpses, redraws spears, feeds `_battleStats`, runs the damage ticker and calls
`die`.

`_applyBoltDamage` reimplements **only the back half**. It does column
visibility, `corpseTrackVisibility`, the spear redraw, the flash, the damage
ticker and `die` — faithfully. It takes **no `attacker` argument at all**, and
applies `s.hp -= dmg` with no modifier of any kind.

Three consequences, in order of how much they matter:

1. **Armor is ignored entirely.** `BOLT_DAMAGE_BASE` is **20** at slot strength
   1.0, rolled at `BOLT_ROLL_CHANCE` 0.25 once per `BOLT_ROLL_PERIOD_MS` 1000 per
   affected enemy. Through the pipeline a hoplite (`armor` 0.60) would take 8 and
   an Alexandrian (0.75) would take 5. Through the bolt both take **20**. So
   `boltFromAbove` is **2.5× more effective against a hoplite and 4× against an
   Alexandrian** than any other damage source of the same nominal size, and
   armour tech, `Rally`, shield-wall stance and `armorPierce` all do nothing
   against it.
2. **Bolt kills credit no `_formationKills`.** With no attacker there is nothing
   to credit, so a formation that wins a fight by bolt earns no XP, and the
   results panel's "Killed" column — apportioned by `_formationKills` share, per
   `CLAUDE.md` §6 — silently under-counts that side.
3. **Invisible to `_battleStats`.** Neither `dealt` nor `taken` nor `hits` is
   touched, so the gold `#s` stats panel — the game's own balance-debugging
   instrument — cannot see bolt damage at all. Anyone tuning `boltFromAbove`
   with it is reading a panel that excludes the thing being tuned.

*Latent trap, not a live bug:* `_applyBoltDamage`'s `maxHp` fallback chain is
`melee ? MELEE_HP : cavalry ? CAVALRY_HP : ARCHER_HP` — **no `general` branch**,
unlike the four other copies. Generals carry no `maxHp` property at all (§2.1),
so a general would fall through to `ARCHER_HP` 250 against its real
`GENERAL_HP` 200. It is unreachable: the single call site filters with
`if (s.kind === 'general') continue;`, matching `CLAUDE.md` §6's "shouts never
affect generals". Do not remove that filter without adding the branch.

### 2.20 Follow-general is dead end to end: no control, no flag, no target
**CONFIRMED — MEASURED in a running battle page 2026-12-26 (axis 5). New.**
`line-battle.html`
Anchors: `function toggleFollowGeneral()` (**1 match** — its own definition and
nothing else), `document.getElementById('btn-follow-gen')` (**3 matches**, no
markup for the id), `parks below where Follow General used to be`.

The button the feature hung on was removed from the HUD. The comment above the
`#s` stats button still records it: *"parks below where Follow General used to
be"*. Nothing replaced the binding, so `toggleFollowGeneral` — which is the
only writer that can set the flag true — has **no caller anywhere in the file**.

Traced through, every consequence follows mechanically:

| | |
|---|---|
| `followingGeneral` | `let followingGeneral = false`, flipped true only inside the dead function; three other sites reset it to false. **Permanently false.** |
| `s.isFollowing` | **eight** writers. Seven assign `false`; the one that can assign true (`s.isFollowing = isNearGeneral(s)`) is inside the dead function. **Permanently false for every soldier.** |
| `getFollowTarget(s)` | `if (!s.isFollowing || _cachedGenX < -9000) return null;` — so it **always returns null**, at all **three** live call sites (one per class movement path), every frame. |
| the other two readers | `if (s.isRouting || s.isFollowing) return false;` and `if (s.kind === 'general' || s.isFollowing) return false;` — the `isFollowing` half of each is dead. |
| the `followGeneral` coach mark | its guard is `if (!btn || btn.offsetParent === null) return;` with `btn` = `#btn-follow-gen`, so **the tip can never fire**. |

*Failure:* `CLAUDE.md` §4 documents **four** movement-target sources — move order,
follow-general, formation slot, nearest enemy. Only **three** can ever produce a
target. And §5 documents **six** coach-mark ids as the only values ever written
into `ptl.seenTips`; only **five** can be. Two timers (`_scheduleFollowTip` and
`_scheduleFollowTipFallback`, 4 s and 15 s) are still armed every battle to show
a tip that returns at its first guard.

*Filed S2 rather than S4* because the dead half is not isolated: `getFollowTarget`
is still called three times per soldier per frame and the engine still consults
a target source that cannot produce one — a capability that never applies, which
is what S2 is for. The handler body itself is intact, so restoring the feature
is a binding, not a rewrite.

*Measured, not just grepped.* `s-follow-general-dead` loads a real battle page
and finds `document.getElementById('btn-follow-gen')` **null** while
`toggleFollowGeneral` and `getFollowTarget` are both still `function` and
`followingGeneral` is `false`. Its first check is tagged `known`, so restoring
the button reports NOW FIXED.

### 2.21 The AI may build temples in cities the player has captured
**FIXED 2026-12-26 (phase 3, city ownership), at the owner's direction.** Reproduced
first: an AI with gold built two temples each in Memphis, Zariaspa and Sais, all held
by the player. The list now comes from `aiOwnedCities()`, shared with §2.22: natives the
player has not captured, plus cities the AI has taken, minus any in revolt. So the AI
may also build in a city it has captured. Guarded by `s2-21-no-temples-in-lost-natives`.
Original entry: `ancient-map.html`
Anchor: `function aiOwnedCitiesWithSlot()` (**1 match**)

The list starts from the AI's native cities and drops `lostCitiesOnLoad` under the
comment "lost to player" — but that array holds cities the *player* lost. Nothing
drops `capturedCities`, so an AI native the player has taken stays eligible.
*Fix shape:* filter `capturedCities` instead. Reproduce first.

### 2.22 A city the AI captures pays nobody
**FIXED 2026-12-26 (phase 3, city ownership and rebel cities).** Owner decision: a
captured city pays the AI, and a neutral city pays neither side. `getAiEconomyStats` reads
`aiOwnedCities()`. Guarded by `s2-22-captured-city-pays-ai` and
`s2-22-neutral-city-pays-nobody`. Recruiting followed, also an owner decision:
`aiRaiseArmies` uses the same list, so the AI raises troops in every city it holds and in
none that is in revolt. Measured before the fix: 979 formations raised in a rebel Memphis
of 2.7 million people. Guarded by `s2-22-ai-recruits-in-captured-city` and
`s2-22-ai-never-recruits-in-revolt`. Original entry: `ancient-map.html`
Anchor: `function getAiEconomyStats()` (**1 match**)

`getAiEconomyStats` and `aiRaiseArmies` walk only the AI's *native* cities, so a
city taken from the player yields the AI no gold, arms or recruits. Before §1.2 it
kept paying the player; now it pays no one. Counting it would strengthen the AI.

### 2.23 A captured city that rebels cannot be retaken
**FIXED 2026-12-26 (phase 3, rebel cities).** The capture block now asks
`stillHeldCapture()`, which is false for a city in revolt or lost. There was a second
route: a Greek AI can take a rebel city, and `resolveAiVsNeutral` left it in
`capturedCities` as well as `lostCities`, so it could not be won back and was handed back
to the player on the next load. That path now drops it, like the other two ways to lose a
city. Guarded by the four `s2-23-*` scenarios. Original entry: `ancient-map.html`
Anchor: `!stillHeldCapture(attackedCity)` (**1 match**)

`rollUprisings` adds a city to `neutralCities` but leaves it in `capturedCities`. The
capture block runs only for a city *not* in `capturedCities`, so winning the battle to
retake it is skipped whole: no capture, no conquest choice, and it stays in revolt.
Measured by loading the map with a win recorded at Thebes: with Thebes in both lists it
is still neutral afterwards; with Thebes only in `neutralCities` it is captured. Only
Persian-held cities rise, so this affects a Persian player.
*Fix shape:* drop the city from `capturedCities` when it rises, or let the capture block
accept a city that is neutral.


### 2.24 To revisit: the AI's orders during combat, archers first
**FIXED: archers 2026-12-31, guards and blocks 2027-01-01 (owner choices).**
`line-battle.html`. Anchors: `function _aiManageArchers`, `_aiAssignMoveGroup(`, `function _aiManageBlockingLine`, `skirmishB`,
`_aiState.rangedReformBehind`

The owner wants to come back to how the AI orders its troops in battle. The known gap
was archers. Every move order the AI gives (flanks, cavalry intercept, general screen,
breach, melee concentration, blocking line) picks only cavalry or melee. Archers got
army-wide behaviour only: the global order, the skirmish stance, and one "fall back
behind the melee line" switch after losing a ranged duel. They were never sent to a
place, spread out, or pulled away from one threat.

The player's archers have obeyed orders under fire since §2.18 was fixed, so the player
can now reposition mid-fight and the AI could not.

**Measured** in scripted 150 s attacks on a `large` city, both AI sides: the archers were
already useful (an enemy in range 53-85% of the time) and rarely died. The weak spot was
the Greek AI's bowmen (210 px) against Persian slingers (420 px).

**Now:** `_aiManageArchers` runs last in `tickEnemyAI` and gives each archer one of two orders.
*Dodge*: player cavalry within 260 px sends it behind the nearest infantry. *Close in*: if an
enemy archer can hit it and it can hit nobody, it walks up until it can shoot back, unless
that spot is beside player infantry or cavalry. Dodge wins; both end when the reason does
or the AI falls back. An AI that has lost the ranged duel (`rangedReformBehind`) dodges but
does not close in.

**Tried and rejected:** moving to support a distant fight (no change), and backing out of the
enemy's range (they stop dealing damage). An order counts as done about 60 px short of its
point, which left bowmen just out of range, so `_aiOrderArcher` aims past the spot.
Guarded by `s2-24-close-in`, `s2-24-dodge` and `s2-24-dodge-after-duel`.

**Melee and cavalry, measured 2027-01-01** the same way. The AI general patrols 55 px behind his
own line, so any ordinary clash counted as "general in danger": up to four cavalry stood guard
nearly all battle (the whole wing of a basic Greek garrison), and infantry kept being called
off to form blocks, over half of which never fought.

**Now:** `_aiPastOwnLine` decides what threatens the rear. Only player melee or cavalry level with
or past the AI melee line (its mean x) bring out guards, and only such cavalry bring out a block.
Guards charge when they arrive instead of standing (`holdAtEnd = false`) and **stay on the charge**
afterwards, like a finished flank. Sending them back to the army's order after each alarm was tried
and cost a third of their damage on a wing attack.

Evenly matched Persian army (42 units against 44, general included) against the Greek AI, 150 s,
same random seeds before and after:

| Attack (battles each) | Player strength left | AI strength left | AI cavalry damage |
|---|---|---|---|
| Head-on (3) | 53% -> 39% | 80% -> 80% | 410 -> 1,680 |
| Massed on one wing (6) | 53% -> 52% | 71% -> 66% | 1,620 -> 2,190 |
| Cavalry raid on the general (2) | 51% -> 46% | 73% -> 76% | 1,630 -> 2,130 |

The general died in both raids before and in one of two after. Persian AI, head-on (2): player
39% -> 44%, AI 72% -> 70%, too few battles to call a change.

Then 10 head-on attacks as each faction, two per city size, with the player outnumbering the
garrison (14 against 8 up to 240 against 180, generals not counted). Player / AI strength left:

| City | As Persia | As Greece |
|---|---|---|
| small | 69/70 -> 64/70 | 82/26 -> 85/21 |
| medium | 64/67 -> 61/59 | 75/37 -> 78/36 |
| large | 72/61 -> 64/64 | 83/31 -> 81/39 |
| massive | 69/58 -> 63/64 | 84/32 -> 83/32 |
| capital | 73/67 -> 73/68 | 81/42 -> 81/43 |

So head-on attacks as Persia got clearly harder when the sides are even and about 6 points harder
when the player outnumbers a garrison below capital size; capitals, and attacks as Greece, did not
change. Wing attacks cost the AI slightly more than before. A scripted army needs its lines drawn:
the default line is too short for a big army and silently leaves units out.
Guarded by `s2-24-no-false-guard` and `s2-24-guards-attack`.

**Left alone:** breach and melee concentration already work (most such orders reach a fight in
1-2 s). Persian cavalry does well without flank orders; making its heavy cavalry flank made the
AI weaker. **Known, not fixed:** flank riders can aim about 550 px short of the player's line
(the path is clamped to the player's half); fixing it gave mixed results. The Greek one-time
cavalry intercept can ride to an empty spot.

## 3. S3 — fragile

### 3.1 The defence-win blue report is nested inside the enemy-index guard
**CONFIRMED structurally; NOT REACHABLE as written.** `ancient-map.html`
Anchor: `if (_formReport && _formReport.blue && _defPlayerArmyIdx >= 0`

The player's own casualties are applied inside
`if (_defAttackingEnemyIdx >= 0 && _defAttackingEnemyIdx < enemyArmies.length)`
— a condition about the *enemy's* array index. Both defence launch sites always
write a valid index, and no AI tick runs between the launch and the return
block, so no trigger was found. Recorded because the nesting makes the player's
losses depend on an unrelated invariant: any future reordering of init, or any
new defence entry point that omits the index, drops the player's casualties
silently.

### 3.2 Four copies of the strength formula, one of them wrong
**PARTLY FIXED 2026-12-26 with §2.1.** The bars and the AI share `unitStrength(s)`. The rout
check and `_startDmg` keep their own copies, which agree with it. Original entry, was
CONFIRMED: `line-battle.html`
Anchors: `function unitDmgRating(s)`, `function _startDmg(s)`,
`(s.unitDmg != null ? s.unitDmg : s.dmg) || 0`, and the rout check

See §2.1 for the live defect. The structural point stands on its own: the
canonical metric is reimplemented four times with no shared helper, and the
copies have already drifted once.

### 3.3 Starting treasury and arms are magic numbers copied 20+ times
**CONFIRMED as a maintenance hazard; not a live bug.** `ancient-map.html`
Anchors: `getItem('treasury') || '100000'`, `getItem('treasury') || '0'`,
`getItem('advancedArms') || '30000'`, `getItem('advancedArms') || '0'`

`treasury` is read with **three** different fallbacks — `'100000'` at 13 sites,
`'0'` at 4 (the temple/god spending block), against a seed of `'350000'` for
Greece / `'100000'` for Persia. `advancedArms` is read with `'30000'` at 10
sites and `'0'` at 3, against a `'30000'` seed.

Init seeds both keys, so the fallbacks never fire in a normal game and the
divergence is latent. The real cost is editing: changing starting gold means
finding fourteen literals, and a reader cannot tell which fallback is
authoritative.

### 3.4 Four graphics objects are cleared but never destroyed on reset
**CONFIRMED.** `line-battle.html`
Anchor: `noMansLandGraphics = null;` (**3 matches** — the declaration, the leak,
and the correct teardown)

`clearDrawing`'s reset branch nulls `aggrOutlineGraphics`,
`collisionBoxGraphics`, `_debugGraphics` (each `.clear()`ed but not
`.destroy()`ed) and `noMansLandGraphics` (not even cleared). The proper teardown
60 lines later does
`{ clear(); destroy(); = null; }`. This is also the **third** place every
per-battle global must be reset, which is the more dangerous half: a new global
added to the other two and missed here survives into the next battle.

### 3.5 The battle layer has no HTML-escaping helper
**FIXED 2026-12-27.** `esc()` added (it escapes double quotes too) and used where a unit
count, unit name or tech name reaches HTML; the other panels write only constants and
formatted numbers. It was reachable: a unit count from a save ran as code in the troop
selector. Guarded by `s3-5-battle-text-escaped`. See §1.5 and §1.6 for the map. Original entry:

**CONFIRMED.** `line-battle.html`
Check: `grep -cE 'function esc\(|escapeHtml' line-battle.html` → **0**

The map has `esc()`; the battle has nothing. Every panel the battle builds —
including `renderBattleBreakdown` and the conquest panels — concatenates strings
into `innerHTML`. See §1.3 for the reachable consequence.

### 3.6 `samplePath` aliases one object across the whole result
**CONFIRMED; narrow.** `line-battle.html`
Anchor: `Array(n).fill({x:pts[0].x`

On a degenerate path (total length 0, i.e. every input point identical) all `n`
returned elements are the *same* object. Any consumer that mutates a sampled
point mutates all of them. Only reachable on a zero-length path.

### 3.7 The general's deployment preview box has its dimensions transposed
**CONFIRMED 2026-12-25.** `line-battle.html`
Anchor: `const r=gameScene.add.rectangle(sp.x,sp.y,w,h,0xc9a84c,0.35);`
(**1 match**)

The melee and archer previews pass `(h, w)`, under a comment that explains
exactly why: "Formation faces +X: depth (h) runs horizontally, width (w) runs
vertically. Phaser rectangle(cx, cy, width, height) — so pass h first, then w."
The general's preview, 40 lines below, passes `(w, h)` with no comment.

`KIND_DIMS.general` is `{ w: 20, h: 26 }`, so the box is drawn 20 wide × 26 tall
where the file's own convention makes it 26 × 20. `revealLines` is a red herring
— its signature is `(positions, color, borderColor, w, h, shape)` and all three
call sites pass `.w, .h`, correctly.

*Scope:* one small box, one unit, a 6 px transposition. Recorded for accuracy,
not urgency; the fix is swapping two identifiers at one call site.

### 3.8 Five separation paths with three different skip-rule sets
**CONFIRMED and undercounted 2026-12-25.** `line-battle.html`
Anchor: `getBoxExtent(s, ` (**6 matches** — one definition, five push sites)

The lead said three implementations. Every push is computed the same way —
`getBoxExtent(s, n) + getBoxExtent(o, -n)` — but **eligibility is decided five
times, three of them differently**:

| Site | Skip rules | Strength |
|---|---|---|
| Passive separation pass (update loop) | `isSkirmishing`, `meleeIsFighting`, `isPassingThrough`, `_sameMoveGroup`, general-vs-melee, friendly-engaged-blocker, "enemy non-melee never pushes friendly melee" | pair friction 0.45 (melee pairs) / 0.18, full force under the overlap threshold; 0.90 overlap allowance for same-kind cavalry/general |
| `moveUnit` ally repulsion | **a different set**: archer↔melee pass both ways, cavalry pushed only by cavalry, general blocked only by melee. Consults **none** of `isSkirmishing` / `meleeIsFighting` / `isPassingThrough` / `_sameMoveGroup` | `cavScale` 0.2 for any cavalry/general pair, else 1.0 |
| `moveUnit` general-vs-enemy-melee | none — the loop is already filtered to enemy melee | full |
| `moveUnit` enemy formation repulsion | gated on `ed > attackRange` | ×3.0 |
| Hard position corrections (melee, general) | a third set: the general's is `a.team === s.team && !meleeIsFighting(a)` | absolute, applied after the field clamp |

So the passive pass and `moveUnit` disagree about who may walk through whom, and
a unit's effective collision rules depend on which of the two last touched it in
the frame.

**The concrete consequence** found while tracing this: `isPassingThrough`
requires `mg.path`:

```js
return !!(mg && mg.path && mg.path.length && (s._movePathIdx || 0) < mg.path.length && ...);
```

A **slot group** — Form-a-Line, and the AI's blocking line — has `mg.slots` and
no `mg.path`, so its units never count as passing through and are walled off by
non-fighting friendly melee that a path group would slip past. `CLAUDE.md` §4
states that every move-group consumer must handle both shapes; this is one that
silently does not.

*Fix shape:* unify the eligibility test into one predicate both callers use, and
make `isPassingThrough` accept a slot group that has not yet reached its slot.
Neither is a safe drive-by — this governs whether lines merge, and the comments
record several tunings already made to it.

### 3.9 Correctness notes from the read-through

**Pass 4 (2026-12-25) worked this bucket.** Each lead below is now either
resolved into its own entry, withdrawn to §7, or still open. The pass bore out
the one-in-five estimate almost exactly: of the fourteen leads originally here,
**five did not survive**.

**Resolved out of this bucket:**

| Lead | Verdict |
|---|---|
| Capital-tier garrisons are smaller than `massive` | **Promoted to §2.13** — mechanism found, and it is worse than recorded |
| `index.html` contains a literal U+2212 minus sign | **Promoted to §4.6** — found in the console, not the source |
| The map tutorial binds via `onclick` attribute strings | Still open, but it is already a standing instruction in `CLAUDE.md` §7, not a finding to re-derive |

**Withdrawn — see §7 for the reasoning:** `safePos`'s worst case is unbounded;
mercenaries can be healed above their cap; `gameEndedOutcome` is written into
save snapshots.

**Pass 5 (2026-12-25) closed this bucket.** Every code lead that was left has a
verdict; only the two platform risks remain, and neither is a code defect.

| Lead | Verdict |
|---|---|
| Pass-2 Y-sort assumes world axes | **Promoted to §3.13**, and much broader than stated — the whole pairing model is world-Y-ordered in six places, while the correct lateral axis is computed, kept in sync, and used only by the debug overlay |
| `VARIANT_VISUAL` diverges from `hasBowSub` / `hasJavelinSub` | **Promoted to §4.10** — real, cosmetic only: the chariot and the elephant are the two units that shoot while engaged and the two with no weapon props |
| Three disagreeing population formulas | **Promoted to §2.15**, count corrected — one canonical helper with 24 callers plus **two** hand-rolled copies that omit the erase case. The dev editor, probably the lead's third, uses the helper |
| Five replenish implementations, one dead | **Promoted to §3.14**, count corrected to **two** — `replenishOneFormation` / `replenishAllDamaged` are wrappers over `partialReplenish`; the fifth was the dead `conqueredCityRep*` path at §4.1 |
| `getTechEffects` relies on a hoisting guard | **CONFIRMED and benign.** The guard is real and necessary: `TEMPLES`, `TECH_TREES` and `templeList` are `var`-initialised *after* the function, so an early caller gets `undefined` and the three `typeof` tests return safe defaults. A *second*, unrelated guard — `typeof getTechEffects === 'function'` at the mercenary market — is dead, since function declarations hoist within the same scope; filed in §6 |
| 14 effect types supported, 6 reachable; `demoralize` and the Arsenal unreachable | **Promoted to §2.14 and §4.7**, and the counts were understated: **22** types are handled and only **7** are granted. `demoralize` and the Arsenal are both confirmed unreachable, and thirteen more types join them |

**Remaining — accepted platform risks, not defects, and not further verifiable
from the source:**

- iOS Safari ITP can evict `localStorage` after 7 days, taking saves with it.
  **The game already mitigates this** — corrected 2026-12-26; the earlier note
  here claimed no mitigation exists, and that was wrong. `ancient-map.html`
  detects a coarse pointer and reveals `#sp-mobile-note` in the save panel
  ("Saved games **may be deleted** automatically **unless you protect them**"),
  with a Learn More overlay titled "Protecting Your Saves" that names Safari on
  iPhone and iPad, and recommends Export (the file lands in the Files app, where
  the browser cannot auto-delete it) and Add to Home Screen. Accepted platform
  risk, already addressed in the UI. See §7.
- Google satellite tiles are scraped with no API key and the attribution control
  hidden by CSS. A licensing exposure for the owner to weigh, with no technical
  remedy short of changing tile providers.

---

### 3.10 `ptlImportSave`'s name clamp diverges between the two copies
**FIXED 2026-12-27.** `index.html` clamps too. Guarded by `s3-10-import-name-clamped`.
Original entry:

**CONFIRMED.** `ancient-map.html` / `index.html`
Anchor: `enforce the 20-char save-name limit on imports` (map only)

The map's copy clamps `meta.name` to 20 characters. `index.html`'s deliberate
mirror has no clamp. `CLAUDE.md` §5 requires the slot key format and meta shape
to stay identical in both files; this is the one place they have already
drifted.

### 3.11 A null-id formation would be immortal, if one ever existed
**CONFIRMED mechanism, DOWNGRADED from S1 on 2026-12-24.** `ancient-map.html`
Anchor: `return !e.id || !deadIds[e.id];` (**2 matches** — both copies of the
casualty filter)

The filter keeps a formation when `!e.id` is true, so a null-id entry survives
every battle report, and `byId[e.id] = e` would collapse all such entries onto
the key `"null"`. That much is real.

**What the first draft got wrong** was the claim that every player-formed
detachment is immortal. `splitArmyTroops` moves *real* entries out of the source
army with `srcArr.splice(...)`; its `while (moved.length < nMove) moved.push({ id:null, ... })`
padding only fires when `troops[sub]` exceeds `xp[sub].length` — a desync between
the count and the array. `applyFormationReport` keeps the two in step
(`army.troops[sub] = army.xp[sub].length`), so no reachable producer was found.

*Why it stays on the list:* it is a latent trap, not a live bug. Any future path
that increments `troops` without pushing to `xp` mints an immortal formation
silently, and the filter will not complain. Making a missing id dead-eligible
costs one clause.

### 3.12 `paMoving` is dead, so the player cannot initiate contact with a halted army
**FIXED 2027-01-02.** `ancient-map.html`

Marching into an enemy army that has stopped on a road now starts a road battle. `checkArmyContact`
asks `marchesAt(pa, ea)`: the player army is moving and its next road point lies toward the enemy.
Marching away does not count, so a beaten army can leave the field. Nothing changes on top of a city.

*Not rare, as this entry assumed.* In five simulated 20-year campaigns as Greece, Persian armies parked at
road junctions in every one: 9-22% of Persian army time, some in one place for over 10 years, up to
about 150 units. None in two campaigns as Persia. The simulated player did nothing and battles were skipped.
Most had been sent to "the front"; whether a junction should count as the front is not settled.

*Verified* by the `s3-12-*` scenarios; the previous version fails all three checks of the first. Also by a full
trip to the battle page and back, won and lost, with the result set by script. Not played by hand.

The original entry follows. `startArmyMove` and the `moveAction` path are still dead code for the player.

**CONFIRMED, severely narrowed on 2026-12-24.**
Anchors: `paMoving` (**2 matches**) and `function startArmyMove(armyIdx`
(**1 match** — definition, no callers)

`checkArmyContact` computes `paMoving = !!(pa.moveAction && pa.movePath)`, and
nothing ever sets `moveAction` on a player army — the only entry point that
would, `startArmyMove`, has no callers. So `paMoving` is permanently false.

**The first draft concluded road battles never fire for the player. That is
wrong**, and the gate is why:

```js
if (!paMoving && !eaMoving) continue;   // at least one must be marching
```

Either side marching satisfies it, and the proximity test that follows is on
positions, not on who is moving. Since AI armies are almost always under a move
order, marching into one triggers contact normally — as it does in play.

*What actually remains:* the single case of a player army marching into a
**genuinely halted** enemy army, which cannot trigger. Plus `startArmyMove` and
the whole `moveAction` / `moveSegIdx` / `moveFrac` movement path as dead code on
the player side.

---

### 3.13 Melee pairing ranks by world Y while the correct lateral axis is maintained and never used
**FIXED 2027-01-01 (pairing order); the Pass 2 overflow clause is measured and left alone.** `line-battle.html`

All six sorts now rank along the line itself, through `_alongLine(units)`. The axis is at right angles
to the units' average facing: a drawn line's `_lockedFacingAngle`, or for units outside a line the
direction to their nearest enemy. Team B's facing is reversed so that both sides rank the same way.

*Measured first.* The harm was real but narrow. With 10 hoplites against 10 sparabara for 60 s, tidy
lines paired perfectly up to 85 degrees from the usual left-to-right layout. Lines meeting straight up
or down the field did not:

| Lines meet | Crossing paths | Time fighting | Enemy health left |
|---|---|---|---|
| Left to right, before and after | 0% | 91% | 8% |
| Straight up and down, before (3 runs) | 44-47% | 62-69% | 31-34% |
| Straight up and down, after (3 runs) | 0% | 91% | 7% |

*Side effect, accepted by the owner:* attacking the end of the AI's line from above is weaker, because
that line recovers better. Over 9 trial battles as Greece the player kept 86% (was 90%) and the AI 43%
(was 36%). A narrower version, used only when two lines face each other, left the AI at 38%; the owner
chose the full fix. As Persia the same attack (4 battles) and frontal attacks (3 battles) did not change.

*Verified* by `s3-13-pairing-any-angle`, which fails 3 of its 7 checks on the previous version, and by
scripted battles. Not played by hand. One city size and basic troops only.

**Pass 2 overflow clause: MEASURED 2027-01-01, left alone.** Crowding is real but neither trial fix made
battles go better overall. Scripted head-on attacks on medium, large and massive cities against the real
AI, infantry about 2 to 1 in the player's favour, 120 s, basic troops:

- *How common:* about 53% of Greek and 41% of Persian melee units not yet fighting shared a target with at
  least three others. The worst moment was usually 10-15 units on one enemy, and 33 at a massive city.
- *The clause is only part of the cause.* Units also crowd when it never runs, because with every enemy
  melee unit already targeted each spare unit takes its own nearest enemy.
- *Why it does little harm:* `findUncrowdedTarget` already redirects a unit to a less crowded enemy nearby.

| Version | As Greece: AI infantry health left (6 battles) | As Persia: player infantry health left (4 battles, medium and large) |
|---|---|---|
| Today | 16% | 8% |
| Overflow clause only: extras take their nearest enemy, claimed enemies leave the list | 19% | 10% |
| Spare units spread evenly (distance + 150 per unit already on that target) | 23% | 15% |

The player kept about 90% as Greece in every version, and the AI about 95% as Persia. Single battles
varied by up to 19 points, so the gaps are weak evidence. Not tested: capitals, advanced troops, cavalry
support, or a player who does anything but charge.

The original entry follows.

**CONFIRMED 2026-12-25.** `line-battle.html`
Anchors: `a.container.y - b.container.y` (**6 matches** — the whole pairing
model) and `chain._latX = -Math.sin(fa); chain._latY = Math.cos(fa);`
(**1 match**)

The chain-to-chain melee pairing ranks both sides along **world Y** in six
places: Pass 1's `sf`/`se` (under the comment "Within each assignment,
rank-pair by ascending Y"), Pass 2's synthetic chain and its unmatched-enemy
list, and the `_sf`/`_se` fallback.

Three lines above that fallback, the same function computes the chain's real
axes from its locked facing:

```js
const fa = chain._lockedFacingAngle ?? (chain[0]?.team === 'A' ? 0 : Math.PI);
chain._fwdX = Math.cos(fa); chain._fwdY = Math.sin(fa);
chain._latX = -Math.sin(fa); chain._latY = Math.cos(fa);
```

`_latX`/`_latY` is the lateral axis — exactly the quantity a rank-pairing should
project onto. It is written in **three** places and kept in step as the chain
rotates (`_aiFaceChain` updates it at `CHAIN_FACE_RATE`), and its **only**
consumer is the debug overlay, which draws it as a line. The pairing next door
ignores it.

*Why it mostly works:* a team-A chain at facing 0 has `_lat = (0, 1)`, so the
lateral projection **is** world Y. The canonical geometry — city on the right,
lines drawn roughly vertically — keeps most chains near that. A chain rotated
toward 90° has `_lat ≈ (-1, 0)`, so the correct order is along world −X and the
Y-sort degenerates to near-arbitrary: units at nearly equal Y sort by
floating-point noise, and the rank-pairing scrambles.

*Second defect in the same block, found while tracing it:* Pass 2 assigns
`eSorted[Math.min(i, eSorted.length - 1)]`, so every surplus friendly beyond the
unmatched-enemy count piles onto the **same last enemy**; and `unmatchedMelee` is
snapshotted once before the chain loop, so later chains re-target enemies that
earlier chains already claimed, despite `targeted.add(t)`.

*Fix shape:* project onto the chain axis —
`(a.container.x*latX + a.container.y*latY) - (b.container.x*latX + b.container.y*latY)`
— at all six sites. Two of them already have the axis in scope. **Do not fix the
Pass 2 overflow clause in the same change**; it alters melee concentration and
needs its own play-test.

### 3.14 The AI's replenish is a separate engine with four behavioural differences
**CONFIRMED, and the lead's count corrected, 2026-12-25.** `ancient-map.html`
Anchors: `function partialReplenish(armyIdx, targets) {` (**1 match**) and
`function aiReplenishArmies() {` (**1 match**)

The lead claimed "five replenish implementations, one of them dead". There are
**two** engines. `replenishOneFormation` and `replenishAllDamaged` are
three-line wrappers that both call `partialReplenish`; the fifth was the dead
`conqueredCityRep*` consumption, already recorded at §4.1.

The two real engines differ in kind, not in detail:

| | player `partialReplenish` | AI `aiReplenishArmies` |
|---|---|---|
| Affordability | computes a `fraction` and **partially** refills | **all-or-nothing**: `return`s the whole army if it cannot pay in full |
| Pop protection | clamps spend to `cityPop` | hard `AI_POP_FLOOR` guard |
| Cost loop | per `xp` entry, `hpLost / maxHp` | per subtype, `hpLost / (maxHp * troops[sub])` then `* troops[sub]` |
| Restore loop | the entries it priced | **`Object.keys(a.xp)`** — every subtype, priced or not |

That last row is the one that matters. The AI prices from
`Object.keys(a.troops)` and heals from `Object.keys(a.xp)`. Any subtype present
in `xp` but absent from `troops` is **healed for free** — which is the same
`troops`/`xp` desync that §3.11 records as a latent trap, now with a second
consumer. No reachable producer of the desync was found (see §3.11), so this is
latent rather than live.

The player-versus-AI asymmetry is a separate question and overlaps §2.2: the AI
repairs at full or not at all and pays no arrears, the player repairs
proportionally to what they can afford.

### 3.15 The AI's per-class troop summation is written twice, and the two feed different consumers
**CONFIRMED 2026-12-25.** `line-battle.html`
Anchors: `function getAIFormations()` (**1 match**) and
`function startDrawTimer()` (**1 match**)

The same eight-line block — sum `window._enemyTroops` into melee/archer/cavalry
by `UNIT_STATS[sub].class`, then fall back to `AI_*_COUNT` if the total is zero
— appears in both functions, 85 lines apart and identical but for variable
names. `startDrawTimer` **calls `getAIFormations()` on its sixth line**, so the
first copy has already run before the second one repeats it.

The duplication is not cosmetic, because the two copies feed different things:

- copy 1 → `generateAIPlacement(...)`, i.e. the **stroke geometry**;
- copy 2 → `gameScene._aiCounts`, which `commitBattle` uses to decide **how many
  troops to spawn**.

They agree today only because the code is identical. The comment immediately
below copy 2 records what happens when placement and count disagree: the reveal
"under-drew the reveal to well under half the army — even though the actual
spawn placed it all".

This is the fourth member of the family `CLAUDE.md` §6 already names (the
two-pass troop allocation, three copies) and should be fixed the same way: have
`getAIFormations` return `{ placement, counts }` and let `startDrawTimer` use
both.

### 3.16 `meta.v` is stamped on every save and read by nothing
**CONFIRMED 2026-12-26.** `ancient-map.html` / `index.html`
Anchor: `if (!meta.v) meta.v = 1;` (**1 match** in the map; `if(!m.v)m.v=1;` in
`index.html`)

Both copies of the engine write `v:1` and both back-fill it on import. **No code
anywhere reads it.** The slot format therefore has a version field but no version
gate: a future schema change has nothing to branch on, and an old save will be
restored into a new reader as if it were current.

That is not hypothetical here — `lostCities` has *already* had a schema change
(array → object, `CLAUDE.md` §5), and it is handled by sniffing the value's shape
at five call sites rather than by the version field that exists for the purpose.

*Fix shape:* either read it (`if (meta.v > CURRENT) refuse; if (meta.v < CURRENT)
migrate`) or drop it. Leaving it stamped-but-unread is the worst of the three,
because it reads like a guarantee.

### 3.17 A failed autosave is silent
**FIXED 2027-01-01** (confirmed 2026-12-26). `ancient-map.html`
Anchor: `ptlAutoSaveWarning`

**Now:** `ptlAutoSave` checks the result and sets `window.ptlAutoSaveWarning`, which the New Year report
and the save panel's autosave row both show until an autosave works again. Having no campaign to save
is not a failure, and the tutorial never autosaves, so neither warns. A button silences the New Year
notice until an autosave works again (`ptl.autosaveSilenced`, sessionStorage); the save panel keeps it. Guarded by the three `s3-17-*`
scenarios. The original finding:

`ptlWriteSave` returns `false` on any failure — including a `localStorage`
quota rejection, which its outer `try/catch` swallows. The manual path checks it:

```js
if(ptlWriteSave(id,(name.trim()||def))) render(); else alert('Could not save — browser storage may be full.');
```

`ptlAutoSave` discards the return. So once storage is full, the new-year autosave
stops working and says nothing, while the player has every reason to believe the
game is still protecting their progress. Three slots each holding a whole
campaign snapshot makes the quota reachable on a long game, and the save panel's
mobile note warns about *deletion*, not exhaustion.

### 3.18 Shout pushes move units with no blocking check at all
**FIXED 2027-01-01.** The push goes through the same three `isBlocked` branches as `moveUnit`, so
blocked ground stops it or it slides along the edge. It still skips the separation pass, so a push
can overlap a neighbour until normal movement parts them. Guarded by
`s3-18-shout-push-stays-in-bounds`. Original entry:

**CONFIRMED 2026-12-26 (axis 3). New.** `line-battle.html`
Anchor: `function _applyShoutPushes(dt)`; contrast
`if      (!isBlocked(newX,newY)) { s.container.x=newX;` in `moveUnit`.

`moveUnit` gates **every** position write behind `isBlocked`, with axis-sliding
fallbacks when the diagonal is refused — three guarded branches and no unguarded
write anywhere in the function. `_applyShoutPushes` writes
`s.container.x += (s._pushDirX || 0) * move` directly.

`CLAUDE.md` §6 says the push "ignores `isBlocked` and the field clamp". Those are
not two things: `isBlocked` **is** the field clamp, bundled with three more —
`x<8||x>W-8||y<14||y>H-8` (bounds), `inCityStrip`, `geoBlockedAt`,
`geoImpassableWaterAt`. One skipped call drops all four.

*Failure:* a pushed unit can be slid outside the field bounds, into the relocated
city strip, into blocked terrain, or into impassable water — picking up the water
debuff on arrival. It also skips `moveUnit`'s separation pass, so it can push a
unit into a friendly formation.

*Magnitude is small.* Only one shout pushes — `pressLine`, `pushDist: 25` — so
the intrusion is capped at 25 px, travelled at `SHOUT_PUSH_SPEED` 400 px/s (about
60 ms). Since `moveUnit` tests the **destination** and not the origin, a unit
parked 25 px inside a blocked region can still walk out, so nothing gets
permanently stuck. This is a correctness hole with a bounded blast radius rather
than a visible defect — which is the reason to fix it cheaply (route the push
through the same `isBlocked` triple-branch) rather than to leave it.

### 3.19 The player is taxed on last year's population, the AI on this year's
**FIXED 2026-12-26 — owner's call: both sides post-growth.** `ancient-map.html`
Anchors: `var stats    = getEmpireStats();` (**3 matches** file-wide; the one
in `onYearAdvance` now sits *below* the growth block),
`sessionStorage.setItem('cityPopReductions', JSON.stringify(cityPopReductions));`
(the growth write), `aiYearTick();`.

The year tick captures `stats = getEmpireStats()` **once at the top** and charges
the player's income from it — `calcIncome(stats.totalPop, taxRate)` — so the
player is taxed on the population that existed *before* this year's growth. The
growth loop then writes `cityPopReductions`, and **`aiYearTick()` is the very next
statement**. `getAiEconomyStats` calls `getEffectiveCityPop(name)` live, so it
reads the **post-growth** figure.

Same for arms: the player's `totalArmsStored += stats.totalArms` is pre-growth,
the AI's `armsProduction` is post-growth.

*Magnitude, measured from the constants:* `calcBirthRate` is
`3 - taxRate * 0.24 + fx.birthRateAdd`, and `birthRateAdd` is permanently 0
(§2.14). At the default 8% player tax the player forgoes **1.08%** of a year's
growth in its income base; at the fixed `AI_TAX_RATE = 10` the AI collects on
**0.6%** it has not yet earned. So the gap is about **1.7%/year of income in the
AI's favour** at default settings, and it does not compound — each year is
independently off by one growth step.

*Why it is filed at all, given the size:* the register exists so that nobody
later "fixes" one side in isolation. Moving `getEmpireStats()` below the growth
loop would align the player **up** to the AI and silently raise player income;
moving `aiYearTick()` above it would align the AI **down**. Either is defensible,
but they are not equivalent, and the current state is an accident of statement
order rather than a decision. Pick one deliberately.

**Fix applied — the player aligned up to the AI.** The owner chose post-growth
for both sides (2026-12-26), so the population-growth block now runs **before**
`getEmpireStats()` rather than after the economy. One block moved, nothing
rewritten.

Growth itself is unchanged by the move: it depends only on `taxRate`,
`capturedCities`, `neutralCities` and `getEffectiveCityPop`, and nothing
between its old and new positions touches any of them. `aiYearTick` still runs
after the growth write exactly as before, so the AI's basis did not move — only
the player's.

One consequential follow-on: the new-year report's `totalPop` was
`stats.totalPop + _playerPopGrowth`, which would now double-count. It is
`stats.totalPop` alone, and the comment says why.

*Measured in a browser* (Greece, 499 BCE, default 8% tax), calling
`window.onYearAdvance()` on a real map page and reading `window.lastYearReport`:

| | |
|---|---|
| population before growth | 2,025,917 |
| growth this year | +21,872 |
| population after growth | 2,047,789 |
| income charged **before** the fix (pre-growth basis) | 486,220 |
| income charged **after** the fix (post-growth basis) | **491,469** |
| report `totalPop` (not double-counted) | 2,047,789 |

+5,249 gold, **+1.08%**, matching the figure predicted from the constants
above. Guarded by `s3-19-tax-basis`, which recomputes
`floor(pop * 3 * tax/100)` from the report and asserts the income matches the
post-growth figure and **not** the pre-growth one.

### 3.20 Three separate `armies` mutations in the year tick persist on one borrowed write
**CONFIRMED 2026-12-26 (axis 4). New.** `ancient-map.html`
Anchors: `_desertedSoldiers = applyDesertion(_f);`, `setUnpaidFlag(false);`,
`armies.forEach(_bumpArmyXp);` followed by
`sessionStorage.setItem('armies', JSON.stringify(armies));`.

`CLAUDE.md` §5 states the invariant: "the map's init must always be able to
reconstruct itself from sessionStorage alone — no state may live only in memory
across a year tick." The tick mutates `armies` in **three** places and **none of
them writes storage**:

1. `applyDesertion(_f)` drains `hpRem` from flagged formations and removes any
   reduced below one soldier.
2. `setUnpaidFlag(false)` then `setUnpaidFlag(true)` rewrites `e.unpaid` on every
   formation — this is the one-year grace clock.
3. `_bumpArmyXp` adds +1 XP to every formation.

Only (3) is followed by `sessionStorage.setItem('armies', …)`. The invariant
holds **only because (3) runs last and writes the whole array**, which also
happens to flush (1) and (2). Checked for early returns between them: there are
none, so this is correct today.

*Failure mode if touched:* making the XP bump conditional, moving it, or
extracting it would silently stop persisting desertion results and the arrears
flags — the campaign would look right until the next reload, then forget both.
`enemyArmies` has the same shape and the same single write.

Not a defect as it stands; recorded because the correctness is **positional, not
structural**, and nothing at any of the three sites says so.

### 3.21 `TUT_STEPS` has eleven steps; the dispatcher has ten cases
**CONFIRMED 2026-12-26 (axis 5). New.** `ancient-map.html`
Anchors: `function tutGoToStep(id)`, `case 'post-battle':   tutPostBattle();   return;`,
`ptlSet('tutorialStep', 'battle-sardis');`

`tutGoToStep`'s switch covers `intro-popup`, `raise-army`,
`merge-with-miletus`, `advance-time-merge`, `attack-sardis`,
`advance-time-sardis`, `post-battle`, `set-tax`, `build-temples` and `closing`.
**`battle-sardis` has no case**, so it lands in `default:`, which calls
`tutGateDisengage()`, sets `tutorialActive = false` and closes the modal — it
parks the walkthrough while leaving the pointer where it is.

*Not reachable today*, by two separate accidents. `battle-sardis` is never set
through `tutAdvance()` (which is what would dispatch it); the `doCityAttack`
wrapper writes it directly and the page then navigates to the battle. And the
one place that dispatches a restored step, `tutMaybeStart`, special-cases it:
`if (step === 'battle-sardis' && tutorialAwaitingBattle === true)` jumps
straight to `post-battle`.

*Failure mode if touched:* every other forward transition in the spine is a
`tutAdvance()` call — there are six of them, each with a `// → next-step`
comment. Making `advance-time-sardis` consistent with its siblings would set
`battle-sardis` and dispatch it, which **silently deactivates the tutorial**
instead of entering the battle chapter. Nothing at either site says the step is
deliberately undispatched. Guarded in part by `s-tutorial-spine`, which pins
the step list and its index.

### 3.22 The beats' three monkey-patches depend on `function`-declaration scoping
**CONFIRMED 2026-12-26 (axis 5). New.** `line-battle.html`
Anchors: `_btut_origSkirmish = window.toggleSkirmishOrder;`,
`_btut_origFireShout = window.fireShout;`,
`_btut_origConfirmAbility = window.confirmAbilitySelection;`

The guided battle tutorial detects three player actions by wrapping the
function that performs them, reaching across the two script blocks through
`window`. All three targets are `function` **declarations**
(`function toggleSkirmishOrder()` l.15732, `function fireShout(team)` l.12827,
`function confirmAbilitySelection()` l.2300), which is the only reason
`window.X` resolves — a classic script's `function` declarations become window
properties, its `let`/`const` do not.

*Failure:* `line-battle.html` is the modern-dialect file — `const`, `let`, arrow
functions throughout. Converting any of these three to
`const toggleSkirmishOrder = () => {...}`, the obvious tidy-up, makes
`window.toggleSkirmishOrder` **`undefined`**. The patch then stores `undefined`
as the original and assigns a *new* window property that nothing calls, so the
real function still runs, `done()` never fires, and the beat waits forever.
**The tutorial hangs on that beat with no error and no log**, and the three
beats affected (`skirmish`, `shout`, `confirmAbility`) sit at positions 5, 4
and 5-of-5 in their sequences, so the hang is mid-walkthrough.

The same applies to the map's four wrappers (`doCityAttack`, `placeTempleAt`,
`openGodsPanel`, `startTemplePlacement`), but those are assigned as
`window.X = function` already, so they are explicit about it. These three are
not, and nothing next to the declarations says they are load-bearing.

### 3.23 The battle beats' play order is written over the array literal
**CONFIRMED 2026-12-26 (axis 5). New.** `line-battle.html`
Anchors: `var _order = ['moveGeneral','genCircle','genFocus','shout','skirmish',`,
`_BTUT_BEATS.length = 0; Array.prototype.push.apply(_BTUT_BEATS, _seq);`

`_BTUT_BEATS` is declared in one order and then **rewritten in place** by an
IIFE 230 lines later, from a hard-coded id list. The source order is not the
play order; the play order is `moveGeneral, genCircle, genFocus, shout,
skirmish, armyCharge, stamina, attack, attackStop, moveFormInfo, release`.

The eleven ids in `_order` do currently match the eleven beats exactly
(verified). *Failure mode:* a typo or a rename makes
`_order.map(id => _by[id])` yield `undefined`, which `.filter(Boolean)` drops,
and the next line — `keep any unlisted beats` — appends the orphan to the
**tail**. So a mistyped id silently moves a beat to the end of the walkthrough
rather than erroring. Reading the literal to learn the order, which
`CLAUDE.md` §8 invites by calling the beats a behaviour spec, gives the wrong
sequence.

### 3.24 `tutSkip` and `tutComplete` duplicate twenty-two teardown lines
**CONFIRMED 2026-12-26 (axis 5). New.** `ancient-map.html`
Anchors: `function tutSkip()`, `function tutComplete()`

The two exit paths are identical for 22 consecutive lines — seven watch
removers, three interval clears, two highlight clears, five `window.tut*`
teardowns, the FAB-callout IIFE, the banner class, `tutGateDisengage()` and
`ptlSet('tutorialActive', false)` — and diverge only in the last two or three:
`tutSkip` writes `'skipped'` then flashes the closing tips, `tutComplete`
writes `'done'`, takes the first autosave and closes the modal.

An unmarked duplicate, and the kind §7 corollary 3 is about: adding a watcher
or a poll to the tutorial means remembering to tear it down in **both**. Note
the one deliberate asymmetry inside the divergence: only `tutComplete` calls
`ptlAutoSave()`, so a player who **skips** has no save until the next year
boundary. That reads as intentional (the skip path leaves the game exactly as
it stands) rather than as an oversight.

## 4. S4 — dead code and dead data

All **CONFIRMED** by occurrence count unless noted. The count convention:
"1 match" means the symbol's own definition and nothing else.

### 4.1 The battle-side replenish panel is unreachable
`line-battle.html` — anchor `showLbReplenishPanel` (**1 match**)

Nothing calls it, so `#replenish-panel-lb`, `lbReplenishYes` / `lbReplenishNo`
and the four `conqueredCityRep*` keys are never written — yet `ancient-map.html`
still reads and consumes all four, and all four sit in `_PTL_SAVE_DENY`. Dead
code on one side of the handoff and live readers on the other.

### 4.2 Confirmed-dead symbols

| Symbol | File | Matches | Note |
|---|---|---|---|
| `VARIANT_ICON` | battle | 1 | ~28 lines of table |
| `drawSecondsLeft` | battle | 1 | survives a removed timer |
| `AI_TEMPLE_GIFT_WEIGHTS` | map | 1 | |
| `_tutShowSardisBrief` | map | 1 | |
| `AI_CONSOLIDATE_NODES` | map | 2 | declaration + a historical comment explaining why it was abandoned |
| `MOUNTAINS` | **battle**, not map | 2 | `const MOUNTAINS = []` — the `.some()` guard that reads it can never match |

- **`garr` in `attackCity`.** `var garr = (GARRISON_BY_MAPTYPE || {})[mapType] || {melee:10, archer:5, cavalry:3};`
  is computed and never read — the garrison the battle actually uses comes from
  its own `MAP_TROOP_COUNTS`, keyed by the `mapType` URL param. **1 match**
  inside the function. Found during the phase-2 handoff enumeration.

### 4.3 Confirmed no-ops that still cost calls

- `_drawGenCircle` — body is a bare `return;`, called **twice per frame** from
  the general bar. Anchor: `function _drawGenCircle(gx, gy, lightColor, effLen)`.
- `_aiInitFlanking` — empty body, one caller. Anchor:
  `function _aiInitFlanking()`.
- `revealBlueLines` — body is real, but filters on `_isBlue`, which **nothing in
  the repo ever assigns** (anchor: `_isBlue`, **2 matches**, both reads inside
  this function). Functionally a no-op; not literally empty, so grep for the
  symbol alone will mislead.
- The three `textures.remove('terrain_baked'|'terrain_geo'|'terrain_city')`
  calls — the proxy's `generateTexture(k, w, h)` **ignores `k`** (its own comment
  says "key arg retained for call-site compatibility but unused") and delegates
  to `bakeTiled`, which creates RenderTextures under its own keys. The guards
  are `textures.exists(...)`, so they never fire. **No leak results** —
  `bakeTiled` pushes every tile into `_terrainObjects`, which *is* destroyed on
  the next `drawTerrain`. Purely vestigial.
- `makeTrees`' retry budget — anchor `i < 200 && attempts > 0`. `attempts` is a
  `const 400` that is never decremented, so the second term is permanently true.
  Harmless; the loop is still bounded by `i < 200`.
- `attackCity` declares `var garr = (GARRISON_BY_MAPTYPE || {})[mapType] || …`
  and never reads it.

### 4.4 Dead data and vestigial structure

**Pass 4 (2026-12-25) worked this bucket too.** Counts re-checked by grep.

**CONFIRMED dead:**

- **The map's own coach marks.** `showCoachMark`'s first statement is a bare
  `return;`, with the comment "one-shot contextual coach-marks removed". Every
  call site is guarded by `_coachMarkBlocked()`, which is still evaluated, and
  roughly 60 lines after the `return` are unreachable. This is why the battle
  layer is `ptl.seenTips`'s only writer in practice (`CLAUDE.md` §5).
  Anchor: `return;  // one-shot contextual coach-marks removed` (**1 match**)
- **`#btn-confirm`.** `line-battle.html` binds a click listener to it behind a
  null guard, and **`id="btn-confirm"` does not appear in the markup at all**
  (*0 matches*), so the listener never binds. `confirmTroops` is reached by
  other paths. Harmless, but genuinely vestigial.
- **`drawTimerInterval`.** Three occurrences total: one declaration and two
  `clearInterval` calls. **Nothing ever assigns it an interval**, so it is
  permanently `null` and both clears are no-ops — the remains of the removed
  draw timer, as the lead suspected. `startDrawTimer` no longer times anything.
  Anchor: `let drawTimerInterval = null;` (**1 match**)
- **`highGround` is only ever `rear` or `none`** — 107 literal assignments,
  59 `none` and 48 `rear`, no third value. But the lead's second half is wrong:
  there are **no** mid/top/bottom branches to be unreachable. Exactly one
  comparison exists (`highGround==='rear'`), so nothing is dead here. The same
  goes for `basin.at`, which is never `TL` — and has no `TL` branch either.

**Promoted out — it is not free:**

- `updateHUD`'s `bAlive` / `rAlive` are computed and never read. `updateHUD` is
  called from the **per-frame update loop**, so these are two full `O(n)`
  filter passes over `soldiers` discarded every frame. Moved to §5.5.

**Withdrawn — see §7:** `const W2 = W, H2 = H` is vestigial;
`_terrainObjects.push(null)`; `_drawSpearGfx`'s `frontShift`.

**Pass 5 (2026-12-25) closed this bucket.**

- The dropped top-band mountain range → **promoted to §4.8**. Confirmed by
  arithmetic against `topLimit`, not by reading: nothing in the band survives,
  and the measured extent is **153 lines** across seven renderers, not ~175.
- The duplicated per-class troop summation → **promoted to §3.15**. It is worse
  than a duplicate: the two copies feed *different* consumers (stroke geometry
  vs spawn counts), and `startDrawTimer` calls `getAIFormations` before
  repeating its work.
- The intro's prologue CSS → **promoted to §4.9**. A full selector census
  against the markup's ids found ~60 orphan lines, the remains of a paged-scene
  prologue replaced by the Leaflet cinematic.

### 4.5 Duplicate `CITY_COORDS` keys — HARMLESS
**CONFIRMED, downgraded.** `ancient-map.html` — anchor `'Gordion':'39.65,32'`
(**2 matches**)

`Gordion` and `Ancyra` each appear twice in `CITY_COORDS`, with **identical
values** both times. The later literal silently wins and nothing changes. Tidy
it when touching the table; it is not a defect.

### 4.6 The title screen's temple pediment never renders
**FIXED 2026-12-26 (phase 3, cheap wins).** Was confirmed by browser console
2026-12-25. Both characters replaced; harness scenario `s4-6-pediment-draws`
measures the two triangles at 340x80 and 320x68, against 0x0 before the fix. `index.html`
Anchor: `<polygon points="0,20 170,` (**1 match**)

Both pediment polygons use **U+2212 MINUS SIGN (−)** where SVG requires
U+002D HYPHEN-MINUS, so the browser rejects the whole `points` attribute:

```
Error: <polygon> attribute points: Expected number, "0,20 170,−60 340,20".
Error: <polygon> attribute points: Expected number, "10,20 170,−48 330,20".
```

The two triangles that crown the Greek temple in the title art are simply absent,
and the game logs two console errors on every visit to the title screen. Found by
loading the page, not by reading it — the character is indistinguishable from a
hyphen in most editors.

*Fix shape:* two character substitutions. Worth a glance at the result first,
since nobody has ever seen these shapes drawn.

---

### 4.7 `demoralize` is the one general ability no tech grants
**CONFIRMED 2026-12-25.** `ancient-map.html` / `line-battle.html`
Anchor: `demoralize:    { effectDesc: 'Affected enemies deal \u221250% damage' },`
(**1 match**)

`GENERAL_ABILITIES_META` holds 16 ids. Enumerating every grant in `TECH_TREES`
accounts for 15 of them:

- `attackBuff`, `defenseBuff` — free baselines, no research (the in-code comment
  says so, and `BATTLE_TECH`'s default seeds exactly those two);
- `archerRange`, `armorPierce`, `spearDurable`, `fearAura`, `frenzy`,
  `boltFromAbove` — six `general_ability` grants, matching the comment "the
  other six are unlocked by completing the corresponding tech";
- `rally`, `terrorize`, `pressLine`, `heal`, `berserk`, `flood` — six
  `shout_unlock` grants (shouts share the metadata table).

`demoralize` appears in **no** grant of either kind. It is nonetheless
implemented end to end: the damage pipeline applies it (anchor
`const demStrength = getAbilityStrengthFor(s.team, 'demoralize');`), it has a
badge colour and a `downSword` glyph in both files, and it carries a weight in
**all three** AI doctrine tables plus an `AI_ABILITY_OFFENSE` score of −2.

It is unreachable for the AI too: the AI's pool is `getUnlockedAbilities('B')`,
gated by the same `unlockedGeneralAbilities` set, so the doctrine weights for
`demoralize` can never be drawn from. Nothing is asymmetric here — the ability
is simply dead on both sides.

*Fix shape:* one `general_ability` entry in a zeus / ahuraMazda tree, or delete
the metadata, the weights, the badge and the damage branch. A balance decision,
not a code one.

### 4.8 The top-band mountain range is drawn seven times and dropped every time
**CONFIRMED by arithmetic 2026-12-25.** `line-battle.html`
Anchor: `const MR_H = H * 0.15;   // max depth = 240px` (**1 match**, the
expanded copy) and `const MR_H=H*0.15;` (**4 matches**) / `const MR_H=H2*0.15;`
(**2 matches**)

All seven terrain renderers author a mountain range in the top band. The city
proxy's classifier drops it:

```js
function cls(centerY, minY) {
  if (centerY < topLimit) return 'drop';
```

with `topLimit = H * 0.15 = 720`. Every primitive in the band is well inside it:
the base fill centres at 306, the peak ellipses at 559–588, the grass-fade bands
at 528–626, the snow-line rocks at 30–426. **Nothing survives** — the drop is not
marginal, so no change to the art can accidentally make part of it reappear.

Measured extent: 39 lines in the `medium` renderer (the expanded original), 20
each in `small` / `large` / `grand` / `massive`, 17 each in the two capitals —
**153 lines** of drawing code that cannot render. The lead's "~175" was close.

The proxy still executes every call before discarding it, so the cost is bake-time
only and one-off; the real cost is 153 lines a future author will maintain in the
belief that they are visible.

*Also stale:* the surviving comment says "max 15% = 240px deep". `H` is 4800, so
15 % is 720px. 240 dates from an `H` of 1600, two world-size changes ago. Filed
in §6.

### 4.9 `intro.html` carries the CSS of a paged-scene prologue it no longer has
**CONFIRMED by selector census 2026-12-25.** `intro.html`
Anchor: `/* ── Scene headings coloured per scene ── */` (**1 match**)

The intro was once a paged prologue — numbered scenes with Next / Prev / Skip
buttons and a scene counter. It is now a Leaflet camera cinematic (`#cine-*`),
and exactly one page of the old system survives: `#sec-begin`, the final
"Begin Campaign" screen.

Every id the markup actually defines was enumerated, and compared against the
stylesheet. Orphaned:

| Selector | Note |
|---|---|
| `#sec-title`, `#sec-darius`, `#sec-persia`, `#sec-greece`, `#sec-revolt` | the five cinematic beats; per-scene `h2` colours plus a `#sec-darius` background gradient |
| `.scene-nav`, `.scene-nav button` | the fixed bottom nav bar |
| `.btn-next`, `.btn-prev`, `.btn-skip` | only `.btn-begin` is still used; the live Skip/Next are `#cine-skip` / `#cine-next`, styled by id |
| `.scene-counter`, `.scene-counter .sc-num` | the "scene 3 of 6" readout |
| `.intro-city-marker` + `.icm-halo` / `.icm-dot` / `.icm-label` | a complete marker style block, superseded by `.cine-marker` + `.cm-*`, which is what the JS sets |
| `.map-wrap` | a 16:9 framed map container |
| `.flame` + `.scene.active .flame` | no element carries the class |

Live and correctly paired, for the avoidance of a second pass: `.star` (set in
JS), `.reveal` / `.reveal-2..4`, `.scene` / `.scene-inner`, `.ornament`,
`.empire-label` + `.el-*`, `.cine-caption`, `.cine-title`, `.cine-marker` +
`.cm-*`, `.empire-border` (set in JS, styled at
`.leaflet-overlay-pane path.empire-border`), and every `#cine-*` id.

*Fix shape:* deletion, ~60 lines. Zero risk — none of it can be reached. Worth
doing only alongside other work in the file.

### 4.10 `VARIANT_VISUAL`'s weapon flags diverge from the mechanical predicates
**CONFIRMED 2026-12-25.** `line-battle.html`
Anchors: `const VARIANT_VISUAL = {` (**1 match**) and
`function hasBowSub(sub)` (**1 match**)

Two parallel notions of "carries a bow / a javelin":

| | bow | javelin |
|---|---|---|
| **mechanical** (`hasBowSub` / `hasJavelinSub`, read by `createUnit`) | psiloi, immortals, medianCav, heavyCav, **scytheChariot, warElephant** | psiloi, heavySkirmisher, medianCav, heavyCav, **scytheChariot, warElephant** |
| **visual** (`VARIANT_VISUAL.hasBow` / `.hasJavelin`) | psiloi, immortals, medianCav, heavyCav | psiloi, heavySkirmisher, medianCav, heavyCav |

So the Scythe Chariot and the War Elephant — which are *exactly* the two
subtypes `firesInMeleeSub` covers, i.e. the units built to keep shooting while
engaged — carry neither a slung bow nor a javelin on their sprite.

This is **cosmetic only**: nothing reads `VARIANT_VISUAL` for combat, and the
`_vv.hasBow` / `_vv.hasJavelin` reads are all `scene.add.rectangle` prop calls.
The tell is in the comments next to them — "Slung bow on rider's back (Medium
Cavalry)" — written for `medianCav` and never extended when the chariot and the
elephant gained their secondary weapons. Both already draw in that same cavalry
branch (`_vv.chariotBlades` / `_vv.elephantTusks` sit ten lines above), so
flagging them would just work.

*Fix shape:* add `hasBow: true, hasJavelin: true` to two table rows.

### 3.25 The tutorial battle cannot be failed, because nothing reads its result
**CONFIRMED 2026-12-26 (axis 5) — a declared deferral, not an oversight. New.**
`ancient-map.html`
Anchors: `Returning from the Sardis assault (treated as a win)`,
`(The loss branch is still deferred.)`

`tutMaybeStart` resumes the walkthrough at `post-battle` on the strength of
`tutorialAwaitingBattle` alone. **No tutorial code reads `lastBattleResult`,
`battleCasualties` or anything else the battle writes** — verified by grepping
the whole 1,300-line tutorial region: zero matches. The source says so itself
in both anchors above.

*What actually happens on a loss*, traced rather than assumed — and it is
better than it looks:

- The walkthrough does **not** hang. `_tutAwaitReplenishThenBrief` polls for
  the replenish panel but carries a `waited > 3000` fallback, so a battle that
  produced no panel still advances to `set-tax` after 3 s.
- The narrative does **not** claim a victory. `_tutShowSardisBrief` — the
  modal that said "Sardis is taken" — is dead (§4.11), so nothing is shown.
- `build-temples` does **not** require Sardis: `tutGateEngage` is called with
  `templePlacement: true` and the banner says "tap one of your cities".

So the player who loses is walked through taxes and temples for an empire that
never gained Sardis, told nothing either way, and the pointer reaches `closing`
normally. *Failure:* the tutorial and the campaign can disagree about whether
the war's first battle was won, and the only thing keeping that from being
visibly wrong is a modal that happens to be dead. Reviving §4.11's
`_tutShowSardisBrief` would make a loss assert a victory outright.

*Also reachable the same way:* abandoning the battle (browser Back to the map
before it ends) satisfies the identical condition, so it too resumes as though
Sardis fell.

Not scored as a defect — the comment marks it as deferred work. Recorded so the
deferral is in the register rather than only in a comment.

### 3.26 Large cavalry wings deploy overlapping the infantry line
**CONFIRMED 2026-12-27 by running it.** `line-battle.html`
Anchor: `const wingLen   = Math.max(cavSp * 1.5, perWing * cavSp + 30);`

`generateAIPlacement` centres each wing a fixed `cavWingOffset` beyond the end of the
melee line, but the wing's length grows with the cavalry count. Past a certain size
its inner half reaches back over the line. At 30 cavalry (a capital, §2.13), 6 of
them started within 24px of an infantry unit at Athens and 8 at Persepolis. The
separation pass clears it within about two seconds of the battle starting, so it is
cosmetic. Any AI army with that much cavalry does the same.

*Fix shape:* place the wing by its inner end rather than its centre. Tracked by the
`known` check in the two `s2-13-*-garrison-deploys` scenarios.

### 3.27 An army sent back to the city it has just left stops on the road
**FIXED 2027-01-02.** `ancient-map.html`

A one-point route now starts from where the army stands, so it walks to the city. Guarded by two `s3-27-*`
scenarios: one sends an army back by hand, the other loses a road battle near Corinth. The previous version
fails four of their five checks. Also run through the battle page and back, with the result set by script.

The original entry follows.

Anchor: `var pathKeys = findArmyPathKeys(fromKey, toKey);` in `startArmyMoveToCity`

The route starts at the road point nearest the army. When that point is the destination itself, the route has
one point, `startArmyMoveToCity` still reports success, and `tickArmyMovement` stops any route shorter than
two points. The army stays on the road but carries the city's name. Seen after losing a road battle a short way
out of Corinth: the army should retreat to Corinth and does not move. Same on the version before §3.12 was
fixed. An ordinary order back to that city failed the same way.

### 3.28 An army given new orders mid-road jumps to the nearest road point
**FIXED 2027-01-02.** `ancient-map.html`

Moves, retreats and attack marches now set their route with `setRouteFromHere(a, pathKeys)`. An army already on
that road carries on along it from where it stands; otherwise it walks to the first road point. Guarded by the
three `s3-28-*` scenarios; the previous version jumps 0.13 to 0.19 map degrees in all of them. Not played by hand.
Merge marches (`routeMergeMarch`) never jumped, but can still walk back to the nearest road point first.

The original entry follows.


Routes start at the nearest road point, not at the army. With two or more points, the first step of the march
puts the army at that first point. Measured: an army 0.2 degrees of longitude out of Corinth, ordered to Athens,
was back beside Corinth one step later. `routeMergeMarch`, `aiMarch` and the reroute after a lost city
already start from where the army stands. Retreats use the same function, so they can jump too.

### 4.11 Three dead members of the tutorial's cross-block interface
**CONFIRMED by occurrence count 2026-12-26 (axis 5). New.**
`line-battle.html`, `ancient-map.html`
Anchors: `window._btutOrderKind` (**1 match**), `_btut_origCommitOrder`
(**1 match**), `function _tutShowSardisBrief()` (**1 match**)

- **`window._btutOrderKind`** — defined in the combat block as part of the
  documented `_btut*` surface, never called. The beats use
  `_btutAttackArmed()` instead, which tests `_orderKind === 'attack'`
  internally, so the raw accessor has no consumer.
- **`_btut_origCommitOrder`** — declared in the beats' 13-name `var` line and
  never read or written. `CLAUDE.md` §8 names it as one of the three saved
  originals; the real third is `_btut_origConfirmAbility`. Of the other twelve
  names on that line, every one has a real use.
- **`_tutShowSardisBrief`** — a 12-line modal step in the map tutorial with no
  caller. Its only call site was rewired: `_tutAwaitReplenishThenBrief` now
  calls `tutAdvance()` directly, with the reason in the comment
  (`item 12: "The Battle of Sardis" pop-up removed — go straight to the
  treasury step`). The function was left behind.

*Fix shape:* delete all three. `_btutOrderKind` is the one to think about
first — it is part of a documented interface, so removing it means correcting
`CLAUDE.md` §8's function list at the same time.

## 5. Performance

### 5.1 ~10 full O(n) passes over `soldiers` per frame
**CONFIRMED (enumeration from the read).** `line-battle.html`

On top of the spatial grid that exists to avoid exactly this: the grid rebuild,
three `allies.some` scans inside `moveUnit` *per unit*, `flushDamageTickers`,
`updateGlobalOrderState`, `_syncTroopBadges` (which additionally runs
`Object.keys(s._fxBadges)` per living soldier), `_updateTerrainFx`,
`_applyShoutPushes`, `_advanceMoveGroupPaths`, `updateShockwaves` (per wave) and
`updateAggrOutlines` — plus `assignMeleeTargets` every 3rd frame and
`_aiComputeBattleState` every 30th.

**The single biggest structural performance finding in the battle layer.** The
`allies.some` scans are the worst of them: O(n²) per frame.

### 5.2 The campaign simulation is frame-rate dependent
**FIXED 2027-01-01, after being measured:** a year took 30 s at 30 Hz, 15 s at 60,
7.5 s at 120 and 6.3 s at 144; it now takes 15 s at all four. `ancient-map.html`, anchor
`function stepClock()`. The clock owes real time and pays it in the same fixed 1/60 s
steps as before, so no speed, attrition or crossing maths changed. Both army loops run
inside that step (`tickArmies`, `tickMovement`; the second used to have its own redraw
loop). A frame pays at most 6 steps, so below about 10 redraws a second the map still
runs slow. Route lines are drawn once per redraw, not per step (`_clockStepping`): they
are the dearest part of a march and used to be rebuilt twice. Guarded by `s5-2-map-clock-real-time`. Original entry:

**CONFIRMED.** `ancient-map.html` — anchor
`sessionStorage.setItem('orbitAngle', angle);`

`tick()` advances `angle` by a fixed `SPEED` per frame with no delta time, and
the year advances when the angle crosses 12 o'clock. A 120 Hz display runs the
campaign at double speed. The same line writes `orbitAngle` to `sessionStorage`
**every frame** — a synchronous storage write per frame while time is running.

Contrast the battle layer, which is fully delta-time driven with a clamped
timestep. Probably the highest-impact single fix in the repo: it changes
perceived game pacing on every high-refresh display.

### 5.3 The tactical AI thinks faster on a fast display
**FIXED 2027-01-01.** `line-battle.html`, anchor `tacticalTickMs`. The AI re-plans every
500 ms of game time, the old 60 Hz pace, and not at all while the tutorial pauses the
battle. Guarded by `s5-3-ai-thinks-in-real-time`. Still per frame: `assignMeleeTargets`
runs every 3rd frame for both sides. Original entry:

**CONFIRMED.** `line-battle.html` — anchor
`_frameCount - _aiState.lastTickFrame < tickFrames`

`tickEnemyAI` throttles on **frame count** (`tacticalTickFrames`, 30), not
elapsed time. At 120 Hz the AI re-plans four times as often as at 30 Hz. Same
class of bug as §5.2, opposite layer.

### 5.4 `drainCorpseStamps` uses `Array.prototype.shift()`
**CONFIRMED.** `line-battle.html` — anchor `_corpseStampQueue.shift()`

O(n) per call on the corpse queue. Use an index cursor instead.

---

### 5.5 `updateHUD` runs two discarded `O(n)` passes every frame
**FIXED 2026-12-26 (phase 3, cheap wins).** Was confirmed 2026-12-25 (pass 4,
promoted from §4.4). Both lines deleted. They counted surviving *formations*, not
soldiers; the bars weigh each unit by its remaining soldiers and are unchanged,
which `s5-5-strength-bars` now pins. `line-battle.html`
Anchor: `var bAlive = soldiers.filter(` (**1 match**)

```js
var bAlive = soldiers.filter(function(s){return s.alive && s.team==='A';}).length;
var rAlive = soldiers.filter(function(s){return s.alive && s.team==='B';}).length;
```

Neither is read anywhere — two matches in the whole file, both of them these
assignments *(verified)*. It was filed under dead code, but `updateHUD()` is
called from the **per-frame update loop**, between `_updateTerrainFx()` and
`updateShoutButton()`, so this is not free: it is two complete allocating filter
passes over `soldiers` discarded on every frame.

That makes it part of §5.1 rather than §4 — it adds two more to the ~10 full
`O(n)` passes per frame that entry counts, and these two are pure waste rather
than work with a consumer. It is also the cheapest item in §5 to fix: delete two
lines.

---

## 6. Stale comments

**UNVERIFIED except where noted.** Comments in this repo explain *why*, and
`CLAUDE.md` §9 tells you to read the comment before changing the line — which
makes a wrong comment actively dangerous, not cosmetic.

- `BAR_PERIOD_MS = 2s` in a comment vs `const BAR_PERIOD_MS = 4000`
  — **CONFIRMED**, anchor `BAR_PERIOD_MS = 2s`.
- `test-popdraw.js` and `scan_harness.js` claimed as validation
  — **CONFIRMED**: neither file exists.
- "this automatically removes dead formations (both player-owned formations by
  id and garrison formations by id:null)" — **CONFIRMED FALSE**; see §3.11. The
  filter never removes null-id entries. The loss branch is correct only because
  a second filter strips them by `e.garrison`.
- `"y=1360"` (H is now 4800); `startGame` (×3); "Five temples per empire"; the
  flood "deferred"; bar opacity "~0.85/~0.95" vs the code's 0.40; "Three
  interactions" listing two; "badges in a row above the troop" (offset is 0);
  the shockwave "front passed this frame"; `WLEN 10/20` vs 22/40.
- `generateAIPlacement`'s "mountain bands are y<0.15H and y>0.85H", immediately
  contradicted by "mountains gone — use the full height".
- `_aiUpdateOrder`'s promise that high armor lowers the fallback threshold —
  only the damage term is implemented.
- The btut header's "B2–B8 land in following increments" (they landed).
- `geoBlockedAt` treats river bands as impassable while `geoImpassableWaterAt`'s
  comment calls rivers "crossable".
- `typeof getTechEffects === 'function'` at the mercenary market
  (anchor `(typeof getTechEffects === 'function') ? getTechEffects(troopSide)`)
  — **CONFIRMED dead, 1 of 16 call sites.** Both it and `getTechEffects` are
  2-space-indented function declarations in the same `load`-handler scope, so
  hoisting makes the test unconditionally true and the `{ unitUnlocks:{} }`
  fallback unreachable. It reads as an ordering hazard and there is none.
  Not to be confused with the *real* guard inside `getTechEffects` on
  `TEMPLES` / `TECH_TREES` / `templeList`, which is necessary — see §7.
- The debug overlay's "If this looks rotated 90° from the visible formation,
  that confirms the `_hw`/`_hh` swap" — **CONFIRMED stale, 2026-12-26.** It
  poses as an open question a bug the code above it records as already fixed:
  the extent cache carries "Old code used FORM_SPACY with visible cols and
  KIND_DIMS.h, which had the dimensions swapped … Use the body-only extents".
  `KIND_DIMS` itself is the confusing part — `melee.w` is built from
  `FORM_ROWS` and `melee.h` from `FORM_COLS` — which is exactly why `_hw`
  correctly reads `kd.h`. Measured: melee `_hw` 12.5, `_hh` 26.5, matching the
  visible 25×53 block, not rotated. This is one of the two standing suspicions
  `CLAUDE.md` §9 attributes to the overlay comments; it is answered, and the
  comment should say so. The other — OBB extents exceeding `MELEE_RANGE` — is
  real, documented in the melee engagement block, and the basis of §2.18.
- `"max depth = 240px"` on the mountain-range block — **CONFIRMED stale**; `H`
  is 4800, so `H * 0.15` is 720px. Same vintage as the `"y=1360"` comment above.
  See §4.8.

---

## 7. Dissolved: checked and withdrawn

These were in the first draft of the register and **did not survive
verification**. Kept so the same wrong conclusion is not re-derived.

| Claim | Verdict |
|---|---|
| `_crestSVG` is dead (map) | **WRONG** — called at the city-marker build site (anchor `_crestSVG(cx, cy - haloR, spec.crest)`). 2 matches = definition + live call. |
| `royalRoadCityKeys` is dead (map) | **WRONG** — read in real logic (anchor `royalRoadCityKeys[key]`). The other two matches are dev-tool output strings. |
| `MOUNTAINS` is dead *in the map* | **MISATTRIBUTED** — it is in `line-battle.html`. It *is* dead; the file was wrong. |
| `toggleFollowGeneral` clearing `isFollowing` on team B is a bug | **HARMLESS** — `isFollowing` is set true at exactly one site, gated on `s.team === 'A'`. The other three assignments are defensive `= false` clears. Clearing it on B is a no-op. |
| Duplicate `CITY_COORDS` keys are a defect | **HARMLESS** — both duplicate pairs carry identical values. Downgraded to S4; see §4.5. |
| The `textures.remove` no-ops leak GPU memory | **WRONG** (a sharpening attempted during this pass, then withdrawn) — `bakeTiled` registers every tile in `_terrainObjects`, which is destroyed on the next `drawTerrain`. The calls are vestigial but leak nothing. |
| `safePos`'s worst case is unbounded (battle) | **WRONG** — it is bounded by `maxR=560` with a 12 px step: 47 rings × 36 angles = at most 1,692 probes, then it returns the original position. The real concern is a different one, now recorded in its place: **on failure it silently returns a position it has just proven to be blocked.** |
| Mercenaries can be healed above their cap (map) | **PREMISE DOES NOT EXIST** — there is no map-side mercenary hp cap to exceed. `_mercMul = 0.7` is applied once, in the battle layer's `createUnit`, at spawn (`CLAUDE.md` §6). Map formations carry the undiscounted `maxHp` and the penalty is re-applied every battle, so healing to `hpCap` is correct. |
| `gameEndedOutcome` is written into save snapshots (map) | **BY DESIGN** — the key is listed as persistent campaign state in `CLAUDE.md` §5, and its write site carries the comment "Persist the end-state so refreshing doesn't bypass the modal". A save taken after the game ended reopening the endgame modal is the intent, not a leak. |
| `const W2 = W, H2 = H` is vestigial (battle) | **WRONG** — `W2` and `H2` are referenced throughout the renderer that declares them. A pointless alias, not dead code. |
| `_terrainObjects.push(null)` in five renderers (battle) | **WRONG** — **0 occurrences**. All eight pushes take a real display object. |
| `_drawSpearGfx`'s `frontShift` is vestigial (battle) | **WRONG** — it is read two lines later, in `const frontEdge = KIND_DIMS.melee.h / 2 + frontShift`. |
| iOS ITP eviction has no mitigation in the file (map) | **WRONG** — mine, from pass 5, corrected 2026-12-26 during the save axis. `#sp-mobile-note` plus the "Protecting Your Saves" overlay is exactly the mitigation the note said was absent, and it is shown automatically on touch devices. Another instance of corollary 1: I asserted an absence without grepping for the thing. |
| A save taken after a city capture loses `pendingTempleCaptureCity` (map) | **NOT A CROSS-SESSION KEY** — it looked like a deny-listed key with a year-tick consumer, which would make a save between the two lossy. It is not: the consumer sits in a `setTimeout(..., 60)` at the **end of the same `load` handler** that wrote it. The key is a same-page deferral ("until temple state is initialized"), consumed 60 ms later, and its deny-list row is correct. |
| Five replenish implementations, one dead (map) | **OVERCOUNTED** — **two** engines, not five. `replenishOneFormation` and `replenishAllDamaged` are three-line wrappers over `partialReplenish`, and the fifth was the dead `conqueredCityRep*` path already at §4.1. The real finding is the player/AI divergence, now §3.14. |
| Three disagreeing population formulas (map) | **OVERCOUNTED** — one canonical helper (`getEffectiveCityPop`, 24 callers) plus **two** hand-rolled display copies. The dev city editor, probably the third, calls the helper twice. The divergence is real and is now §2.15. |
| `getTechEffects` relies on a hoisting guard (map) | **TRUE AND NECESSARY** — not a defect. `TEMPLES` / `TECH_TREES` / `templeList` are `var`-initialised after the function, so the three `typeof` tests are load-bearing for early callers. A *different* guard, `typeof getTechEffects === 'function'`, is the dead one; §6. |

**Second pass, 2026-12-24 — owner review plus a follow-up check.** These were S1
entries in the committed register:

| Claim | Verdict |
|---|---|
| A won city defence permanently absorbs the garrison into the field army | **WRONG** — two independent reasons. The handoff copy is sliced (`combinedXp[sub] = pa.xp[sub].slice()`), so garrison entries never enter `armies[idx].xp`; and `applyFormationReport` **only updates and culls existing entries, it never adds**, so a garrison entry in the blue report finds no match in `byId` and is dropped. The loss branch's `!e.garrison` strip guards a path that does not exist, which is why the win branch lacking it costs nothing. The error was inferring a bug from the strip's asymmetry without checking whether anything could put garrison entries in the army at all. |
| Every player-formed detachment is immortal | **OVERSTATED, now §3.11** — `splitArmyTroops` moves real entries with `splice`; the `id:null` padding fires only on a `troops` / `xp` length desync, and no reachable producer of such a desync was found. The filter's behaviour is real; the claimed trigger was not. |
| The player can never start a road battle | **WRONG, now §3.12** — the gate is `if (!paMoving && !eaMoving) continue`, an OR. `paMoving` is indeed always false, but a marching *enemy* army satisfies the gate and the proximity test is on positions, so contact fires in normal play. Reading `paMoving` without reading the condition it feeds produced the error. |
| Uprisings firing only on `'P'` cities is a faction-asymmetry bug | **BY DESIGN, now §2.11** — confirmed intentional: Persia's much larger starting empire is balanced by one-sided revolt pressure. |
| The AI suffers no desertion and spends its whole treasury on mercenaries | **PARTLY WRONG, now §2.2 / §2.3** — starvation attrition *does* apply to AI armies through a full parallel implementation, and the AI pays a salary cost at recruitment; the real gap is recurring upkeep. The mercenary market is 5–15 formations a year weighted toward cheap units, so clearing it costs roughly 75–110k, not the treasury. |

**Third pass, 2026-12-25.** One more, from the entry that has now been wrong twice:

| Claim | Verdict |
|---|---|
| The AI "pays once at recruitment and never again" and has no recurring salary bill | **WRONG, corrected in §2.2** — `advanceAiEconomy` charges `eco.salary` on every year tick, summed per enemy formation as `goldCost × (hpRem/maxHp)`: the same pro-rated basis as the player's. The real gap is one clamp, `Math.max(0, treasury + income - salary)`, which forgives a shortfall instead of letting it become arrears. Found by reading `getAiEconomyStats` — the producer of the value — after two drafts had reasoned only from the recruitment-site charge and the absence of an `aiSalaryArrears` key. |

**Lesson for later passes.** Four of the second pass's five came from the same mistake:
reading one half of a condition, one branch of a pair, or one producer of a
value, and inferring the whole mechanism. The check that would have caught every
one of them is the same — *trace the data in, not just the code at the site*: ask
what actually writes the field, and whether anything can put the value there.

The third pass adds a corollary, since §2.2 survived two passes while wrong:
**the absence of a key is not evidence that the behaviour is absent.** Both
earlier drafts leaned on "no `aiSalaryArrears` key exists" to conclude the AI had
no upkeep at all. The upkeep was there; only the arrears bookkeeping was missing.
A missing name tells you a *mechanism* is not implemented the way the player's is,
never that the *effect* does not happen.

**Seventh pass, 2026-12-30.** Two "CONFIRMED" entries, one caught by the owner:

| Claim | Verdict |
|---|---|
| Every extra troop shares the last formation slot (§2.7, battle) | **WRONG** — `_assignSlots`'s clamp can never act. `_commitFormLineToSelection` asks `_slotsAlongLine` for exactly as many slots as there are troops. Run with 1 to 60 troops: every one got its own spot. |
| Split armies lacking a `uid` is a defect (§2.8, map) | **HARMLESS** — the uid is assigned when needed. The real bug was next to it: ordinary merges did not use uids at all. |

Same mistake as before: a defensive clamp was read as proof that the case it guards
against happens. "CONFIRMED" here meant the line exists, not that anyone ran it.


### Pass 6 (2026-12-26, axis 5) — four `CLAUDE.md` claims corrected

These were in the steering document, not in this register, but they fail the
same way and belong in the same place.

**"The map modal is coupled to `onclick` attribute strings and calls
`removeAttribute('onclick')`, which destroys handlers."** Wrong on both halves.
`tutShowModal` builds each button with `createElement`, sets `textContent` and
binds with `addEventListener('click', b.fn)` — the same pattern as
`_btutShowModal`, which §7 held up as the one to prefer. The two shells differ
only in element ids, the class prefix, and the map's extra `danger` /
`_isConfirm` handling. The two `removeAttribute('onclick')` calls are not in a
modal at all: they are in `tutApplyRaiseLock`, stripping the inline
`armyNumboxEdit` handler off the troop number boxes so the player cannot type
past the 25-hoplite cap, paired with `pointerEvents = 'none'`, and the next
render of the panel restores the attribute from its own template. Deliberate
and self-repairing.

**"~7 `setInterval` polls."** **13** in the battle block, plus 6 in the map
tutorial. Corollary 3 again: re-derive the count.

**"A ~12-function `window._btut*` surface, defined in the combat block."** One
of the twelve is dead (§4.11), and the direction is not uniform: two members
are flags defined in the **tutorial** block and read by the **combat** block —
`_btutShoutLocked`, which §8 mentions, and `_btutForceFatigueFlash`, which it
does not. The latter is read inside the per-frame exhaustion-outline draw to
paint every soldier's fatigue ring while the sim is paused, so the interface is
bidirectional, not a one-way API.

**"The 11 battle beats."** Eleven is right for the battle phase, but there are
**three** beat arrays, not one: `_BTUT_BEATS` (11), `_BTUT_DRAW_BEATS` and
`_BTUT_ABILITY_BEATS` (5 more between them, covering deploy, ability slotting
and shout slotting). Sixteen beats in total.

---

## 8. The audit plan

~~**Come back to:** the AI's orders during combat~~ - reviewed and done 2027-01-01 (§2.24).

Agreed with the owner on 2026-12-25. Five phases, each with an exit criterion.
**Fixing is phase 3** — the register is not trustworthy enough to fix from until
phases 1 and 2 are done, and §7 is the evidence for that.

| Phase | Work | Exit criterion | State |
|---|---|---|---|
| **0** | Verification tooling | A harness exists and runs green | ~~**done 2026-12-25**~~ — `tools/`, now 17 scenarios, 92 checks |
| **1** | Resolve every UNVERIFIED lead. **No fixes.** | No UNVERIFIED entry left in §1–§5 | ~~**done 2026-12-25**~~ — 21 leads plus §3.7 and §3.8 resolved |
| **2** | Audit the axes never audited | Each axis has entries or is cleared | ~~**done 2026-12-26**~~ — all five axes audited, each with a record below |
| **3** | Fix, batched by verification scenario | Each batch green in the harness and played once | **started 2026-12-26** — §1.4 and §3.19 pulled forward out of band at the owner's direction; the batches below are untouched |
| **4** | Fold what was learned back into `CLAUDE.md` | §4–§6 match the audited behaviour | continuous |

### Phase 1 — closed 2026-12-25

All 21 leads from §3.9 and §4.4 have a verdict, and so do the two entries that
carried an UNVERIFIED status of their own (§3.7, §3.8 — both confirmed, both
undercounted). §6's comment list is the only UNVERIFIED material that remains,
and it is flagged as such in its own header. The tally across passes 4 and 5:

| Outcome | Count |
|---|---|
| Promoted to an entry of its own | 11 leads — §2.13, §2.14, §2.15, §3.13, §3.14, §3.15, §4.6, §4.7, §4.8, §4.9, §4.10, §5.5. Twelve entries, because the tech-effect lead split into §2.14 (the fifteen inert types) and §4.7 (`demoralize`) |
| Confirmed dead, recorded in place | 4 (map coach marks, `#btn-confirm`, `drawTimerInterval`, the `highGround` range) |
| Withdrawn or corrected into §7 | 9 |
| Reclassified as an accepted platform risk | 2 (iOS ITP eviction, Google tile licensing) |

Phase 1 ran entirely on reading plus arithmetic, not on the harness — the two
map-layer leads that pass 4 flagged as harness-unreachable (the population
formulas, the replenish engines) were settled by tracing producers and consumers
instead. **The closure problem in `tools/README.md` is therefore still open**, and
it still blocks Phase 3's economy batch from being verified automatically.
**Superseded 2026-12-26:** `window.onYearAdvance()` is global, so the whole year tick
can be driven and asserted through sessionStorage. The economy batch was.

### Phase 2 — the axes, in order

The read-through found *sites* well and established *mechanisms* badly, which is
what §7 records. These five have never been exercised end to end:

1. ~~**The handoff contract**~~ — **done 2026-12-26**; see below. The 34 `_PTL_SAVE_DENY` keys,
   `HANDOFF_KEYS`, the bfcache snapshot. `CLAUDE.md` §5 is the spec to audit
   against. The harness already covers a slice of this.
2. ~~**The save round trip**~~ — **done 2026-12-26**; see below. Save → export → import → load, including the
   `lostCities` array-to-object migration and `ptlImportSave`'s divergent clamp
   (§3.10).
3. ~~**Combat correctness**~~ — **done 2026-12-26**; see below. §2.1 first, since it governs the AI's whole view of
   the battle, then the class-inconsistent engagement distance and the two damage
   paths that bypass `applyDamage` (`CLAUDE.md` §6).
4. ~~**The year tick as a whole**~~ — **done 2026-12-26**; see below. Rather than the three economy entries found
   inside it (§1.2, §2.2, §2.12).
5. ~~**The tutorial spine**~~ — **done 2026-12-26**; see below. 11 map steps and 16 battle beats, the most tightly
   coupled subsystem in the repo (`CLAUDE.md` §8).

#### Axis 1 — the handoff contract: audited 2026-12-26

Method: enumerate every producer and every consumer of every key in the
protocol, then set-difference them. Not reading the sites — *counting* them.

**Found:** §2.16 (the `aiOverrideTroops` leak, new — and reproduced in the
browser), §2.5's missing producer (pinpointed), and one dead local in
`attackCity` (§4.3). The harness grew a scenario for §2.16 and now runs
**41 passed / 0 failed / 3 known-open / 0 errors across 9 scenarios**.

**Cleared — each of these was checked and holds.** Recorded so the next pass does
not re-derive them:

| Claim in `CLAUDE.md` §5 | Result |
|---|---|
| The battle writes 15 distinct keys | **Holds.** Enumerated from every literal `sessionStorage.setItem` in the file, plus one dynamic call (the `HANDOFF_KEYS` rehydrate). |
| Every transient key is in `_PTL_SAVE_DENY` | **Holds but for `conquestHistory`**, the already-documented gap. It is the only one of the 15 battle-side writes missing from the 34-key list, and the harness carries a `known` check for it. |
| Every deny-list row corresponds to a real key | **One exception: `aiOverrideXp`**, which nothing writes — §2.5. |
| `saveTechEffectsToSession()` before every navigation | **Holds.** Three real navigations to `line-battle.html` (city attack, road battle, city defence); each is preceded by the call 1–3 lines earlier. The `?preview=1` iframe does not need it. |
| Every handoff-consuming block early-returns on `_isPreview` | **Holds.** Exactly three IIFEs read staged state, at the snapshot, the player troops and the enemy/override troops; all three guard on line 1 of the body, and the `aiOverrideTroops` merge is *inside* the third. |
| `HANDOFF_KEYS` covers everything the spawn consumes | **Holds.** The battle `removeItem`s exactly the six keys in the list and no others. `defenseGarr*`, `defenseMode`, `defensePlayerArmyIdx` and `attackingEnemyArmyIdx` are **not** battle-side reads at all — the battle takes `defenseMode` from the URL, and those keys are map→map bookkeeping consumed on return. |
| Road battles must be tested before defence | **Holds** at all three sites that distinguish them. |

**Noted, not filed as entries:**

- The fresh-launch/reload discrimination rests solely on `armyTroops !== null`,
  and `battleHandoffSnap` is never removed. Today that is safe: `attackCity`
  does **not** set `armyTroops` itself, but it has exactly **one** caller, which
  sets it on the line before. A second caller that forgot would silently
  resurrect a previous battle's army instead of failing. A latent trap, like
  §3.11.
- `defenseMode` is written to `sessionStorage` *and* passed as a URL param. Not
  a duplicate source of truth — the battle reads only the param, the map reads
  only the key — but the shared name invites one.

#### Axis 2 — the save round trip: audited 2026-12-26

Method: compare the two engine copies line by line, enumerate every key the map
reads against the deny list in both directions, then **drive the real engine in
the harness** rather than reasoning about it — write → read → mutate → restore →
export → import, with 21 assertions on the result.

**Found:** §2.17 (the AI's momentum and doctrine are constants — a
producer/consumer ordering bug surfaced by the deny-list enumeration, and the
most consequential find of the axis), §3.16 (`meta.v` stamped and never read) and
§3.17 (a failed autosave is silent).

**Corrected:** two claims of mine withdrawn to §7 — the iOS ITP risk *is*
mitigated in the save panel, and `pendingTempleCaptureCity` is a same-load
deferral rather than a cross-session key.

#### Axis 3 — combat correctness: audited 2026-12-26

Method: for each of the three leads, enumerate **every writer and every reader**
of the field in question before reasoning about any one site, then **build the
objects in a running page** and measure, rather than inferring behaviour from the
constructor. Both corrections below came from the measuring half, not the
reading half.

**Found:** §2.1 rewritten from one narrow claim into three divergences, two of
which are live in every battle and were missed for three passes — the AI applies
no health weighting and counts generals in the denominator only, measured at
`ownStrengthFrac` 0.5833 / 0.5833 / 0.3958 against a canonical 1.0000 / 0.0041 /
0.8125. §2.18 (new, and the broadest find of the axis): `isEngaged` carries three
incompatible meanings across ~50 readers, so a move order to archers is largely
inoperative. §2.19 (new): lightning skips the entire damage pipeline including
armor. §3.18 (new): shout pushes write positions with no `isBlocked` check.
Plus one stale comment retired in §6 — the overlay's `_hw`/`_hh` swap question,
already answered by the code above it.

**Corrected:** two of my own claims from earlier this session. The general's
`unitDmg` is not `null` — `createUnit` delegates generals away on its first line
and the object `createGeneral` returns has **no `unitDmg` and no `maxHp` property
at all**. Same observable effect (every formula tests `!= null` loosely) but a
different mechanism, and it is why all four copies carry explicit general
fallbacks. And the §2.1 anchor's two matches are in `_aiComputeBattleState` *and*
`_aiScanWeakSector`, not both in the former.

**Scoped down, deliberately:** `_applyBoltDamage`'s missing `general` branch in
its `maxHp` fallback is a latent trap, not a live bug — the single call site
filters generals out. Recorded as such rather than as a defect.

**Guarded:** `s2-1-ai-strength-view` builds the garrison with the real
`createUnit` and `UNIT_STATS`, pins the arithmetic with three plain checks, and
encodes the two live divergences as `known`. Full run after: **69 passed, 0
failed, 5 known-open, 0 errors, 12 scenarios.**

**Not done:** the third §6 lead — melee queueing hits into `_hits` while cavalry
and the general apply damage immediately, making their strikes frame-order
dependent — is untouched. It belongs with axis 3 and should open the next pass.

#### Axis 4 — the year tick: audited 2026-12-26

Method: read `onYearAdvance` end to end as an **ordered sequence**, list every
statement's reads and writes, then ask of each pair whether a reader runs before
or after the writer it depends on — the §2.17 question, applied to all twelve
steps. Then check the §5 save-safety invariant against every mutation the tick
makes, and finally **drive the real clock in a running page** instead of reasoning
about the crossing arithmetic.

The tick's order, for reference: merc markets → read treasury/tax/arms →
`getEmpireStats()` → income/arrears/desertion/re-flag → temple completion →
write treasury+arms → population growth → **`aiYearTick()`** → +1 XP and write
`armies`/`enemyArmies` → panel refresh → `rollUprisings()` → assemble
`lastYearReport` → `showNewYearReport()`.

**Found:** §1.4 (new, and the most consequential defect the audit has produced):
the year-crossing latch is memory-only while the orbit angle persists, and
`showNewYearReport` autosaves on the firing frame and then stops time — so every
save is parked inside the crossing window and loading one costs a year plus a
complete extra tick. Reproduced end to end through `ptlReadSave` /
`ptlRestoreSnapshot`: a save at 489 BCE became 488 BCE after 300 ms of time, with
a second full report, against a control that ran 2000 ms and 25.6° of orbit with
no change. §3.19 (new): the player is taxed on pre-growth population and the AI
on post-growth, worth about 1.7%/year of income at default settings — filed
despite the size because the two obvious fixes move the economy in opposite
directions. §3.20 (new): three `armies` mutations in the tick persist only
because the XP bump happens to write the array last.

**Checked and holding:** temple completion reads `mapYear` *after* the clock has
decremented and written it, so it completes on the correct year; `rollUprisings`,
`rollMercMarket`, `rollAiMercMarket` and `saveTempleState` all persist their own
state; `bumpUnlocked`'s in-memory mutation is covered by the `saveTempleState`
call in the same guard; the crossing window `SPEED * 1.5` is correctly sized so
at least one frame always lands inside it, and within a single page load the
latch de-bounces properly; there are no early returns between the three `armies`
mutations and their write.

**Guarded:** `s1-4-year-double-advance` seeds an in-window angle, starts the clock
from inside the poll loop and asserts the year held. Its `waitFor` also requires
the angle to have actually moved, so a frame-starved runner reports an ERROR
rather than silently claiming the defect is fixed. Full run after: **70 passed, 0
failed, 7 known-open, 0 errors, 13 scenarios.**

**Cleared — checked and holding.** Two new harness scenarios pin most of it:

| Claim | Result |
|---|---|
| A snapshot restores persistent state faithfully | **Holds**, measured. `s-save-roundtrip` seeds a Persian campaign at 472 BCE, writes slot1, mutates the live state, restores, and asserts 11 values came back — including that strings come back as the *same strings*, since the snapshot is `getItem`/`setItem` and JSON round-trips strings exactly. |
| Transients never reach a slot, and never resurrect | **Holds.** `armyTroops`, `lastBattleResult`, `roadBattle` and `battleFormationReport` are all absent from `meta.data` and absent again after the restore, so no phantom battle resumes. |
| Export → import preserves the slot key and meta shape | **Holds**, through a real `JSON.stringify` → `ptlImportSave` cycle: `ptl.save.slot2` written, `data.treasury` and `faction` intact. |
| The `lostCities` array → object migration | **Holds**, measured by `s-lostcities-migration`: a legacy array is rewritten **in storage**, not just in memory, both names carry over with `null` years, and the migrated form is what reaches a save. |
| The two engine copies stay identical | **Holds for 5 of 6 functions** — `_ptlSaveSlotKey`, `ptlReadSave`, `ptlAnySave`, `ptlRestoreSnapshot` and `ptlLoadSaveAndGo` match. §3.10's name clamp remains the single divergence. |
| A hostile save name cannot inject | **Holds.** Both panels build every row with `createElement` + `textContent` and bind buttons with function references, so §3.10's missing clamp is a cosmetic hole, not a sibling of §1.3. `host.innerHTML=''` is a clear, not an insertion. |
| `newGameSeed` is correctly excluded | **Holds.** Written by `index.html` on New Game, consumed one-shot, deny-listed — so a loaded save skips the Greek army seeding, which is the intent. |
| Every key the map reads is written somewhere | **Holds**, both directions: zero orphan reads, and the seven keys the map writes without reading are all legitimately battle-side (`armyTroops`, `armyXp`, `enemyTroops`, `enemyXp`, `aiOverrideTroops`, `conqueredCityPop`, `techEffects`). |
| Five `lostCities` readers handle both schema forms | **Four of five do** (`CLAUDE.md` said three — corrected). The fifth, in `aiHandleUprisings`, has no `Array.isArray` guard and would silently drop its write, because `JSON.stringify` discards properties set on an array. **Not reachable**: the init pass rewrites storage to the object form before any year tick can run, and the one writer that can emit an array (the conquest branch) runs *earlier in the same handler*. A latent trap like §3.11, not a live bug. |

#### Axis 5 — the tutorial spine: audited 2026-12-26

Method: treat the coupling surface as a **contract between four parties** — the
map tutorial, the battle's combat block, the battle's tutorial block, and the
`ptl.*` keys between them — and check every crossing mechanically rather than
by reading flow. Four sweeps: every step name against every dispatch case;
every DOM id the two tutorials touch against the markup; every member of the
`_btut*` interface against its consumers; every monkey-patched name against how
it is declared.

**Found:** §2.20 (follow-general is dead end to end — the broadest find of the
axis, and the one that reaches furthest outside the tutorial), §3.21 (the
dispatcher is missing `battle-sardis`), §3.22 (the three monkey-patches depend
on `function`-declaration scoping in a `const`-dialect file), §3.23 (the beats'
play order overwrites the array literal), §3.24 (22 duplicated teardown lines),
§3.25 (the tutorial battle cannot be failed — a declared deferral) and §4.11
(three dead interface members).

**Corrected:** four `CLAUDE.md` claims, written up as pass 6 in §7. The modal
one matters most — §7 had been telling the next session to prefer the battle
copy's binding pattern over the map's, when both copies already use it.

**Cleared — checked and holding.** The sweeps were mostly negative, which is the
useful result for a subsystem this coupled:

| Claim | Result |
|---|---|
| Every dispatch case names a real step | **Holds** for all ten. No typos; the gap is the missing eleventh (§3.21), not a misspelled one. |
| Every DOM id the beats poll exists | **25 of 26 hold.** The exception is `#btn-follow-gen` — §2.20. |
| Every DOM id the map tutorial touches exists | **Holds, all 31**, including `arm-s-hoplite` / `arm-v-hoplite`, which are absent from the markup because they are built per-subtype as `'arm-s-' + sub`. Tracing the producer dissolved that one — corollary 2. It does couple the raise-army step to the literal `UNIT_STATS` key `hoplite`. |
| All six `_BTUT_LOCKABLE` selectors exist | **Holds.** |
| `_order`'s ids match the beats | **Holds**, eleven for eleven. |
| The four control-lock mechanisms all exist | **Holds** — `_setPlayerControlsEnabled` (3 call sites), `playerLostControl`, the pre-battle curtain, `_btutApplyLockout`. |
| The post-battle step cannot hang | **Holds**, via `_tutAwaitReplenishThenBrief`'s `waited > 3000` fallback. |
| Saving is unreachable during the walkthrough | **Holds, but not where it looks.** `ptlWriteSave` has no tutorial guard — only `ptlAutoSave` does. What actually blocks it is one CSS rule, `body.ptl-tut-gated #save-btn{ display:none; }`. So the protection is the hard gate's body class, not the engine; `_tutSaveStep` disengages the gate precisely to reveal the button, then `tutComplete` lifts the autosave guard. Grepping `ptlWriteSave` for a guard and finding none proves nothing — corollary 1. |

**Guarded:** `s-tutorial-spine` pins all eleven step names and the index of
`battle-sardis` (the one the battle layer tests for), using the fact that
`TUT_STEPS` is one of the map's five true globals — everything else in the
tutorial is closure-private and unreachable from the harness.
`s-follow-general-dead` loads a real battle page and measures §2.20. Full run
after: **86 passed, 0 failed, 6 known-open, 0 errors, 17 scenarios.**

**Not done:** the walkthrough has not been *played*. Every finding here is
traced or measured against a loaded page, not driven through eleven steps and
sixteen beats by hand. §3.22's hang in particular is reasoned from JS scoping
rules, not observed — though it needs no observation, since the premise
(`window.X` is undefined for a `const`) is not in doubt.

### Phase 3 — fix batches

#### First fixes applied, 2026-12-26 — out of band

Two year-tick findings were fixed immediately rather than waiting for a batch,
at the owner's direction, because §1.4 is a save-integrity defect live on the
published build and §3.19's direction had just been decided.

| Entry | Change | Verified |
|---|---|---|
| **§1.4** | the year-crossing latch is derived from the restored angle instead of defaulting to `false` | in a browser, through the game's own save/load: the game's own boundary autosave no longer costs a year, an in-window restore is suppressed, and an out-of-window crossing **still fires** |
| **§3.19** | population growth moved above `getEmpireStats()`, so the player is taxed on this year's population like the AI | measured: income 486,220 → 491,469 on the same turn, +1.08%, and the report's `totalPop` no longer double-counts |

Three harness scenarios cover them: `s1-4-year-double-advance` (the re-fire is
suppressed; its two `known` flags dropped, and the runner reported them NOW
FIXED), `s1-4-year-still-advances` (**a real crossing still fires** — the
regression that a careless latch fix would cause) and `s3-19-tax-basis` (income
recomputed from the report and compared against both bases). Full run after:
**80 passed, 0 failed, 5 known-open, 0 errors, 15 scenarios.**

**Not played.** Both are verified by driving the real pages in a browser and by
the harness, not by playing a campaign through several years. The remaining
year-tick entry, §3.20, is untouched — it is correct today and positional.

Batched by the scenario that verifies them, not by severity, because the check is
running it:

- **DONE 2026-12-26 — Economy batch** — §1.2 (lost cities keep paying), §2.2 (AI arrears), §2.3
  (uncapped mercenary buying). One scenario: lose a city, then watch the empire
  panel and the AI's treasury and army size over several year ticks. The owner
  has confirmed the AI gets the player's full arrears-and-desertion model, and
  that **temple building stays where it is in the chain** (§2.12).
- **DONE 2027-01-02 — Mid-road jumps** — §3.28.
- **DONE 2027-01-02 — Stuck retreats** — §3.27. Found §3.28 on the way.
- **DONE 2027-01-02 — Road contact with stopped armies** — §3.12. Found §3.27 on the way.
- **DONE 2027-01-01 — Marker size on load and shout push** — §2.15, §3.18.
- **DONE 2027-01-01 — Melee pairing** — §3.13. Its Pass 2 overflow clause was measured and left alone.
- **DONE 2026-12-27 — Escaping batch, plus §2.15** — §3.5 (the battle layer has no escaping helper) and §3.10.
- **DONE 2026-12-27 — AI falls back when outmatched** — §2.17, by a new rule.
- **DONE 2026-12-27 — Defender losses** — §2.5, §2.6 and §2.16.
- **DONE 2026-12-27 — Balance batch** — §2.13 (capital garrisons). Touches both files, since
  `MAP_TROOP_COUNTS` is a mirror.
- **DONE 2026-12-26 — AI strength** — §2.1, and §3.2 in part.
- **DONE 2026-12-26 — City ownership** — §2.21 (AI temples), §2.22 (captured-city
  income and recruiting), §2.23 (retaking a city that rebelled).
- **DONE 2026-12-26 — Cheap wins** — §5.5 (delete two lines), §4.6 (two characters).

**Not an audit axis: faction symmetry.** The Persian-side asymmetries (§2.11,
§2.10) are a confirmed design choice. Do not sweep for them. §2.13 is *not* one
of these — it penalises both capitals.

### Standing instruments

Two already in the game beat adding print statements: the gold `#s` button
(per-class Dealt / Taken / DPS / Hit%) and the `D` key (five debug overlays,
including the engagement readout whose own comments name the author's two
standing suspicions). `CLAUDE.md` §9 has the details, and `tools/README.md` has
the harness.

Before claiming a finding is fixed, say what was actually verified. A
grep-verified edit is not a played-through battle, and the two failure modes are
different. And before trusting a finding, trace what writes the data — §7 shows
that is where this register has gone wrong every time.
