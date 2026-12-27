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
     The year tick is the way round it: window.onYearAdvance() and
     window.lastYearReport ARE global, so seed an economy, run a year, and
     assert on what was saved (see the s1-2, s2-2 and s2-3 scenarios).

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
  'salaryArrears', 'aiSalaryArrears', 'armyUidSeq', 'formationIdCounter', 'aiTreasury', 'aiArms',
  'attackingCity', 'attackingArmyIdx', 'conqueredCityPop',
  'lastBattleResult', 'conquestAction', 'conquestNewName', 'conquestHistory',
  'replenishCityOverride', 'enemyTroopsKilled',
  'orbitAngle', 'gameEndedOutcome'
];

/* Shorthand for "a Leaflet tooltip somewhere on the map reads exactly X". */
function TIP(text) {
  return 'Array.prototype.slice.call(document.querySelectorAll(".leaflet-tooltip"))' +
         '.map(function(t){return t.textContent.trim();}).indexOf(' + JSON.stringify(text) + ') >= 0';
}
/* n formation records at hpRem of hpCap; `unpaid` as setUnpaidFlag writes it. */
function XP(n, hpRem, hpCap, unpaid) {
  var out = [];
  for (var i = 0; i < n; i++) out.push({ id: 'h' + n + '_' + i, xp: 0, kills: 0, hpRem: hpRem, hpCap: hpCap, unpaid: !!unpaid });
  return out;
}

/* One year with the empire panel open, then the figures the player would see. */
var LOST_CITY_SETUP =
  'document.getElementById("empire-panel").style.display = "flex";'
  + 'window.onYearAdvance(); if (window.isTimeRunning && window.isTimeRunning()) window.toggleTime();'
  + 'var r = window.lastYearReport;'
  + 'window.__lc = { pop: r.totalPop, income: r.incomeGold, arms: r.incomeArms, growth: r.popGrowth,'
  + '  panel: +document.getElementById("emp-total-pop").textContent.replace(/[^0-9]/g, ""),'
  + '  red: JSON.parse(sessionStorage.getItem("cityPopReductions")) };';

/* AUDIT 2.21 / 2.22. The player (Greece) holds every Persian native in the
   first two, so Miletus is the only city the AI could be paid by. Math.random
   is pinned so no city can rise up during the tick. */
var ALL_PERSIAN = ['Persepolis','Susa','Babylon','Nineveh','Sardis','Pasargadae','Ecbatana',
  'Gordion','Ancyra','Tarsus','Antioch','Damascus','Tyre','Sidon','Gaza',
  'Memphis','Harran','Ctesiphon','Abdera','Byzantium','Aenus','Perinthos','Abydos','Sinope','Perge','Kelainai',
  'Komana','Mazaka','Trapezous','Thospia','Thapsacus','Melitene','Halab','Mardin',
  'Arbela','Gazaka','Ragai','Sameria','Hierosolyma','Pelousion','Sais','Ammonion','Kyrene','Barke','Tema','Doumaitha',
  'Gabai','Hormozeia','Hekatompylos','Zadrakarta','Karmana','Poura','Phrada','Bam',
  'Rambakia','Pattala','Sindomana','Taxila','Peukela','Ortospana','Kapisa',
  'Arakhotoi','Artakoana','Sousia','Margos','Drapsaka','Zariaspa','Nautaka','Marakanda','Kyroupolis',
  'Orkhoe','Elath','Me-Turan','Yasatis',
  'Xanthos','Cyzicus','Pelopia','Rhodes','Troy','Assos'];
