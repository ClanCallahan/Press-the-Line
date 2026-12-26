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

Three passes so far. **Twelve claims from earlier drafts did not survive them**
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

**Status vocabulary.** `CONFIRMED` means "the mechanism was traced in the
source" — not "observed in play". `FIXED` means the change is committed *and*
exercised in a running browser, with what was exercised stated in the entry.
Where an entry says neither, assume it has not been run.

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
**CONFIRMED (re-verified).** `ancient-map.html`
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

## 2. S2 — silently wrong

### 2.1 The AI scores subtype-less units as zero strength
**CONFIRMED.** `line-battle.html`
Anchor: `(s.unitDmg != null ? s.unitDmg : s.dmg) || 0` (**2 matches**, both in
`_aiComputeBattleState`)

`CLAUDE.md` §4 names Σ(`unitDmg` × hp/maxHp) as the canonical strength metric
with four consumers. Three of them fall back to the class default
(`MELEE_DMG` / `ARCHER_DMG` / `CAVALRY_DMG` / `GENERAL_DMG`) when `unitDmg` is
null — anchors `function unitDmgRating(s)` and `function _startDmg(s)`. The
AI's copy falls back to **`s.dmg`**, a field `createUnit` never sets (it sets
`unitDmg`), so `|| 0` yields zero.

The comment above `unitDmgRating` states the requirement the AI copy breaks:
"Must match the rout check … Falls back to class defaults for legacy/free-play
spawns."

*Failure:* in any battle containing units spawned without a subtype
(free-play / sandbox), the HUD bars and the rout check see real strength while
the AI sees zero on both sides. Its order state machine, fallback threshold and
flank decisions all run on that wrong view.

### 2.2 An AI salary shortfall is forgiven instead of becoming arrears
**CONFIRMED, scope corrected twice (2026-12-24, 2026-12-25).** `ancient-map.html`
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
**CONFIRMED, magnitude corrected 2026-12-24.** `ancient-map.html`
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
**CONFIRMED.** `line-battle.html`
Anchor: `aiOverrideXp` (read at two sites; **never written anywhere in the
repo** — its only occurrence in `ancient-map.html` is inside `_PTL_SAVE_DENY`)

The merge branch's own comment states the intent: "preserves ids so the battle
report can be applied back to the defending enemy army." Since nothing writes
the key, that branch is dead and the ids are never carried.

*Failure:* attack a city with an enemy army stationed on it and that army enters
the battle as id-less formations. Its casualties cannot be written back by id,
so the army survives the fight intact on the campaign map.

### 2.6 `attackCity` can inherit a stale enemy stack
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

### 2.7 Every extra troop shares the last formation slot
**CONFIRMED.** `line-battle.html`
Anchor: `ss[Math.min(i, ss.length - 1)]`

`_assignSlots` clamps the slot index. When the selection is larger than the
generated slot list, every surplus soldier is assigned the same final slot and
they stack on one point.

### 2.8 Split armies carry no `uid`
**CONFIRMED.** `ancient-map.html`
Anchors: `var detach = { cityName: srcArmy.cityName` and
`function ensureArmyUid(a)`

`splitArmyTroops` builds `{ cityName, lat, lon, troops, xp }` with no `uid`, and
`confirmSplitArmy` pushes it straight into `armies`. A repair helper,
`ensureArmyUid`, exists — with **exactly one caller**, on the levy path — so it
is not wired into the split path it would fix.

### 2.9 `burnTemple` is free, instant and unconfirmed
**CONFIRMED.** `ancient-map.html`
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
**CONFIRMED.** `line-battle.html`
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

### 3.7 The general's deployment preview passes `(w, h)`
**UNVERIFIED.** `line-battle.html`

Recorded during the read: melee, archer and `revealLines` all pass `(h, w)`; the
general's path passes `(w, h)`. Not re-checked — confirm the call signatures on
both sides before acting.

### 3.8 Three non-matching separation implementations
**UNVERIFIED.** `line-battle.html`

Recorded during the read, alongside `allies.some(...)` full scans inside
`moveUnit` (the performance half of this is confirmed in §5.1). The claim that
the three implementations differ behaviourally has not been re-checked.

### 3.9 Remaining unverified correctness notes
**UNVERIFIED.** Recorded during the read-through, mechanism not re-checked.
Treat each as a lead, not a finding — §7 shows that roughly one in five of these
does not survive contact with the code.

- Pass-2 Y-sort assumes world axes (`line-battle.html`).
- `safePos`'s worst case is unbounded (`line-battle.html`).
- `VARIANT_VISUAL` diverges from `hasBowSub` / `hasJavelinSub`
  (`line-battle.html`).
- Three disagreeing population formulas (`ancient-map.html`).
- Five replenish implementations, one of them dead (`ancient-map.html`);
  the dead one is confirmed at §4.1.
