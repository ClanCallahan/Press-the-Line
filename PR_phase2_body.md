Phase 2 of the audit, axis 1 of 5: the map<->battle handoff contract.

The method was counting rather than reading — enumerate every producer and
every consumer of every key in the protocol, then set-difference them. That
surfaced one defect that no single site reveals.

## New: §2.16 — `aiOverrideTroops` leaks past a neutral-city attack

Reproduced in a running browser, not only read. Three parts, each of which
looks correct in isolation:

- `attackCity` writes `aiOverrideTroops` whenever an enemy army sits within
  0.15° of the target city. It is the only writer.
- The battle's handoff IIFE branches on **`enemyTroops` being present**, not on
  `defenseMode`, and the merge-and-clear lives in the `else` half. Any launch
  that stages `enemyTroops` skips it.
- Only the road-battle launch clears the key — with a comment showing this class
  of bug was hit before. The city-defence launch does not, and the map's return
  processing clears 25 keys but not this one.

For an attack the branch is taken only at a **revolted city**, the one attack
path that also stages a garrison. Two failures follow from the one cause: the
co-located enemy army is silently dropped from that battle, and the stale key
inflates the garrison of the next ordinary city attack — `AI_MELEE_COUNT` /
`AI_ARCHER_COUNT` / `AI_CAV_COUNT` included, so it reaches AI placement and
spawn counts, not just the roster. It cannot reach a save; the key is in
`_PTL_SAVE_DENY`.

## §2.5 gains its producer

Independently re-derived: `aiOverrideXp` was the one `_PTL_SAVE_DENY` row that
nothing writes. The co-location scan copies `a.troops` and never touches
`a.xp`, so co-located enemy formations arrive id-less and their casualties
cannot be written back. Two lines in that same loop fix it — the consuming half
already exists and is correct.

## Harness

New scenario `s2-16-override-leak`. Seeded with a 16/7/4 revolt garrison plus
12 immortals and 6 heavy cavalry: `enemyTroops` is consumed and `saparabara`
arrives as 16, but `immortals` arrives as **0** and `aiOverrideTroops` survives
in storage. Both halves of the failure reproduce.

Run: **41 passed, 0 failed, 3 known-open, 0 errors across 9 scenarios.** The two
new checks are tagged `known`, so they flip to NOW PASSING when the defect is
fixed rather than silently passing.

## Cleared, and recorded so the next pass does not re-derive it

Seven claims in `CLAUDE.md` §5 were checked and hold: the 15 battle-side writes,
deny-list coverage (only the already-known `conquestHistory` gap),
`saveTechEffectsToSession()` before all three navigations, `_isPreview` guards on
all three consuming IIFEs, `HANDOFF_KEYS` completeness, and road-before-defence
ordering. Also established: `defenseGarr*` and `defenseMode` are not battle-side
reads at all — the battle takes `defenseMode` from the URL, and those keys are
map-to-map bookkeeping consumed on return.

Two latent traps noted without filing as entries: the fresh-launch/reload
discrimination rests on `armyTroops` alone and `attackCity` does not set it (its
single caller does, on the line before); and `defenseMode` exists as both a
sessionStorage key and a URL param, read by different sides.

## §2.14 settled by the owner

Downgraded from S2 to S4 and marked **BY DESIGN**. The Gods contribute nothing
to the economy and the stat/economy half of the effects object is vestigial —
kept rather than deleted, because a planned rework of the general's circle may
revive some of it. `CLAUDE.md` §3 now warns against "restoring" a missing
economy tech on the assumption it was lost.

The **Arsenal** is carved out as still open: unlike the zeroed fields it is a
complete user-facing subsystem (placement flow, a persistent `armoryCity_<side>`
key, an AI build branch, an empire-panel row, a +50% arms bonus in both
economies), and it is economy rather than general-bar, so the circle rework will
not revive it.

No game-logic file changed in this PR — the only non-documentation change is the
new harness scenario.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