var NO_RECRUIT = { momentum: 0, doctrine: 'consolidating', strikeArmyIdx: -1, raidArmyIdx: -1, lastChokeKeys: [], recruitCooldown: { Miletus: 5 } };
function OWNERSHIP_SCENARIO(id, title, covers, extra, checks) {
  var session = { playerSide: 'greece', difficulty: 'normal', mapYear: 490, treasury: 100000, taxRate: 8,
                  aiTreasury: 0, aiArms: 0, cityPopReductions: { Miletus: -100000000 },
                  enemyArmies: [{ cityName: 'Miletus', lat: 37.52, lon: 27.28, faction: 'P', role: 'garrison',
                                  troops: { saparabara: 1 }, xp: { saparabara: XP(1, 500, 500) } }] };
  Object.keys(extra).forEach(function (k) { session[k] = extra[k]; });
  return {
    id: id, title: title, covers: covers, session: session,
    url: 'ancient-map.html',
    waitFor: 'typeof map !== "undefined" && typeof window.onYearAdvance === "function"',
    setup:
      'var _r = Math.random; Math.random = function(){ return 0.999; };'
      + 'try { window.onYearAdvance(); } finally { Math.random = _r; }'
      + 'if (window.isTimeRunning && window.isTimeRunning()) window.toggleTime();'
      + 'window.__ow = { gold: +sessionStorage.getItem("aiTreasury"), arms: +sessionStorage.getItem("aiArms"),'
      + '  pop: window.lastYearReport.totalPop,'
      + '  men: JSON.parse(sessionStorage.getItem("enemyArmies")).reduce(function(m, a){'
      + '    m[a.cityName] = (m[a.cityName] || 0) + Object.keys(a.troops).reduce(function(n, k){ return n + a.troops[k]; }, 0); return m; }, {}),'
      + '  temples: JSON.parse(sessionStorage.getItem("temples") || "[]").map(function(t){ return t.city; }) };',
    checks: checks
  };
}

/* AUDIT 2.23. The player is Persia: only Persian-held cities rebel. */
function REBEL_SCENARIO(id, title, extra, waitFor, checks) {
  var session = { playerSide: 'persia', difficulty: 'normal', mapYear: 490, treasury: 100000, taxRate: 8 };
  Object.keys(extra).forEach(function (k) { session[k] = extra[k]; });
  return { id: id, title: title, covers: ['AUDIT §2.23'], session: session,
           url: 'ancient-map.html', waitFor: waitFor, checks: checks };
}

/* See the comment above the first s2-3 scenario for the fixture. */
function MERC_SCENARIO(id, title, aiArms, mithraTemples, checks) {
  var empty = {}, temples = [];
  var greek = ['Athens','Sparta','Corinth','Thebes','Delphi','Olympia','Argos',
    'Marathon','Thermopylae','Larissa','Miletus','Ephesus',
    'Smyrna','Halicarnassus','Samos','Lesbos','Chalcis',
    'Elis','Patrae','Thurmum','Thyreum','Ambracia','Aigai','Apollonia','Therma','Atarneus'];
  greek.forEach(function (n) { empty[n] = 1000000000; });
  for (var i = 0; i < mithraTemples; i++)
    temples.push({ tid: 'h' + i, god: 'mithra', city: ['Susa', 'Babylon'][i], slot: 0, status: 'complete', completeYear: 495, kind: 'build' });
  return {
    id: id, title: title, covers: ['AUDIT §2.3'],
    session: { playerSide: 'persia', difficulty: 'normal', mapYear: 490, treasury: 100000, taxRate: 8,
               aiTreasury: 50000000, aiArms: aiArms, cityPopReductions: empty, temples: temples,
               enemyArmies: [{ cityName: 'Athens', lat: 37.98, lon: 23.73, faction: 'G', role: 'garrison',
                               troops: { hoplite: 10 }, xp: { hoplite: XP(10, 600, 600) } }] },
    url: 'ancient-map.html',
    waitFor: 'typeof map !== "undefined" && typeof window.onYearAdvance === "function"',
    setup:
      'var _r = Math.random; Math.random = function(){ return 0.999; };'
      + 'try { window.onYearAdvance(); } finally { Math.random = _r; }'
      + 'if (window.isTimeRunning && window.isTimeRunning()) window.toggleTime();'
      + 'window.__mk = JSON.parse(sessionStorage.getItem("aiMercMarket"));'
      + 'window.__mc = {}; JSON.parse(sessionStorage.getItem("enemyArmies")).forEach(function(a){'
      + ' Object.keys(a.troops).forEach(function(k){ if (k !== "hoplite") window.__mc[k] = (window.__mc[k] || 0) + a.troops[k]; }); });',
    checks: checks
  };
}


/* §2.13. Deploys a real battle at a capital and counts what reaches the field.
   The page is stepped by hand so a hidden tab cannot stall the spawn queue. */