- Mercenaries can be healed above their cap (`ancient-map.html`).
- `getTechEffects` relies on a hoisting guard (`ancient-map.html`).
- `gameEndedOutcome` is written into save snapshots (`ancient-map.html`).
- Capital-tier garrisons are smaller than `'massive'` (`ancient-map.html`).
- 14 effect types are supported, 6 reachable; `demoralize` and the Arsenal are
  wired but unreachable (`ancient-map.html`).
- The map's tutorial binds via `onclick` **attribute strings** and calls
  `removeAttribute('onclick')`, destroying handlers. `CLAUDE.md` §7 already
  tells you to prefer the battle copy's `addEventListener` pattern.
- `index.html`'s SVG contains a literal U+2212 minus sign.
- iOS Safari ITP can evict `localStorage` after 7 days, taking saves with it.
- Google satellite tiles are scraped with no API key and the attribution control
  hidden — a licensing exposure, not a defect.

### 3.10 `ptlImportSave`'s name clamp diverges between the two copies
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
**CONFIRMED, severely narrowed on 2026-12-24.** `ancient-map.html`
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

### 4.4 Dead data and vestigial structure (UNVERIFIED)

Recorded during the read; counts not re-checked.

- `highGround` is only ever `'rear'` or `'none'`, so ~30 lines of mid/top/bottom
  branches are unreachable; `basin.at` is never `'TL'`.
- Every terrain renderer draws a top-band mountain range that the city proxy
  then drops — ~175 lines of drawing.
- Five renderers `push(null)` into `_terrainObjects`; `const W2 = W, H2 = H` is
  vestigial.
- The same per-class troop summation is written twice, 60 lines apart, in
  `getAIFormations` and `startDrawTimer`; `startDrawTimer` no longer times
  anything and `drawTimerInterval` survives the removed timer.
- `updateHUD` computes `bAlive` / `rAlive` and never uses them.
- `_drawSpearGfx`'s `frontShift`; `#btn-confirm`; the intro's prologue CSS.
- The map's own coach marks are disabled by an unconditional `return`, which is
  why the battle layer is `ptl.seenTips`'s only writer in practice.

### 4.5 Duplicate `CITY_COORDS` keys — HARMLESS
**CONFIRMED, downgraded.** `ancient-map.html` — anchor `'Gordion':'39.65,32'`
(**2 matches**)

`Gordion` and `Ancyra` each appear twice in `CITY_COORDS`, with **identical
values** both times. The later literal silently wins and nothing changes. Tidy
it when touching the table; it is not a defect.

### 4.6 The title screen's temple pediment never renders
**CONFIRMED by browser console 2026-12-25.** `index.html`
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
**CONFIRMED.** `line-battle.html` — anchor
`_frameCount - _aiState.lastTickFrame < tickFrames`

`tickEnemyAI` throttles on **frame count** (`tacticalTickFrames`, 30), not
elapsed time. At 120 Hz the AI re-plans four times as often as at 30 Hz. Same
class of bug as §5.2, opposite layer.

### 5.4 `drainCorpseStamps` uses `Array.prototype.shift()`
**CONFIRMED.** `line-battle.html` — anchor `_corpseStampQueue.shift()`

O(n) per call on the corpse queue. Use an index cursor instead.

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

---

## 8. Suggested audit order

The codebase is too large to audit on every axis at once. Ordered by the
evidence in the code itself, and revised after the 2026-12-24 pass thinned the
S1 tier to three.

1. ~~**The handoff**~~ — **done 2026-12-25** (§1.1). The flipped-outcome risk is
   closed; the rest of the handoff contract (`CLAUDE.md` §5) is still unaudited.
2. ~~**Escaping**~~ — **done 2026-12-25** (§1.3), reproduced then fixed at the
   ingestion choke point. §3.5 (the battle layer has no escaping helper at all)
   and §3.10 (the import clamp diverges between the two copies) remain open.
3. **Economy bookkeeping** — §1.2 (lost cities keep paying), then the AI arrears
   gap at §2.2 and the spending-chain order at §2.12, both of which the owner has
   confirmed as gaps to close. Year-tick / empire-panel work sharing one
   verification scenario: lose a city, then watch the empire panel and the AI's
   treasury and army size over several year ticks.
4. **Combat correctness** — §2.1 first, since it governs the AI's whole view of
   the battle, then the class-inconsistent engagement distance and the two
   damage paths that bypass `applyDamage` (`CLAUDE.md` §6).
5. **Performance** — §5.2 is the highest-impact single fix; §5.1 is the biggest
   structural one.

**Not an audit axis: faction symmetry.** The Persian-side asymmetries (§2.11,
§2.10) are a confirmed design choice. Do not sweep for them.

Two instruments already in the game beat adding print statements: the gold `#s`
button (per-class Dealt / Taken / DPS / Hit%) and the `D` key (five debug
overlays, including the engagement readout whose own comments name the author's
two standing suspicions). `CLAUDE.md` §9 has the details.

Before claiming a finding is fixed, say what was actually verified. A
grep-verified edit is not a played-through battle, and the two failure modes are
different. And before trusting a finding, trace what writes the data — §7 shows
that is where this register has gone wrong every time.
