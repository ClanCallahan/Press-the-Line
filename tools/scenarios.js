/* ──────────────────────────────────────────────────────────────────────────
   Press the Line — audit harness scenario registry
   ──────────────────────────────────────────────────────────────────────────
   Data, not code. Each scenario seeds storage, loads a game page in an
   iframe, waits for a readiness expression, optionally runs a setup
   expression, then evaluates a list of check expressions.

   ── READ THIS BEFORE WRITING A CHECK ───────────────────────────────────────

   Everything is evaluated INSIDE the frame via contentWindow.eval(), never by
   property access on contentWindow. Both game files declare top-level state
   with `let`/`const`, which does not become a window property:

       frame._battlePlayerWon          -> undefined   (WRONG, always)
       frame.eval('_battlePlayerWon')  -> null        (correct)

   A check written as a property read compares undefined against undefined and
   passes without testing anything.

   THE TWO LAYERS ARE NOT EQUALLY REACHABLE. Verified 2026-12-25:

   * line-battle.html keeps its state in top-level `let`/`const`, which global
     eval CAN see. `_battlePlayerWon`, `MELEE_RANGE`, `playerSide`,
     `MAP_TROOP_COUNTS`, `_isPreview` all read correctly.

   * ancient-map.html wraps almost everything in
     `window.addEventListener('load', function() { ... })` (opens ~l.568), so
     its campaign state is CLOSURE-PRIVATE and unreachable from eval:
         reachable: L, map, TUT_STEPS, _PTL_SAVE_DENY, and the ptl* save engine
         NOT reachable: armies, treasury, erasedCities, CITY_COORDS, UNIT_STATS,
                        cityDisplayName, esc, getEmpireStats, aiYearTick,
                        advanceAiEconomy, getAiEconomyStats, applyDesertion
     Map-layer checks must therefore assert on OBSERVABLE EFFECTS - the DOM,
     sessionStorage, and the global save engine - not on internal variables.
     This is the main limit on what the harness can currently cover, and the
     reason the economy findings (AUDIT §1.2, §2.2, §2.12) have no scenario yet.

   Scenario fields
   ---------------
   id        unique slug, also the anchor the runner reports
   title     one line, human
   covers    array of AUDIT.md / CLAUDE.md references this guards
   session   object written to sessionStorage before load (JSON-encoded unless
             the key is in RAW_SESSION_KEYS, or starts with 'ptl.')
   local     object written to localStorage, keys auto-prefixed 'ptl.'
   url       page to load, relative to repo root
   waitFor   expression evaluated in the frame until truthy (or timeout)
   setup     optional expression evaluated once after waitFor, before checks
   checks    [{ name, expr, expect, known }]
             `known` marks a check that is EXPECTED TO FAIL because it
             documents an open, recorded defect. It is reported as KNOWN, not
             FAIL, so a red run always means a regression. Give the AUDIT.md
             reference as the value. Remove it when the defect is fixed - if a
             `known` check starts passing, the runner says so.
   ────────────────────────────────────────────────────────────────────────── */

/* Keys the game stores as bare strings rather than JSON. Getting this wrong is
   the easiest way to seed state the game then fails to parse. */
var RAW_SESSION_KEYS = [
  'playerSide', 'difficulty', 'mapYear', 'treasury', 'advancedArms', 'taxRate',
  'salaryArrears', 'armyUidSeq', 'formationIdCounter', 'aiTreasury', 'aiArms',
  'attackingCity', 'attackingArmyIdx', 'conqueredCityPop',
  'lastBattleResult', 'conquestAction', 'conquestNewName', 'conquestHistory',
  'replenishCityOverride', 'enemyTroopsKilled', 'neutralCityYear',
  'orbitAngle', 'gameEndedOutcome'
];

/* Shorthand for "a Leaflet tooltip somewhere on the map reads exactly X". */
function TIP(text) {
  return 'Array.prototype.slice.call(document.querySelectorAll(".leaflet-tooltip"))' +
         '.map(function(t){return t.textContent.trim();}).indexOf(' + JSON.stringify(text) + ') >= 0';
}