function CAPITAL_FIELD(id, mapType, city, side, sub) {
  var army = {}; army[sub] = 9;
  return {
    id: id, title: 'All 180 garrison units of ' + city + ' reach the field', covers: ['AUDIT §2.13'],
    session: { playerSide: side, armyTroops: army },
    local: { seenBattleBriefing: true, showCoachMarks: false },
    url: 'line-battle.html?from=map&mapType=' + mapType + '&city=' + city,
    waitFor: 'typeof gameScene === "object" && gameScene && !!gameScene.add && gameScene.sys.isActive() && (function(){' +
      'if (!window.__c) { window.__c = 1; window.__t = 1000; game.loop.stop(); if (!(gameScene._aiMeleeStrokes||[]).length) startDrawTimer();' +
      '  _abilitiesChosenForThisBattle = true; commitBattle(); }' +
      'for (var i = 0; i < 20 && !battleStarted; i++) gameScene.sys.step(window.__t += 16.7, 16.7);' +
      'return battleStarted; })()',
    setup:
      'window.__r = soldiers.filter(function(s){ return s.team === "B" && s.kind !== "general"; });' +
      'window.__n = function(k){ return window.__r.filter(function(s){ return s.kind === k; }).length; };',
    checks: [
      { name: '100 melee',   expr: 'window.__n("melee")',   expect: 100 },
      { name: '50 ranged',   expr: 'window.__n("archer")',  expect: 50 },
      { name: '30 cavalry',  expr: 'window.__n("cavalry")', expect: 30 },
      { name: 'every unit stands on the field, clear of the city',
        expr: 'window.__r.filter(function(s){ return s.container.x < NO_MAN_X1 || s.container.x > W - CITY_STRIP_DEPTH || s.container.y < 0 || s.container.y > H; }).length', expect: 0 },
      { name: 'no two units of a kind share a spot',
        expr: 'window.__r.filter(function(a,i){ return window.__r.some(function(b,j){ return j > i && a.kind === b.kind && Math.hypot(a.container.x-b.container.x, a.container.y-b.container.y) < 12; }); }).length', expect: 0 },
      { name: 'the cavalry wings start clear of the infantry line',
        expr: 'window.__r.filter(function(a){ return a.kind === "cavalry" && window.__r.some(function(b){ return b.kind === "melee" && Math.hypot(a.container.x-b.container.x, a.container.y-b.container.y) < 24; }); }).length', expect: 0,
        known: 'AUDIT §3.26' },
      { name: 'the player army is unaffected',
        expr: 'soldiers.filter(function(s){ return s.team === "A" && s.kind !== "general"; }).length', expect: 9 }
    ]
  };
}

/* The map keeps its own copy of the table, so read it off the attack briefing:
   an army one step from the capital arrives, and the panel lists the defenders. */
function CAPITAL_PANEL(id, mapType, city, lat, lon, side, troops) {
  return {
    id: id, title: 'The attack briefing at ' + city + ' lists the same 180 units', covers: ['AUDIT §2.13'],
    session: { playerSide: side, difficulty: 'normal', mapYear: 490, orbitAngle: 90, enemyArmies: [],
               armies: [{ cityName: null, lat: lat, lon: lon + 0.01, troops: troops, xp: {}, uid: 1,
                          moving: true, movePath: [[lat, lon + 0.01], [lat, lon]], moveWpIdx: 0, moveSegProg: 0.9,
                          moveDestCityName: city, moveDestLat: lat, moveDestLon: lon, moveAttackMapType: mapType }] },
    local: { seenMapBriefing: true, showCoachMarks: false },
    url: 'ancient-map.html',
    waitFor: 'typeof window.toggleTime === "function" && (window.__tk || (window.toggleTime(), window.__tk = 1))' +
             ' && document.getElementById("cityatk-panel").style.display === "flex"',
    checks: [
      { name: 'it is this city',  expr: 'document.getElementById("cityatk-city-name").textContent', expect: city },
      { name: '180 defenders',    expr: 'document.getElementById("cityatk-def-formations").textContent', expect: '180' }
    ]
  };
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
  /* ── AUDIT §2.1 — the AI must read the same strength as everyone else ───────
     Builds a real `small` Persian garrison plus both generals with the actual
     createUnit / UNIT_STATS, sets blueStartStr / redStartStr exactly as
     _startCountdown does, then calls the AI's own state function. Generals count
     in the two fractions, as on the side bars, but not in forceRatio. */
  {
    id: 's2-1-ai-strength-view',
    title: 'The AI reads the same strength as the rout check and the HUD',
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
      { name: 'the army total leaves the general out', expr: 'window.__full.bStr', expect: 28 },
      { name: 'so does the comparison of the two armies',
        expr: 'window.__full.forceRatio === window.__full.bStr / window.__full.aStr', expect: true },
      { name: 'general carries no unitDmg at all',
        expr: 'typeof soldiers.filter(function(s){return s.team==="B"&&s.kind==="general";})[0].unitDmg',
        expect: 'undefined' },
      { name: 'own strength is 1.0 at full health, no losses',
        expr: '+window.__full.ownStrengthFrac.toFixed(4)', expect: 1 },
      { name: "so is the reading of the player's army",
        expr: '+window.__full.enemyStrengthFrac.toFixed(4)', expect: 1 },
      { name: 'with every unit at 1 hp it reads almost nothing',
        expr: '+window.__hurt.ownStrengthFrac.toFixed(4)', expect: 0.0041 }
    ]
  },
  {
    /* 5 hoplite / 2 toxotai / 1 hippeus used to read 0.6875 at full health,
       under the 0.70 a Greek AI needs. The thresholds are pinned because each
       battle jitters them. */
    id: 's2-1-greek-garrison-can-charge',
    title: 'A healthy small Greek garrison charges a badly worn player army',
    covers: ['AUDIT §2.1'],
    session: { playerSide: 'persia', armyTroops: [{ saparabara: 10 }] },
    url: 'line-battle.html?from=map&mapType=small&city=Thebes',
    waitFor: 'typeof _aiComputeBattleState === "function" && typeof createUnit === "function"' +
             ' && typeof soldiers === "object" && gameScene && !!gameScene.add',
    setup:
      'soldiers.length = 0;' +
      'window.__mk = function(team,kind,sub,n){ for(var i=0;i<n;i++){' +
      '  soldiers.push(createUnit(gameScene, (team==="B"?1000:400), 200+i*100, team, kind, sub)); } };' +
      'window.__mk("B","melee","hoplite",5); window.__mk("B","archer","toxotai",2);' +
      'window.__mk("B","cavalry","hippeus",1); window.__mk("B","general",undefined,1);' +
      'window.__mk("A","melee","saparabara",9); window.__mk("A","general",undefined,1);' +
      'window.__tot = function(t){ return soldiers.filter(function(s){return s.team===t;})' +
      '  .reduce(function(n,s){ return n + (s.unitDmg != null ? s.unitDmg : GENERAL_DMG); }, 0); };' +
      'blueStartStr = window.__tot("A"); redStartStr = window.__tot("B");' +
      'Object.assign(activeDoctrine("B").stateMachine, { chargeEnemyStrengthMax: 0.50, chargeOwnStrengthMin: 0.70, marchAfterArcherFireSec: 0 });' +
      'window.__order = function(){ enemyOrder = "hold"; routWarning = false; _aiState.lastOrderChange = -1e9; _aiState.battleStartTime = 0;' +
      '  _aiUpdateOrder(_aiComputeBattleState(10000), 10000); return enemyOrder; };' +
      'window.__o = { fresh: window.__order(), even: _aiScanWeakSector().concentrate };' +
      /* Wear down the top third of the line only: no unit is lost, so no gap. */
      'var a = soldiers.filter(function(s){ return s.team==="A" && s.kind==="melee"; });' +
      'a.slice(0,3).forEach(function(s){ s.hp = s.maxHp * 0.1; });' +
      'window.__o.weak = _aiScanWeakSector();' +
      'soldiers.forEach(function(s){ if (s.team==="A") s.hp = (s.maxHp || GENERAL_HP) * 0.2; });' +
      'window.__o.worn = window.__order();' +
      'soldiers.forEach(function(s){ if (s.team==="B") s.hp = (s.maxHp || GENERAL_HP) * 0.4; });' +
      'window.__o.bothWorn = window.__order();',
    checks: [
      { name: 'against a fresh army it only marches',       expr: 'window.__o.fresh', expect: 'march' },
      { name: 'against an army at 20% it charges',          expr: 'window.__o.worn', expect: 'charge' },
      { name: 'but not when it is worn down itself',        expr: 'window.__o.bothWorn', expect: 'march' },
      { name: 'an even line has no weak spot',              expr: 'window.__o.even', expect: false },
      { name: 'a worn-down third is found as the weak spot',
        expr: 'window.__o.weak.concentrate + " " + window.__o.weak.weakSide', expect: 'true top' }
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
  },

  /* ── AUDIT §1.2 — a lost city must stop paying its old owner ────────────────
     Miletus is given ten million extra people, so whether it is counted is
     unmistakable in every total. Tax is 25% because the player's population
     then SHRINKS 3% a year while the AI's (fixed 10% tax) grows: the sign of
     Miletus's own change says whose rate it grew at. */
  {
    id: 's1-2-lost-city-pays-nothing',
    title: 'A city lost to the enemy pays no gold, arms or population to its old owner',
    covers: ['AUDIT §1.2'],
    session: { playerSide: 'greece', difficulty: 'normal', mapYear: 490, treasury: 100000, taxRate: 25,
               lostCities: { Miletus: 491 }, cityPopReductions: { Miletus: -10000000 },
               aiState: NO_RECRUIT /* recruits would come off the growth being measured */ },
    url: 'ancient-map.html',
    waitFor: 'typeof map !== "undefined" && typeof window.onYearAdvance === "function"',
    setup: LOST_CITY_SETUP,
    checks: [
      { name: 'population total leaves the lost city out', expr: 'window.__lc.pop > 0 && window.__lc.pop < 10000000', expect: true },
      { name: 'income is charged on exactly that total',   expr: 'window.__lc.income === Math.floor(window.__lc.pop * 3 * 25 / 100)', expect: true },
      { name: 'arms production leaves it out',             expr: 'window.__lc.arms < 50000', expect: true },
      { name: 'the empire panel shows the same total',     expr: 'window.__lc.panel === window.__lc.pop', expect: true },
      { name: 'a held city shrinks at the 25% tax rate',   expr: 'window.__lc.red.Athens > 0', expect: true },
      { name: 'the lost city grows at the enemy rate',     expr: 'window.__lc.red.Miletus < -10000000', expect: true },
      { name: "its growth is not in the player's report",  expr: 'window.__lc.growth < 0 && window.__lc.growth > -100000', expect: true }
    ]
  },
  {
    id: 's1-2-held-city-still-pays',
    title: 'Control: the same city still pays while the player holds it',
    covers: ['AUDIT §1.2 (the filter must not drop held cities)'],
    session: { playerSide: 'greece', difficulty: 'normal', mapYear: 490, treasury: 100000, taxRate: 25,
               cityPopReductions: { Miletus: -10000000 } },
    url: 'ancient-map.html',
    waitFor: 'typeof map !== "undefined" && typeof window.onYearAdvance === "function"',
    setup: LOST_CITY_SETUP,
    checks: [
      { name: 'population total counts it',     expr: 'window.__lc.pop > 9600000', expect: true },
      { name: 'income is charged on it',        expr: 'window.__lc.income === Math.floor(window.__lc.pop * 3 * 25 / 100)', expect: true },
      { name: 'arms production counts it',      expr: 'window.__lc.arms > 48000', expect: true },
      { name: 'it shrinks at the player rate',  expr: 'window.__lc.red.Miletus > -10000000', expect: true }
    ]
  },

  /* ── AUDIT §2.2 — the AI runs the player's arrears model ────────────────────
     400 hoplites cost a Greek AI 1,000,000 a year against ~600,000 income, so
     three plain ticks walk the whole model: debt, a year it can still clear,
     then a debt it cannot. Nothing is re-seeded between ticks 1 and 3. */
  {
    id: 's2-2-ai-arrears',
    title: 'An AI that cannot pay its army falls into debt, gets a grace year, then loses soldiers',
    covers: ['AUDIT §2.2', 'AUDIT §2.12'],
    session: { playerSide: 'persia', difficulty: 'normal', mapYear: 490, treasury: 50000000, taxRate: 8,
               aiTreasury: 0, aiArms: 0,
               armies: [{ cityName: 'Susa', lat: 32.19, lon: 48.25, uid: 1, troops: { immortals: 4 }, xp: { immortals: XP(4, 450, 500) } }],
               enemyArmies: [{ cityName: 'Athens', lat: 37.98, lon: 23.73, faction: 'G', role: 'garrison',
                               troops: { hoplite: 400 }, xp: { hoplite: XP(400, 600, 600) } }] },
    url: 'ancient-map.html',
    waitFor: 'typeof map !== "undefined" && typeof window.onYearAdvance === "function"',
    setup:
      'window.__ar = [1,2,3,4].map(function(n){'
      + ' if (n === 4) sessionStorage.setItem("aiTreasury", "50000000");'
      + ' window.onYearAdvance(); if (window.isTimeRunning && window.isTimeRunning()) window.toggleTime();'
      + ' var h = []; JSON.parse(sessionStorage.getItem("enemyArmies")).forEach(function(a){ h = h.concat(a.xp.hoplite || []); });'
      + ' return { gold: +sessionStorage.getItem("aiTreasury"), flag: sessionStorage.getItem("aiSalaryArrears"),'
      + '  n: h.length, min: Math.min.apply(null, h.map(function(e){ return e.hpRem; })),'
      + '  max: Math.max.apply(null, h.map(function(e){ return e.hpRem; })),'
      + '  unpaid: h.filter(function(e){ return e.unpaid; }).length,'
      + '  saved: ptlCampaignSnapshot().aiSalaryArrears || null }; });'
      + 'window.__mine = JSON.parse(sessionStorage.getItem("armies"))[0].xp.immortals.map(function(e){ return e.hpRem; }).join(",");',
    checks: [
      { name: 'year 1: the shortfall becomes debt',        expr: 'window.__ar[0].gold < 0', expect: true },
      { name: 'year 1: every formation is flagged unpaid', expr: 'window.__ar[0].unpaid', expect: 400 },
      { name: 'year 1: the grace flag is set and saved',   expr: 'window.__ar[0].flag + window.__ar[0].saved', expect: '11' },
      { name: 'year 1: nobody deserts',                    expr: 'window.__ar[0].min', expect: 600 },
      { name: 'year 2: income clears the old debt, so nobody deserts', expr: 'window.__ar[1].min', expect: 600 },
      { name: 'year 3: soldiers desert from every formation',
        expr: 'window.__ar[2].max < 600 && window.__ar[2].min > 0 && window.__ar[2].max - window.__ar[2].min < 0.01', expect: true },
      { name: 'year 3: the new bill covers only the survivors',
        expr: 'Math.abs(-window.__ar[2].gold - 1000000 * window.__ar[2].max / 600) < 2', expect: true },
      { name: 'year 4: with gold again, debt and flags clear',
        expr: 'window.__ar[3].flag === null && window.__ar[3].unpaid === 0', expect: true },
      { name: "the player's own army is untouched",        expr: 'window.__mine', expect: '450,450,450,450' }
    ]
  },
  {
    /* The tiny army at index 0 holds just over one soldier, so any desertion
       removes it. The strike index must follow the strike army down from 1 to
       0; left alone it would point at the army tagged "other". */
    id: 's2-2-desertion-keeps-strike-army',
    title: "Desertion that wipes out an army leaves the AI's strike orders on the right one",
    covers: ['AUDIT §2.2'],
    session: { playerSide: 'persia', difficulty: 'normal', mapYear: 490, treasury: 50000000, taxRate: 8,
               aiTreasury: -1000000, aiArms: 0, aiSalaryArrears: 1,
               aiState: { momentum: 0, doctrine: 'consolidating', strikeArmyIdx: 1, raidArmyIdx: -1, lastChokeKeys: [], recruitCooldown: {} },
               enemyArmies: [
                 { tag: 'tiny',   cityName: 'Corinth', lat: 37.91, lon: 22.88, faction: 'G', role: 'garrison', troops: { hoplite: 1 },   xp: { hoplite: XP(1, 1.3, 600, true) } },
                 { tag: 'strike', cityName: 'Athens',  lat: 37.98, lon: 23.73, faction: 'G', role: 'strike',   troops: { hoplite: 200 }, xp: { hoplite: XP(200, 600, 600, true) } },
                 { tag: 'other',  cityName: 'Sparta',  lat: 37.07, lon: 22.43, faction: 'G', role: 'garrison', troops: { hoplite: 250 }, xp: { hoplite: XP(250, 600, 600, true) } } ] },
    url: 'ancient-map.html',
    waitFor: 'typeof map !== "undefined" && typeof window.onYearAdvance === "function"',
    setup:
      'window.onYearAdvance(); if (window.isTimeRunning && window.isTimeRunning()) window.toggleTime();'
      + 'window.__ea = JSON.parse(sessionStorage.getItem("enemyArmies"));'
      + 'window.__st = JSON.parse(sessionStorage.getItem("aiState"));',
    checks: [
      { name: 'the one-soldier army is gone, the others remain',
        expr: 'window.__ea.map(function(a){ return a.tag; }).join(",")', expect: 'strike,other' },
      { name: 'the strike index still names the strike army',
        expr: '(window.__ea[window.__st.strikeArmyIdx] || {}).tag', expect: 'strike' }
    ]
  },

  /* ── AUDIT §2.3 — which mercenaries the AI hires ────────────────────────────
     A Greek AI with 50 million gold, ten hoplites (25,000 salary) and no
     population, so it can neither recruit nor make arms. Math.random is pinned
     at 0.999: the market is then 15 of the last unit on the Persian roster -
     medianCav (worse than native hippeus even before the 30% penalty bites) or,
     once two Mithra temples stand, scytheChariot (far better). */
  MERC_SCENARIO('s2-3-mercs-none-while-armed',
    'With arms in store, the AI buys no mercenary comparable to its own units', 1000000, 0,
    [ { name: 'the market really did offer 15', expr: 'window.__mk.medianCav', expect: 15 },
      { name: 'none were hired',                expr: 'JSON.stringify(window.__mc)', expect: '{}' } ]),
  /* 6 x 4,000 = 24,000 against 25,000 native; a seventh would pass half. */
  MERC_SCENARIO('s2-3-mercs-half-salary-cap',
    'Out of arms, the AI fills up with mercenaries to half its salary bill and stops', 0, 0,
    [ { name: 'exactly six hired',              expr: 'JSON.stringify(window.__mc)', expect: '{"medianCav":6}' },
      { name: 'the other nine stay on offer',   expr: 'window.__mk.medianCav', expect: 9 } ]),
  MERC_SCENARIO('s2-3-mercs-best-uncapped',
    'Mercenaries better than any native are bought with arms in store and past the cap', 1000000, 2,
    [ { name: 'all fifteen hired',              expr: 'JSON.stringify(window.__mc)', expect: '{"scytheChariot":15}' },
      { name: 'the market is emptied',          expr: 'JSON.stringify(window.__mk)', expect: '{}' } ]),

  /* ── AUDIT §2.21 / §2.22 — the AI earns from, and builds in, what it owns ── */
  OWNERSHIP_SCENARIO('s2-22-captured-city-pays-ai',
    'A city the AI has taken pays the AI, and the AI may build there', ['AUDIT §2.22'],
    /* The cooldown keeps it from recruiting there, which would spend the income. */
    { capturedCities: ALL_PERSIAN, lostCities: { Miletus: 491 }, aiState: NO_RECRUIT },
    [ { name: 'the AI collects its gold',       expr: 'window.__ow.gold > 20000000', expect: true },
      { name: 'the AI collects its arms',       expr: 'window.__ow.arms > 500000', expect: true },
      { name: 'the player does not count it',   expr: 'window.__ow.pop > 0 && window.__ow.pop < 50000000', expect: true },
      { name: 'both new temples stand in it',   expr: 'window.__ow.temples.join(",")', expect: 'Miletus,Miletus' } ]),
  OWNERSHIP_SCENARIO('s2-22-neutral-city-pays-nobody',
    'The same city in revolt pays neither side', ['AUDIT §2.22'],
    { capturedCities: ALL_PERSIAN, lostCities: { Miletus: 491 }, neutralCities: ['Miletus'], neutralCityYear: { Miletus: 491 } },
    [ { name: 'the AI collects no gold',        expr: 'window.__ow.gold <= 0', expect: true },
      { name: 'the AI collects no arms',        expr: 'window.__ow.arms', expect: 0 },
      { name: 'the player does not count it',   expr: 'window.__ow.pop > 0 && window.__ow.pop < 50000000', expect: true },
      { name: 'the AI builds nothing',          expr: 'window.__ow.temples.length', expect: 0 } ]),
  /* Everything but Troy and Assos is the player's, so the AI has gold to build
     and only those two places (four slots) it may build in. */
  OWNERSHIP_SCENARIO('s2-21-no-temples-in-lost-natives',
    'The AI builds temples only in cities it still holds', ['AUDIT §2.21'],
    { capturedCities: ALL_PERSIAN.filter(function (n) { return n !== 'Troy' && n !== 'Assos'; }), aiTreasury: 50000000 },
    [ { name: 'it did build',                   expr: 'window.__ow.temples.length > 0', expect: true },
      { name: 'never in a city the player took', expr: 'window.__ow.temples.filter(function(c){ return c !== "Troy" && c !== "Assos"; }).join(",")', expect: '' } ]),
  OWNERSHIP_SCENARIO('s2-22-ai-recruits-in-captured-city',
    'The AI raises troops in a city it has captured', ['AUDIT §2.22'],
    { capturedCities: ALL_PERSIAN, lostCities: { Miletus: 491 }, aiTreasury: 5000000, aiArms: 1000000 },
    [ { name: 'the one-formation garrison grew', expr: 'window.__ow.men.Miletus > 1', expect: true } ]),
  /* Memphis (in revolt) and Troy are the AI's only natives left. */
  OWNERSHIP_SCENARIO('s2-22-ai-never-recruits-in-revolt',
    'The AI raises no troops in its own city while that city is in revolt', ['AUDIT §2.22'],
    { capturedCities: ALL_PERSIAN.filter(function (n) { return n !== 'Memphis' && n !== 'Troy'; }),
      neutralCities: ['Memphis'], neutralCityYear: { Memphis: 491 }, aiTreasury: 5000000, aiArms: 1000000,
      cityPopReductions: { Memphis: -1000000, Troy: -1000000 } },
    [ { name: 'it did recruit in the city it holds', expr: 'window.__ow.men.Troy > 0', expect: true },
      { name: 'nothing was raised in the rebel city', expr: 'window.__ow.men.Memphis || 0', expect: 0 } ]),

  /* ── AUDIT §2.23 — a captured city that rebels can be won back ────────────── */
  REBEL_SCENARIO('s2-23-retake-rebel-city',
    'Winning at a captured city that rebelled captures it again',
    { capturedCities: ['Thebes'], neutralCities: ['Thebes'], neutralCityYear: { Thebes: 491 },
      lastBattleResult: 'win', attackingCity: 'Thebes', conquestGoldPayout: 5000 }, 'typeof window.onYearAdvance === "function"',
    [ { name: 'it is no longer in revolt',        expr: 'sessionStorage.getItem("neutralCities")', expect: '[]' },
      { name: 'it is listed as captured once',    expr: 'sessionStorage.getItem("capturedCities")', expect: '["Thebes"]' },
      { name: 'the conquest reward is paid',      expr: '+sessionStorage.getItem("treasury")', expect: 105000 } ]),
  REBEL_SCENARIO('s2-23-retake-after-enemy-took-it',
    'It can also be won back from the enemy after they took it in revolt',
    { capturedCities: ['Thebes'], lostCities: { Thebes: 491 },
      lastBattleResult: 'win', attackingCity: 'Thebes' }, 'typeof window.onYearAdvance === "function"',
    [ { name: 'the loss is cleared',              expr: 'sessionStorage.getItem("lostCities")', expect: '{}' },
      { name: 'it is listed as captured once',    expr: 'sessionStorage.getItem("capturedCities")', expect: '["Thebes"]' } ]),
  REBEL_SCENARIO('s2-23-held-city-not-recaptured',
    'Control: a win recorded at a city already held changes nothing',
    { capturedCities: ['Thebes'], lastBattleResult: 'win', attackingCity: 'Thebes', conquestGoldPayout: 5000 },
    'typeof window.onYearAdvance === "function"',
    [ { name: 'still listed once',                expr: 'sessionStorage.getItem("capturedCities")', expect: '["Thebes"]' },
      { name: 'no second reward',                 expr: '+sessionStorage.getItem("treasury")', expect: 100000 } ]),
  /* A Greek AI army stands on the rebel city; the running clock resolves it. */
  REBEL_SCENARIO('s2-23-enemy-takes-rebel-city',
    'When the enemy takes a rebel city, it leaves the player\'s captured list',
    { capturedCities: ['Thebes'], neutralCities: ['Thebes'], neutralCityYear: { Thebes: 491 }, orbitAngle: 90,
      enemyArmies: [{ cityName: 'Thebes', lat: 38.32, lon: 23.32, faction: 'G', role: 'suppress', strikeTarget: '38.32,23.32',
                      troops: { hoplite: 400 }, xp: { hoplite: XP(400, 600, 600) } }] },
    'typeof window.toggleTime === "function" && (window.__tk || (window.toggleTime(), window.__tk = 1))'
      + ' && sessionStorage.getItem("neutralCities") === "[]"',
    [ { name: 'it is off the captured list',      expr: 'sessionStorage.getItem("capturedCities")', expect: '[]' },
      { name: 'it is recorded as lost',           expr: 'Object.keys(JSON.parse(sessionStorage.getItem("lostCities"))).join()', expect: 'Thebes' } ]),

  /* ---- §2.13: the capitals carry the biggest garrison in the game ---- */
  CAPITAL_FIELD('s2-13-athens-garrison-deploys', 'greek', 'Athens', 'persia', 'saparabara'),
  CAPITAL_FIELD('s2-13-persepolis-garrison-deploys', 'persian', 'Persepolis', 'greece', 'hoplite'),
  CAPITAL_PANEL('s2-13-athens-attack-panel', 'greek', 'Athens', 38, 23.73, 'persia', { saparabara: 9 }),
  CAPITAL_PANEL('s2-13-persepolis-attack-panel', 'persian', 'Persepolis', 29.93, 52.89, 'greece', { hoplite: 9 })
];

if (typeof window !== 'undefined') { window.SCENARIOS = SCENARIOS; window.RAW_SESSION_KEYS = RAW_SESSION_KEYS; }