var SCENARIOS = [

  /* ── Smoke: do the two big pages boot at all? ───────────────────────────
     A page that throws during init fails every later scenario for a reason
     unrelated to what is being tested. Run these first. */
  {
    id: 'smoke-map-boots',
    title: 'ancient-map.html initialises over HTTP with Leaflet present',
    covers: ['CLAUDE.md §9 (file:// cannot prove this)'],
    session: { playerSide: 'greece', difficulty: 'normal' },
    url: 'ancient-map.html',
    waitFor: 'typeof L !== "undefined" && typeof ptlCampaignSnapshot === "function"',
    checks: [
      { name: 'Leaflet loaded from CDN',  expr: 'typeof L.map',        expect: 'function' },
      { name: 'map object built',         expr: 'typeof map === "object" && map !== null', expect: true },
      { name: 'playerSide survived',      expr: 'sessionStorage.getItem("playerSide")', expect: 'greece' },
      { name: 'cities rendered (>20 tooltips)',
        expr: 'document.querySelectorAll(".leaflet-tooltip").length > 20', expect: true },
      { name: 'save engine is global',    expr: 'typeof ptlCampaignSnapshot', expect: 'function' },
      { name: 'year label painted',
        expr: '/\\d{3}\\s*BCE/.test(document.body.textContent)', expect: true }
    ]
  },
  {
    id: 'smoke-battle-preview',
    title: 'line-battle.html boots in preview mode and stages no battle state',
    covers: ['CLAUDE.md §2 (preview must never read or clear staged state)'],
    session: { playerSide: 'greece', armyTroops: [{ hoplite: 40 }] },
    url: 'line-battle.html?preview=1&from=map&mapType=small&city=Sardis',
    waitFor: 'typeof _isPreview !== "undefined"',
    checks: [
      { name: 'preview flag set',          expr: '_isPreview',           expect: true },
      { name: 'Phaser loaded',             expr: 'typeof Phaser.Game',   expect: 'function' },
      { name: 'tier table intact',         expr: 'Object.keys(MAP_TROOP_COUNTS).join(",")',
        expect: 'small,medium,large,grand,massive,greek,persian' },
      { name: 'armyTroops NOT consumed',   expr: 'sessionStorage.getItem("armyTroops") !== null', expect: true },
      { name: 'no handoff snapshot taken', expr: 'sessionStorage.getItem("battleHandoffSnap") === null', expect: true }
    ]
  },

  /* ── AUDIT §1.1 — the battle verdict must not come from DOM text ─────────
     Both scenarios deliberately reword the verdict panel to what the old
     DOM-substring code would have misread, then assert the outcome anyway. */
  {
    id: 's1-1-verdict-win',
    title: 'A BLUE win is recorded as a win with the verdict panel reworded',
    covers: ['AUDIT §1.1', 'CLAUDE.md §5 handoff rule 5'],
    session: { playerSide: 'greece', armyTroops: [{ hoplite: 40 }] },
    url: 'line-battle.html?from=map&mapType=small&city=Sardis',
    waitFor: 'typeof endBattle === "function" && typeof dismissResults === "function"',
    setup: 'window.__nav=null; window._exitToMap=function(u){window.__nav=u;};' +
           'sessionStorage.removeItem("lastBattleResult");' +
           'endBattle("BLUE","normal");' +
           'document.getElementById("results-verdict").textContent="Triumph at Sardis!";' +
           'dismissResults();',
    checks: [
      { name: 'flag set by producer', expr: '_battlePlayerWon',                           expect: true },
      { name: 'result written',       expr: 'sessionStorage.getItem("lastBattleResult")', expect: 'win' },
      /* An offence win against a city goes to the conquest panel, NOT straight
         back to the map - see dismissResults. Asserting navigation here was a
         harness bug on 2026-12-25; the correct assertion is the panel. */
      { name: 'conquest panel offered, not a map return',
        expr: 'window.__nav === null', expect: true }
    ]
  },
  {
    id: 's1-1-verdict-loss',
    title: 'A RED win is recorded as a loss under victorious copy, and returns to the map',
    covers: ['AUDIT §1.1'],
    session: { playerSide: 'greece', armyTroops: [{ hoplite: 40 }] },
    url: 'line-battle.html?from=map&mapType=small&city=Sardis',
    waitFor: 'typeof endBattle === "function" && typeof dismissResults === "function"',
    setup: 'window.__nav=null; window._exitToMap=function(u){window.__nav=u;};' +
           'sessionStorage.removeItem("lastBattleResult");' +
           'endBattle("RED","normal");' +
           'document.getElementById("results-verdict").textContent="You are victorious!";' +
           'dismissResults();',
    checks: [
      { name: 'flag set by producer', expr: '_battlePlayerWon',                           expect: false },
      { name: 'result written',       expr: 'sessionStorage.getItem("lastBattleResult")', expect: 'loss' },
      { name: 'returned to the map',
        expr: 'String(window.__nav).indexOf("ancient-map.html") === 0', expect: true }
    ]
  },
  {
    id: 's1-1-verdict-rout',
    title: 'A rout verdict is recorded from the winner argument, not the rout copy',
    covers: ['AUDIT §1.1'],
    session: { playerSide: 'greece', armyTroops: [{ hoplite: 40 }] },
    url: 'line-battle.html?from=map&defenseMode=1&mapType=small&city=Sardis',
    waitFor: 'typeof endBattle === "function" && typeof dismissResults === "function"',
    setup: 'window.__nav=null; window._exitToMap=function(u){window.__nav=u;};' +
           'sessionStorage.removeItem("lastBattleResult");' +
           'endBattle("BLUE","rout-red"); dismissResults();',
    checks: [
      { name: 'rout win is a win',    expr: '_battlePlayerWon',                           expect: true },
      { name: 'result written',       expr: 'sessionStorage.getItem("lastBattleResult")', expect: 'win' },
      { name: 'defence win returns to map',
        expr: 'String(window.__nav).indexOf("ancient-map.html") === 0', expect: true }
    ]
  },

  /* ── AUDIT §1.3 — imported-save script injection ─────────────────────────
     Asserted on observable effects only: the map's erasedCities variable is
     closure-private (see the header note). */
  {
    id: 's1-3-injection-blocked',
    title: 'Markup in an erasedCities name is defanged at the parse choke point',
    covers: ['AUDIT §1.3'],
    session: {
      playerSide: 'greece',
      capturedCities: ['Sardis'],
      erasedCities: { Sardis: {
        newName: '<img src=x onerror="window.__PWNED=1">',
        history: '<svg onload="window.__PWNED2=1">'
      } }
    },
    url: 'ancient-map.html',
    waitFor: 'typeof L !== "undefined" && typeof ptlCampaignSnapshot === "function"',
    checks: [
      { name: 'payload did not fire',       expr: 'typeof window.__PWNED === "undefined"',  expect: true },
      { name: 'second payload inert',       expr: 'typeof window.__PWNED2 === "undefined"', expect: true },
      { name: 'no injected <img> in DOM',   expr: 'document.querySelectorAll("img[src=\'x\']").length', expect: 0 },
      { name: 'no injected <svg> in DOM',   expr: 'document.querySelectorAll("svg[onload]").length',    expect: 0 },
      /* The write-back: a payload arriving in an imported save must not be
         carried forward into the next save taken this session. */
      { name: 'stored value defanged',
        expr: '/[<>]/.test(JSON.parse(sessionStorage.getItem("erasedCities")).Sardis.newName)', expect: false },
      { name: 'stored history defanged',
        expr: '/[<>]/.test(JSON.parse(sessionStorage.getItem("erasedCities")).Sardis.history)', expect: false },
      { name: 'snapshot would carry the clean value',
        expr: '/[<>]/.test(JSON.stringify(ptlCampaignSnapshot().erasedCities))', expect: false }
    ]
  },
  {
    id: 's1-3-benign-name-preserved',
    title: 'An ordinary renamed city still renders, and its text is not mangled',
    covers: ['AUDIT §1.3 (the fix must not damage legitimate names)'],
    session: {
      playerSide: 'greece',
      capturedCities: ['Sardis'],
      erasedCities: { Sardis: { newName: 'Nea Hellas', history: 'Razed & rebuilt' } }
    },
    url: 'ancient-map.html',
    waitFor: 'typeof L !== "undefined" && typeof ptlCampaignSnapshot === "function"',
    checks: [
      { name: 'renamed city shows on the map', expr: TIP('Nea Hellas'), expect: true },
      { name: 'original name no longer shown', expr: TIP('Sardis'),     expect: false },
      { name: 'ampersand preserved, not escaped',
        expr: 'JSON.parse(sessionStorage.getItem("erasedCities")).Sardis.history', expect: 'Razed & rebuilt' },
      { name: 'no needless rewrite of a clean name',
        expr: 'JSON.parse(sessionStorage.getItem("erasedCities")).Sardis.newName', expect: 'Nea Hellas' }
    ]
  },

  /* ── Save contract — the deny list must actually hold ──────────────────── */
  {
    /* AUDIT §2.16 - the aiOverrideTroops leak.
       A neutral-city attack stages BOTH enemyTroops (the revolt garrison) and
       aiOverrideTroops (the co-located enemy army). The battle's handoff IIFE
       branches on enemyTroops, so the merge-and-clear in the else half never
       runs: the co-located army is dropped from this fight AND the key survives
       into the next ordinary city attack, where it inflates that garrison.
       Both checks below are `known` - they will flip to NOW PASSING once the
       map's return processing clears the key. */
    id: 's2-16-override-leak',
    title: 'A neutral-city attack leaves aiOverrideTroops staged',
    covers: ['AUDIT §2.16', 'CLAUDE.md §5 rule 1 - the consumer clears the key'],
    session: {
      playerSide: 'greece', mapYear: '499',
      attackingCity: 'Sardis',
      armyTroops: { hoplite: 20 },
      armyXp: { hoplite: [] },
      /* the revolt garrison - presence of this key is what sends the battle
         down the branch that skips the override merge */
      enemyTroops: { saparabara: 16, skirmisher: 7, medianCav: 4 },
      enemyXp: {},
      /* the co-located enemy army attackCity found within 0.15 deg */
      aiOverrideTroops: { immortals: 12, heavyCav: 6 }
    },
    url: 'line-battle.html?from=map&mapType=large&city=Sardis',
    waitFor: 'typeof window._enemyTroops === "object" && window._enemyTroops !== null',
    checks: [
      { name: 'revolt garrison was consumed',
        expr: 'sessionStorage.getItem("enemyTroops") === null', expect: true },
      { name: 'revolt garrison reached the enemy roster',
        expr: '(window._enemyTroops.saparabara|0) === 16', expect: true },
      { name: 'co-located army reached the enemy roster',
        expr: '(window._enemyTroops.immortals|0) === 12', expect: true,
        known: 'AUDIT 2.16 - the enemyTroops branch skips the aiOverrideTroops merge' },
      { name: 'aiOverrideTroops was cleared',
        expr: 'sessionStorage.getItem("aiOverrideTroops") === null', expect: true,
        known: 'AUDIT 2.16 - nothing clears it on this path, so it leaks to the next battle' }
    ]
  },
  {
    /* AUDIT §8 phase 2 axis 2 - the save round trip.
       CLAUDE.md §5: a snapshot is sessionStorage minus _PTL_SAVE_DENY minus
       ptl.*, and the map's init must rebuild from sessionStorage alone. This
       drives the real engine: write -> read -> mutate -> restore. */
    id: 's-save-roundtrip',
    title: 'ptlWriteSave / ptlRestoreSnapshot round-trip keeps campaign state and drops transients',
    covers: ['CLAUDE.md §5 save system', 'AUDIT §8 axis 2'],
    session: {
      playerSide: 'persia', difficulty: 'hard', mapYear: '472',
      treasury: '88000', advancedArms: '41000', taxRate: '14',
      salaryArrears: '2500', armyUidSeq: '9', formationIdCounter: '57',
      armies: [{ cityName: 'Sardis', lat: 38.48, lon: 28.04, troops: { immortals: 12 }, xp: { immortals: [] }, uid: 3 }],
      enemyArmies: [{ cityName: 'Athens', lat: 37.98, lon: 23.73, troops: { hoplite: 20 }, xp: {} }],
      capturedCities: ['Miletus'], lostCities: { Ephesus: 481 },
      cityPopReductions: { Sardis: 1200 }, temples: [],
      /* transients that must NOT survive into the slot */
      armyTroops: { immortals: 12 }, lastBattleResult: 'win',
      battleFormationReport: { blue: {}, red: {} }, roadBattle: '1'
    },
    url: 'ancient-map.html',
    waitFor: 'typeof ptlWriteSave === "function" && typeof ptlRestoreSnapshot === "function"',
    setup:
      'window.__wrote = ptlWriteSave("slot1", "Axis 2 probe");' +
      'window.__meta  = ptlReadSave("slot1");' +
      /* play on: change the live campaign so a successful restore is visible */
      'sessionStorage.setItem("treasury", "1");' +
      'sessionStorage.setItem("mapYear", "401");' +
      'sessionStorage.removeItem("armies");' +
      'ptlRestoreSnapshot(window.__meta.data);' +
      /* export -> import, through a real JSON string */
      'window.__imported = ptlImportSave("slot2", JSON.stringify(window.__meta));' +
      'window.__meta2 = ptlReadSave("slot2");',
    checks: [
      { name: 'write reported success',      expr: 'window.__wrote', expect: true },
      { name: 'meta version stamped',        expr: 'window.__meta.v', expect: 1 },
      { name: 'meta year parsed as a number', expr: 'window.__meta.year', expect: 472 },
      { name: 'meta faction recorded',       expr: 'window.__meta.faction', expect: 'persia' },
      { name: 'meta name clamped to 20',     expr: 'window.__meta.name.length <= 20', expect: true },
      /* persistent state survives the round trip, and as the same strings */
      { name: 'treasury restored',           expr: 'sessionStorage.getItem("treasury")', expect: '88000' },
      { name: 'mapYear restored',            expr: 'sessionStorage.getItem("mapYear")', expect: '472' },
      { name: 'armies restored',             expr: 'JSON.parse(sessionStorage.getItem("armies"))[0].uid', expect: 3 },
      { name: 'arrears restored',            expr: 'sessionStorage.getItem("salaryArrears")', expect: '2500' },
      { name: 'lostCities restored',         expr: 'JSON.parse(sessionStorage.getItem("lostCities")).Ephesus', expect: 481 },
      { name: 'popReductions restored',      expr: 'JSON.parse(sessionStorage.getItem("cityPopReductions")).Sardis', expect: 1200 },
      /* transients excluded from the slot entirely */
      { name: 'armyTroops not in slot',      expr: 'window.__meta.data.hasOwnProperty("armyTroops")', expect: false },
      { name: 'lastBattleResult not in slot', expr: 'window.__meta.data.hasOwnProperty("lastBattleResult")', expect: false },
      { name: 'roadBattle not in slot',      expr: 'window.__meta.data.hasOwnProperty("roadBattle")', expect: false },
      { name: 'formation report not in slot', expr: 'window.__meta.data.hasOwnProperty("battleFormationReport")', expect: false },
      /* and therefore absent after a restore, so no phantom battle resumes */
      { name: 'no phantom armyTroops after restore', expr: 'sessionStorage.getItem("armyTroops") === null', expect: true },
      { name: 'no phantom verdict after restore',    expr: 'sessionStorage.getItem("lastBattleResult") === null', expect: true },
      /* export -> import keeps the slot key format and the meta shape */
      { name: 'import accepted',             expr: 'window.__imported', expect: true },
      { name: 'imported slot key format',    expr: 'localStorage.getItem("ptl.save.slot2") !== null', expect: true },
      { name: 'imported data survives',      expr: 'window.__meta2.data.treasury', expect: '88000' },
      { name: 'imported faction survives',   expr: 'window.__meta2.faction', expect: 'persia' }
    ]
  },
  {
    /* CLAUDE.md §5: lostCities carries an array -> object schema migration.
       The init pass must rewrite storage, not just the in-memory copy, or a
       later writer that assumes the object form corrupts it. */
    id: 's-lostcities-migration',
    title: 'A legacy lostCities array is migrated to the object form in storage',
    covers: ['CLAUDE.md §5 lostCities migration', 'AUDIT §8 axis 2'],
    session: {
      playerSide: 'greece', mapYear: '490', treasury: '50000',
      lostCities: ['Ephesus', 'Miletus']
    },
    url: 'ancient-map.html',
    waitFor: 'typeof ptlCampaignSnapshot === "function" && document.querySelectorAll(".leaflet-tooltip").length > 20',
    setup: 'window.__lc = JSON.parse(sessionStorage.getItem("lostCities") || "null");',
    checks: [
      { name: 'rewritten as an object',   expr: 'window.__lc !== null && !Array.isArray(window.__lc) && typeof window.__lc === "object"', expect: true },
      { name: 'both names carried over',  expr: 'Object.keys(window.__lc).sort().join(",")', expect: 'Ephesus,Miletus' },
      { name: 'migrated years are null',  expr: 'window.__lc.Ephesus === null', expect: true },
      { name: 'migrated form reaches a save', expr: 'Array.isArray(ptlCampaignSnapshot().lostCities ? JSON.parse(ptlCampaignSnapshot().lostCities) : null)', expect: false }
    ]
  },
  {
    id: 'save-denylist-holds',
    title: 'A campaign snapshot excludes transient battle keys and ptl.* keys',
    covers: ['CLAUDE.md §5 save system'],
    session: {
      playerSide: 'greece', mapYear: '499', treasury: '50000',
      /* transient handoff keys that must NOT be captured */
      armyTroops: [{ hoplite: 10 }], lastBattleResult: 'win',
      battleCasualties: { melee: 3 }, conquestHistory: 'razed',
      enemyTroopsKilled: '120', replenishCityOverride: 'Sardis',
      /* sessionStorage-resident ptl.* camera keys, excluded by prefix */
      'ptl.preBattleLat': '38.4', 'ptl.preBattleZoom': '7'
    },
    url: 'ancient-map.html',
    waitFor: 'typeof ptlCampaignSnapshot === "function"',
    setup: 'window.__snap = ptlCampaignSnapshot();',
    checks: [
      { name: 'persistent key captured',    expr: 'window.__snap.hasOwnProperty("playerSide")',       expect: true },
      { name: 'treasury captured',          expr: 'window.__snap.hasOwnProperty("treasury")',         expect: true },
      { name: 'armyTroops excluded',        expr: 'window.__snap.hasOwnProperty("armyTroops")',       expect: false },
      { name: 'lastBattleResult excluded',  expr: 'window.__snap.hasOwnProperty("lastBattleResult")', expect: false },
      { name: 'battleCasualties excluded',  expr: 'window.__snap.hasOwnProperty("battleCasualties")', expect: false },
      { name: 'enemyTroopsKilled excluded', expr: 'window.__snap.hasOwnProperty("enemyTroopsKilled")', expect: false },
      { name: 'replenish override excluded', expr: 'window.__snap.hasOwnProperty("replenishCityOverride")', expect: false },
      { name: 'ptl.* camera excluded',      expr: 'window.__snap.hasOwnProperty("ptl.preBattleLat")', expect: false },
      /* Open gap: conquestHistory is transient but absent from _PTL_SAVE_DENY.
         Narrow in practice because init clears it before a save can be taken,
         but the deny list is the contract and this is a hole in it. */
      { name: 'conquestHistory excluded',   expr: 'window.__snap.hasOwnProperty("conquestHistory")',
        expect: false, known: 'AUDIT §5 handoff gap - conquestHistory is not in _PTL_SAVE_DENY' }
    ]
  },
  /* ── AUDIT §2.1 — the AI reads a different strength than everyone else ──────
     Builds a real `small` Persian garrison plus both generals with the actual
     createUnit / UNIT_STATS, sets blueStartStr / redStartStr exactly as
     _startCountdown does, then calls the AI's own state function. The two
     `known` checks encode the two live divergences: generals land in the
     denominator but not the numerator (c), and there is no health weighting at
     all (b). The plain checks pin the arithmetic so it cannot drift unnoticed. */
  {
    id: 's2-1-ai-strength-view',
    title: 'The AI reads a different strength than the rout check and the HUD',
    covers: ['AUDIT §2.1', 'CLAUDE.md §4 (canonical strength metric)'],
    session: { playerSide: 'greece', armyTroops: [{ hoplite: 10 }] },
    url: 'line-battle.html?from=map&mapType=small&city=Sardis',
    waitFor: 'typeof _aiComputeBattleState === "function" && typeof createUnit === "function"' +
             ' && typeof soldiers === "object" && gameScene && !!gameScene.add',
    setup:
      'window.__sd = function(s){ return s.unitDmg != null ? s.unitDmg' +
      '  : s.kind==="melee"?MELEE_DMG : s.kind==="archer"?ARCHER_DMG' +
      '  : s.kind==="cavalry"?CAVALRY_DMG : s.kind==="general"?GENERAL_DMG : 0; };' +
      'soldiers.length = 0;' +
      'window.__mk = function(team,kind,sub,n){ for(var i=0;i<n;i++){' +
      '  soldiers.push(createUnit(gameScene, 300+i*40, (team==="B"?1000:400), team, kind, sub)); } };' +
      'window.__mk("B","melee","saparabara",5); window.__mk("B","archer","skirmisher",2);' +
      'window.__mk("B","cavalry","medianCav",1); window.__mk("B","general",undefined,1);' +
      'window.__mk("A","melee","hoplite",5); window.__mk("A","archer","toxotai",2);' +
      'window.__mk("A","cavalry","hippeus",1); window.__mk("A","general",undefined,1);' +
      'redStartStr  = soldiers.filter(function(s){return s.team==="B"&&s.alive;})' +
      '  .reduce(function(n,s){return n+window.__sd(s);},0);' +
      'blueStartStr = soldiers.filter(function(s){return s.team==="A"&&s.alive;})' +
      '  .reduce(function(n,s){return n+window.__sd(s);},0);' +
      'window.__full = _aiComputeBattleState(performance.now());' +
      'soldiers.filter(function(s){return s.team==="B";}).forEach(function(s){ s.hp = 1; });' +
      'window.__hurt = _aiComputeBattleState(performance.now());',
    checks: [
      /* Arithmetic pins — these must keep passing. 5x3 + 2x4 + 1x5 = 28 army,
         + GENERAL_DMG 20 = 48 in the denominator. */
      { name: 'redStartStr includes the general',  expr: 'redStartStr',          expect: 48 },
      { name: 'AI numerator excludes the general', expr: 'window.__full.bStr',   expect: 28 },
      { name: 'general carries no unitDmg at all',
        expr: 'typeof soldiers.filter(function(s){return s.team==="B"&&s.kind==="general";})[0].unitDmg',
        expect: 'undefined' },
      /* §2.1(c): at full health with zero casualties the AI should read 1.0. */
      { name: 'own strength is 1.0 at full health, no losses',
        expr: '+window.__full.ownStrengthFrac.toFixed(4)', expect: 1,
        known: 'AUDIT §2.1(c) - generals are in the denominator but not the numerator; reads 0.5833' },
      /* §2.1(b): wounding the whole army to 1 hp must move the reading. */
      { name: 'own strength falls when the whole army is at 1 hp',
        expr: 'window.__hurt.ownStrengthFrac < window.__full.ownStrengthFrac', expect: true,
        known: 'AUDIT §2.1(b) - no health weighting; the reading does not move until units die' }
    ]
  },
  /* ── AUDIT §1.4 — the year latch does not survive a reload ──────────────────
     Seeds the orbit angle INSIDE the crossing window (269.4, 270.6), which is
     exactly where showNewYearReport leaves it: the firing frame writes the
     in-window angle to orbitAngle, autosaves, then stops time. crossedTop has
     no storage key, so on the next load the very first running frame re-fires
     the year.

     waitFor is the only place a scenario can wait, so the ACTION lives there:
     the first poll starts time, later polls return true once ~1.2s has passed
     AND the angle has actually moved. That last conjunct matters — if rAF never
     ticks (a throttled headless frame), waitFor times out and the scenario is
     reported as an ERROR rather than silently claiming the defect is fixed. */
  {
    id: 's1-4-year-double-advance',
    title: 'A reload with the orbit angle inside the crossing window costs a year',
    covers: ['AUDIT §1.4', 'CLAUDE.md §3 (the year tick)'],
    session: { playerSide: 'greece', mapYear: 490, orbitAngle: 269.6 },
    url: 'ancient-map.html',
    waitFor: 'typeof map !== "undefined" && typeof window.toggleTime === "function"' +
             ' && (window.__ytT0 || (window.__ytT0 = (window.toggleTime(), Date.now())))' +
             ' && (Date.now() - window.__ytT0) > 1200' +
             ' && parseFloat(sessionStorage.getItem("orbitAngle")) !== 269.6',
    setup:
      'if (window.isTimeRunning && window.isTimeRunning()) window.toggleTime();' +
      'window.__ytYear   = sessionStorage.getItem("mapYear");' +
      'window.__ytAngle  = parseFloat(sessionStorage.getItem("orbitAngle"));' +
      'window.__ytReport = window.lastYearReport ? window.lastYearReport.year : null;',
    checks: [
      /* Control, inline: 1.2s is ~70 frames at 0.4 deg each, nowhere near a full
         orbit, so the window is the only way the year could have moved. */
      { name: 'no full orbit elapsed (so only the window could fire)',
        expr: 'window.__ytAngle > 269.6 && window.__ytAngle < 330', expect: true },
      { name: 'the year did not advance from an in-window restored angle',
        expr: 'window.__ytYear', expect: '490' },
      { name: 'no new-year report was generated',
        expr: 'window.__ytReport', expect: null }
    ]
  },

  /* The other half of 1.4: suppressing a re-fire must not suppress a REAL
     crossing. Seeded just OUTSIDE the window (268.9, window opens at 269.4),
     so the latch starts false and the year is owed. showNewYearReport stops
     time at the boundary, so at most one crossing can land in the budget.
     waitFor has no time-based escape on purpose: a runner starved of
     animation frames (a hidden tab) then ERRORS rather than reporting a red
     FAIL for a clock it never let run. Two frames at 0.4 deg are enough. */
  {
    id: 's1-4-year-still-advances',
    title: 'A genuine top crossing still advances the year and stops time',
    covers: ['AUDIT §1.4', 'CLAUDE.md §3 (the year tick)'],
    session: { playerSide: 'greece', mapYear: 490, treasury: 100000, taxRate: 8, orbitAngle: 268.9 },
    url: 'ancient-map.html',
    waitFor: 'typeof map !== "undefined" && typeof window.toggleTime === "function"'
             + ' && (window.__yaT0 || (window.__yaT0 = (window.toggleTime(), Date.now())))'
             + ' && sessionStorage.getItem("mapYear") !== "490"',
    setup:
      'window.__yaRunning = !!(window.isTimeRunning && window.isTimeRunning());'
      + 'if (window.__yaRunning) window.toggleTime();'
      + 'window.__yaYear   = sessionStorage.getItem("mapYear");'
      + 'window.__yaAngle  = parseFloat(sessionStorage.getItem("orbitAngle"));'
      + 'window.__yaReport = window.lastYearReport ? window.lastYearReport.year : null;',
    checks: [
      { name: 'the clock actually ran (frames were delivered)',
        expr: 'window.__yaAngle >= 269.4', expect: true },
      { name: 'the year advanced on a real crossing',
        expr: 'window.__yaYear', expect: '489' },
      { name: 'the tick ran and produced a report',
        expr: 'window.__yaReport', expect: 489 },
      { name: 'showNewYearReport paused time at the boundary',
        expr: 'window.__yaRunning', expect: false }
    ]
  },

  /* 3.19: the player's income must be drawn from THIS year's population, the
     same basis aiYearTick has always read live through getEffectiveCityPop.
     calcIncome is floor(pop * 3 * tax/100) and both tech multipliers are
     permanently inert (§2.14), so the expected figure is computable here. */
  {
    id: 's3-19-tax-basis',
    title: "Player income is charged on this year's population, not last year's",
    covers: ['AUDIT §3.19'],
    session: { playerSide: 'greece', difficulty: 'normal', mapYear: 499, treasury: 100000, taxRate: 8 },
    url: 'ancient-map.html',
    waitFor: 'typeof map !== "undefined" && typeof window.onYearAdvance === "function"',
    setup:
      'window.onYearAdvance();'
      + 'if (window.isTimeRunning && window.isTimeRunning()) window.toggleTime();'
      + 'var r = window.lastYearReport || {};'
      + 'window.__tb = { income: r.incomeGold, pop: r.totalPop, growth: r.popGrowth,'
      + '  post: Math.floor(r.totalPop * 3 * 8 / 100),'
      + '  pre:  Math.floor((r.totalPop - r.popGrowth) * 3 * 8 / 100) };',
    checks: [
      { name: 'the tick produced a report with population growth',
        expr: 'window.__tb.growth > 0 && window.__tb.pop > 0', expect: true },
      { name: 'income is charged on the post-growth population',
        expr: 'window.__tb.income === window.__tb.post', expect: true },
      { name: 'income is NOT charged on the pre-growth population',
        expr: 'window.__tb.income === window.__tb.pre', expect: false },
      { name: "report totalPop is not double-counting this year's growth",
        expr: 'window.__tb.pop > window.__tb.growth', expect: true }
    ]
  },

  /* Axis 5. The tutorial step vocabulary is the only part of the map's
     tutorial reachable from outside its load handler: TUT_STEPS is a true
     global, everything else is closure-private. Pinning the spine catches a
     reorder or rename, which would strand the step dispatch and every
     `=== 'step-name'` guard with no error. */
  {
    id: 's-tutorial-spine',
    title: 'The guided-tutorial step spine is the documented 11-step order',
    covers: ['AUDIT §3.21', 'CLAUDE.md §5 (ptl.tutorialStep vocabulary)'],
    session: { playerSide: 'greece' },
    url: 'ancient-map.html',
    waitFor: 'typeof TUT_STEPS !== "undefined"',
    checks: [
      { name: 'eleven steps, in order',
        expr: 'TUT_STEPS.join(",")',
        expect: 'intro-popup,raise-army,merge-with-miletus,advance-time-merge,'
              + 'attack-sardis,advance-time-sardis,battle-sardis,post-battle,'
              + 'set-tax,build-temples,closing' },
      { name: 'battle-sardis is the handoff step the battle layer tests for',
        expr: 'TUT_STEPS.indexOf("battle-sardis")', expect: 6 },
      { name: 'the terminal values are outside the spine',
        expr: 'TUT_STEPS.indexOf("done") < 0 && TUT_STEPS.indexOf("skipped") < 0',
        expect: true }
    ]
  },

  /* Axis 5. Follow-general: the button it was bound to is gone from the UI,
     so toggleFollowGeneral has no caller, isFollowing is permanently false,
     getFollowTarget always returns null at its three live call sites, and the
     `followGeneral` coach mark can never fire (its guard needs the button).
     The first check is `known`: restoring the button should report NOW FIXED. */
  {
    id: 's-follow-general-dead',
    title: 'Follow-general has no control, so the whole feature is unreachable',
    covers: ['AUDIT §2.20'],
    session: { playerSide: 'greece', armyTroops: [{ hoplite: 40 }] },
    url: 'line-battle.html?preview=1&from=map&mapType=small&city=Sardis',
    waitFor: 'typeof _isPreview !== "undefined" && typeof followingGeneral !== "undefined"',
    checks: [
      { name: 'the follow-general button exists in the battle UI',
        expr: 'document.getElementById("btn-follow-gen") !== null', expect: true,
        known: 'AUDIT §2.20 - removed from the UI; toggleFollowGeneral lost its only caller' },
      { name: 'the handler itself is still present (so the fix is a binding, not a rewrite)',
        expr: 'typeof toggleFollowGeneral', expect: 'function' },
      { name: 'getFollowTarget is still wired into movement',
        expr: 'typeof getFollowTarget', expect: 'function' },
      { name: 'nothing can have set the follow flag',
        expr: 'followingGeneral', expect: false }
    ]
  },

  /* 4.6: an SVG points attribute written with U+2212 minus signs is rejected
     whole, so the pediment had zero usable points and drew nothing. */
  {
    id: 's4-6-pediment-draws',
    title: 'The title-screen temple pediment has a real triangular area',
    covers: ['AUDIT §4.6'],
    session: {},
    url: 'index.html',
    waitFor: 'document.readyState === "complete" && document.querySelectorAll("polygon").length > 5',
    setup:
      'window.__ped = Array.prototype.slice.call(document.querySelectorAll("polygon"))'
      + '.filter(function(p){ return /^(0|10),20 170,/.test(p.getAttribute("points")); });'
      + 'window.__box = window.__ped.map(function(p){ var b = p.getBBox(); return b.width + "x" + b.height; });',
    checks: [
      { name: 'both pediment polygons exist', expr: 'window.__ped.length', expect: 2 },
      { name: 'both parse to full-size triangles',
        expr: 'window.__box.join(",")', expect: '340x80,320x68' },
      { name: 'no polygon on the page has an unparseable points list',
        expr: 'Array.prototype.slice.call(document.querySelectorAll("polygon"))'
              + '.filter(function(p){ return /[^0-9eE+\\-., \\t\\r\\n]/.test(p.getAttribute("points")); }).length',
        expect: 0 }
    ]
  },

  /* 5.5: updateHUD lost two unused unit counts. What the side bars must keep
     doing is weigh every unit by the share of its soldiers still alive, so pin
     that. Setup and checks run in one synchronous turn: no frame sees the stubs. */
  {
    id: 's5-5-strength-bars',
    title: 'The side strength bars fall with soldiers lost, not just with units lost',
    covers: ['AUDIT §5.5', 'CLAUDE.md §4 (canonical strength metric)'],
    session: { playerSide: 'greece', armyTroops: { hoplite: 10 } },
    url: 'line-battle.html?from=map&mapType=small&city=Sardis',
    waitFor: 'typeof updateHUD === "function" && typeof soldiers === "object" && !!document.getElementById("bar-blue-fill")',
    setup:
      'window.__hud = (function(){'
      + ' var keep = soldiers.slice(), k = [battleStarted, battleOver, blueStartStr, redStartStr];'
      + ' function u(t, hp, on){ return { team:t, kind:"melee", alive:on !== false, hp:hp, maxHp:600, unitDmg:6 }; }'
      + ' function read(){ updateHUD(); return document.getElementById("lbl-blue").textContent + "/" + document.getElementById("lbl-red").textContent; }'
      + ' var out = {};'
      + ' try { battleStarted = true; battleOver = false; blueStartStr = 12; redStartStr = 12;'
      + '  soldiers.length = 0; soldiers.push(u("A",600), u("A",600), u("B",600), u("B",600)); out.full = read();'
      + '  soldiers[0].hp = 300; out.hurt = read();'
      + '  soldiers[2].alive = false; out.dead = read();'
      + '  out.height = document.getElementById("bar-blue-fill").style.height;'
      + ' } finally { soldiers.length = 0; keep.forEach(function(s){ soldiers.push(s); });'
      + '  battleStarted = k[0]; battleOver = k[1]; blueStartStr = k[2]; redStartStr = k[3]; }'
      + ' return out; })();',
    checks: [
      { name: 'both bars full with nobody lost',          expr: 'window.__hud.full',   expect: '100%/100%' },
      { name: 'half of one of two units lost costs 25%',  expr: 'window.__hud.hurt',   expect: '75%/100%' },
      { name: 'one of two units destroyed costs 50%',     expr: 'window.__hud.dead',   expect: '75%/50%' },
      { name: 'the bar height matches its label',         expr: 'window.__hud.height', expect: '75%' }
    ]
  }
];

if (typeof window !== 'undefined') { window.SCENARIOS = SCENARIOS; window.RAW_SESSION_KEYS = RAW_SESSION_KEYS; }
