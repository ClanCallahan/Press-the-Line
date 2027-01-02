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

/* §2.5 / §2.6 / §2.16. A Persian player army stands at the gates of Greek Thebes
   (garrison 22/9/6), where `def` is stationed. Three of its hoplites are wounded. */
var THEBES = { lat: 38.32, lon: 23.32 };
function DEFENDER(extra) {
  var a = { cityName: 'Thebes', lat: THEBES.lat, lon: THEBES.lon, faction: 'G', role: 'garrison',
            troops: { hoplite: 5, psiloi: 2 },
            xp: { hoplite: XP(3, 300, 600).concat(XP(2, 600, 600)), psiloi: [] } };
  Object.keys(extra || {}).forEach(function (k) { a[k] = extra[k]; });
  return a;
}
function DEFENDER_SESSION(extra) {
  var s = { playerSide: 'persia', difficulty: 'normal', mapYear: 490, treasury: 100000, taxRate: 8, orbitAngle: 90,
            formationIdCounter: 500, enemyArmies: [DEFENDER()],
            armies: [{ cityName: null, lat: THEBES.lat, lon: THEBES.lon + 0.01, troops: { saparabara: 9 }, uid: 1,
                       xp: { saparabara: XP(9, 300, 300) }, moving: true,
                       movePath: [[THEBES.lat, THEBES.lon + 0.01], [THEBES.lat, THEBES.lon]], moveWpIdx: 0, moveSegProg: 0.9,
                       moveDestCityName: 'Thebes', moveDestLat: THEBES.lat, moveDestLon: THEBES.lon, moveAttackMapType: 'grand' }] };
  Object.keys(extra || {}).forEach(function (k) { s[k] = extra[k]; });
  return s;
}
/* Map: open the briefing, note its totals, press Launch. Battle: deploy, stepping
   by hand. True once the battle has started. Always false while on the map. Page
   changes go through the frame's own timer: started straight from the harness they
   would resolve against tools/. */
var LAUNCH_AND_DEPLOY =
  '(function(){' +
  'if (typeof window.toggleTime === "function") {' +
  '  if (!window.__tk) { window.toggleTime(); window.__tk = 1; }' +
  '  if (!window.__go && document.getElementById("cityatk-panel").style.display === "flex") { window.__go = 1;' +
  '    sessionStorage.setItem("__brief", document.getElementById("cityatk-def-formations").textContent + "/" +' +
  '      document.getElementById("cityatk-def-soldiers").textContent.replace(/[^0-9]/g, "")); setTimeout(window.doCityAttack, 0); }' +
  '  return false; }' +
  'if (typeof gameScene !== "object" || !gameScene || !gameScene.add || !gameScene.sys.isActive()) return false;' +
  'if (!window.__c) { window.__c = 1; window.__t = 1000; sessionStorage.setItem("__staged", String(sessionStorage.getItem("aiOverrideTroops")));' +
  '  game.loop.stop(); if (!(gameScene._aiMeleeStrokes||[]).length) startDrawTimer(); _abilitiesChosenForThisBattle = true; commitBattle(); }' +
  'for (var i = 0; i < 20 && !battleStarted; i++) gameScene.sys.step(window.__t += 16.7, 16.7);' +
  'return battleStarted; })()';
var EA = 'JSON.parse(sessionStorage.getItem("enemyArmies"))';
function RED(id, survived, hpRem) { return { id: id, survived: survived, kills: 100, hpRem: hpRem, hpCap: 600, garrison: false }; }

/* §2.18. Deploys a battle, then plays it by hand: enemies stand where they are put and
   cannot die, everyone else is parked far away, and orders go through the real commit code. */
/* A road battle against a Greek AI, laid out by hand. The player's units stand still and nobody
   is hurt; the AI's other orders are switched off, so only its archer orders can move its archers. */
function AI_ARCHERS(id, title, script, checks) {
  return {
    id: id, title: title, covers: ['AUDIT §2.24'],
    session: { playerSide: 'persia', armyTroops: { saparabara: 2, skirmisher: 2, medianCav: 2 }, enemyTroops: { hoplite: 2, toxotai: 2 } },
    local: { seenBattleBriefing: true, showCoachMarks: false },
    url: 'line-battle.html?from=map&roadBattle=1&defenseMode=1&dryField=1&mapType=small&city=Sardis', waitFor: LAUNCH_AND_DEPLOY,
    setup:
      'var none = function(){}; _aiInitFlanking = _aiShieldGeneral = _aiManageFlanks = _aiManageBlockingLine = _aiManageBreach = _aiManageMeleeConcentration = _aiUpdateOrder = none;' +
      'var bs = baseSpeedFor; baseSpeedFor = function(s){ return s.team === "A" || s.kind !== "archer" ? 0 : bs(s); };' +
      'advanceSpeedFor = function(){ return 0; }; applyDamage = none; globalOrder = "hold"; enemyOrder = "hold"; skirmishOrderA = false; skirmishB = false;' +
      'window.__shots = 0; var fa = fireArrow; fireArrow = function(s, t, o){ if (s === window.__a[0]) window.__shots++; return fa(s, t, o); };' +
      'window.__of = function(t, k){ return soldiers.filter(function(s){ return s.team === t && s.kind === k; }); };' +
      'window.__at = function(s, x, y){ s.container.x = x; s.container.y = y; };' +
      'soldiers.forEach(function(s, i){ _detachFromLine(s); window.__at(s, s.team === "A" ? 600 : W - 700, 400 + i * 200); });' +
      'window.__a = window.__of("B", "archer"); window.__inf = window.__of("B", "melee"); window.__sl = window.__of("A", "archer"); window.__cav = window.__of("A", "cavalry"); window.__foot = window.__of("A", "melee");' +
      'window.__d = function(a, b){ return Math.hypot(a.container.x - b.container.x, a.container.y - b.container.y); };' +
      'window.__run = function(n){ for (var i = 0; i < n; i++) gameScene.sys.step(window.__t += 16.7, 16.7); };' + script,
    checks: checks
  };
}
function ARCHER_ORDERS(id, title, side, sub, script, checks) {
  var army = {}; army[sub] = 8; army[side === 'greece' ? 'hoplite' : 'saparabara'] = 2;
  return {
    id: id, title: title, covers: ['AUDIT §2.18'],
    session: { playerSide: side, armyTroops: army },
    local: { seenBattleBriefing: true, showCoachMarks: false },
    url: 'line-battle.html?from=map&roadBattle=1&defenseMode=1&dryField=1&mapType=small&city=Sardis', waitFor: LAUNCH_AND_DEPLOY,
    setup:
      'tickEnemyAI = function(){}; var bs = baseSpeedFor; baseSpeedFor = function(s){ return s.team === "B" ? 0 : bs(s); };' +
      'advanceSpeedFor = function(){ return 0; }; globalOrder = "hold"; enemyOrder = "hold"; skirmishOrderA = false; skirmishB = false;' +
      'applyDamage = function(){}; window.__walkShots = 0;' +
      'var fa = fireArrow; fireArrow = function(s, t, o){ if (s.team === "A") { if (s._moveGroup && !s._lineDone) window.__walkShots++; return fa(s, t, o); } };' +
      'window.__of = function(k){ return soldiers.filter(function(s){ return s.team === "A" && s.kind === k; }); };' +
      'soldiers.forEach(function(s, i){ _detachFromLine(s); s.container.x = s.team === "A" ? 600 : W - 700; s.container.y = 400 + i * 60; });' +
      'window.__put = function(l, x, y){ l.forEach(function(s, i){ s.container.x = x; s.container.y = y + i * 70; }); };' +
      'window.__foes = function(p){ var b = soldiers.filter(function(s){ return s.team === "B" && s.kind === "melee"; }); p.forEach(function(q, i){ b[i].container.x = q[0]; b[i].container.y = q[1]; }); };' +
      'window.__order = function(l, kind, path){ _moveOrderSelectedSoldiers = new Set(l); _orderKind = kind; if (kind === "line") _commitFormLineToSelection(path); else _commitMovePathToSelection(path); };' +
      'window.__run = function(n){ for (var i = 0; i < n; i++) gameScene.sys.step(window.__t += 16.7, 16.7); };' + script,
    checks: checks
  };
}

/* Player armies [city, hoplites, extra fields] with merge orders; see the s2-8-* scenarios. */
function MERGE(id, title, armies, script, checks, extra) {
  var AT = { Corinth: [37.94, 22.93], Athens: [38, 23.73], Thebes: [38.32, 23.32], Miletus: [37.52, 27.28], Ephesus: [37.94, 27.36], Smyrna: [38.42, 27.14], Sardis: [38.48, 27.98] };
  return { id: id, title: title, covers: ['AUDIT §2.8'],
    session: Object.assign({ playerSide: 'greece', difficulty: 'normal', mapYear: 490, treasury: 100000, taxRate: 8, orbitAngle: 90, enemyArmies: [],
      armies: armies.map(function (d) {
        var a = { cityName: d[0], lat: AT[d[0]][0], lon: AT[d[0]][1], troops: { hoplite: d[1] }, xp: { hoplite: [] } };
        Object.keys(d[2] || {}).forEach(function (k) { a[k] = d[2][k]; });
        return a; }) }, extra),
    local: { seenMapBriefing: true, showCoachMarks: false },
    url: 'ancient-map.html', waitFor: 'typeof L !== "undefined" && typeof window.tickArmies === "function" && typeof window.mergeArmy === "function"',
    setup: 'window.__l = function(){ return JSON.parse(sessionStorage.getItem("armies")); };' +
      'window.__a = function(){ return __l().map(function(a){ return a.cityName + " " + a.troops.hoplite; }).join(", "); };' +
      'var M, cp = L.Map.prototype.closePopup; L.Map.prototype.closePopup = function(){ M = this; return cp.apply(this, arguments); };' +
      'window.__order = function(i, j){ window.mergeArmy(i); var hit = null;' +
      '  M.eachLayer(function(l){ var p = l.getPopup && l.getPopup(); if (p && String(p.getContent()).indexOf("window.mergeArmy(" + j + ")") >= 0) hit = l; });' +
      '  if (!hit) throw new Error("no marker for army " + j); hit.fire("click", { latlng: hit.getLatLng(), originalEvent: new MouseEvent("click") }); };' +
      'window.__tick = function(){ var b = __l(); window.tickArmies(); if (window.isTimeRunning()) window.toggleTime(); var c = __l();' +
      '  if (c.length < b.length) { var g = b.filter(function(a){ return a.moveDestArmyIdx != null; }).map(function(a){ var t = b[a.moveDestArmyIdx]; return Math.hypot(a.lat - t.lat, a.lon - t.lon); });' +
      '    window.__apart = Math.min.apply(null, g); } };' +
      'window.__ticks = function(n){ while (n-- > 0) __tick(); };' +
      'window.__march = function(n){ for (var k = 0; k < 20000; k++) { var l = __l(); if (l.length <= n || !l.some(function(a){ return a.moving; })) break; __tick(); } };' +
      'window.__popup = function(){ return document.getElementById("order-complete-body").textContent; };' +
      'window.__move = function(i, city, attack){ window[attack ? "attackFromArmy" : "moveArmy"](i); var hit = null; M.eachLayer(function(l){ var p = l.getPopup && l.getPopup(); var q = l.getLatLng && l.getLatLng();' +
      '  if (q && AT_[city] && Math.hypot(q.lat - AT_[city][0], q.lng - AT_[city][1]) < 0.001 && !(p && /mergeArmy/.test(String(p.getContent())))) hit = hit || l; });' +
      '  if (!hit) throw new Error("no city marker " + city); hit.fire("click", { latlng: hit.getLatLng(), originalEvent: new MouseEvent("click") }); };' +
      'window.AT_ = ' + JSON.stringify(AT) + ';' + script,
    checks: checks };
}

/* The red three-soldier medallion the map draws for an enemy army. */
var ENEMY_ICON = '[].find.call(document.querySelectorAll(".leaflet-marker-icon"), function(e){ return e.innerHTML.indexOf("#c84c4c") >= 0 && e.innerHTML.indexOf("ellipse") >= 0; })';
/* AUDIT 2.17: the fall-back rule. The player is Persia, the AI is Greece (capital
   Athens). One AI unit of hoplites is worth 3,000 strength and one of saparabara 1,500,
   so against 10 hoplites 60 saparabara are exactly 3 to 1 and 40 exactly 2 to 1. One year tick runs the decision once. Deep in
   debt, the AI cannot recruit and blur the sums. */
var AT = { Miletus: [37.52, 27.28], Smyrna: [38.42, 27.14], Sardis: [38.49, 28.04], Athens: [38, 23.73], Corinth: [37.94, 22.93], Susa: [32.19, 48.26] };
function GREEKS(city, n, extra) {
  var a = { cityName: city, lat: AT[city][0], lon: AT[city][1], faction: 'G', role: 'garrison', troops: { hoplite: n }, xp: {},
            movePath: null, moveSegIdx: 0, moveFrac: 0, moveAction: null, moveDestName: null };
  Object.keys(extra || {}).forEach(function (k) { a[k] = extra[k]; });
  return a;
}
function PERSIANS(city, n) { return { cityName: city, lat: AT[city][0], lon: AT[city][1], uid: 5, troops: { saparabara: n }, xp: {} }; }
function FALLBACK(id, title, ai, player, checks, extra) {
  var s = { playerSide: 'persia', difficulty: 'normal', mapYear: 490, treasury: 5000000, taxRate: 8, orbitAngle: 269.6,
            aiTreasury: -90000000, aiArms: 0, aiState: NO_RECRUIT, enemyArmies: ai, armies: player };
  Object.keys(extra || {}).forEach(function (k) { s[k] = extra[k]; });
  return { id: id, title: title, covers: ['AUDIT §2.17'], session: s, local: { seenMapBriefing: true, showCoachMarks: false },
    url: 'ancient-map.html', waitFor: 'typeof window.onYearAdvance === "function"',
    setup: 'Math.random = function(){ return 0.9; }; window.onYearAdvance(); if (window.isTimeRunning && window.isTimeRunning()) window.toggleTime();' +
      'window.__e = JSON.parse(sessionStorage.getItem("enemyArmies")); window.__m = window.__e.filter(function(a){ return a.tag === "me"; })[0] || window.__e[0];',
    checks: checks };
}
var FELL = 'window.__m.fallFrom ? "falls back to " + window.__m.moveDestName : "stays"';

/* AUDIT 3.17. One new year with the browser refusing save-slot writes, then one with it allowing them. */
function AUTOSAVE(id, title, refuse, local, checks) {
  return { id: id, title: title, covers: ['AUDIT §3.17'],
    session: { playerSide: 'greece', difficulty: 'normal', mapYear: 490, treasury: 5000, orbitAngle: 100, armies: [GREEKS('Athens', 3, { uid: 1 })] },
    local: Object.assign({ seenMapBriefing: true, showCoachMarks: false }, local), url: 'ancient-map.html', waitFor: 'typeof window.onYearAdvance === "function"',
    setup: 'window.__no = ' + refuse + '; var real = Storage.prototype.setItem; Storage.prototype.setItem = function(k, v){' +
      '  if (window.__no && /^ptl\\.save\\./.test(k)) throw new DOMException("full", "QuotaExceededError"); return real.call(this, k, v); };' +
      'window.__year = function(){ window.onYearAdvance(); window.showNewYearReport(); var e = document.getElementById("ny-autosave-warning");' +
      '  return e && e.getClientRects().length && /autosave failed/.test(e.textContent) ? "warned" : "silent"; };' +
      'window.__slot = function(){ window.openSavePanel(); var s = document.querySelector("#sp-slots .sp-slot").textContent; window.closeSavePanel(); return /autosave failed/.test(s) ? "warned" : "silent"; };' +
      'window.__first = window.__year(); window.__panel = window.__slot(); window.__saved = !!localStorage.getItem("ptl.save.auto");' +
      'var b = document.getElementById("ny-autosave-silence"); if (window.__no && b) { window.__year(); b.click(); window.__gone = !document.getElementById("ny-autosave-warning").getClientRects().length;' +
      '  window.__quiet = window.__year(); window.__panelQ = window.__slot(); window.__key = sessionStorage.getItem("ptl.autosaveSilenced"); window.__snap = Object.keys(ptlCampaignSnapshot()).some(function(k){ return /ilenced/.test(k); }); }' +
      'window.__no = false; window.__second = window.__year(); window.__panel2 = window.__slot(); window.__saved2 = !!localStorage.getItem("ptl.save.auto");' +
      'window.__no = true; window.__third = window.__year();',
    checks: checks };
}

function DEFENDER_RETURN(id, title, result, extra, checks) {
  extra.armies = [{ cityName: 'Thebes', lat: THEBES.lat, lon: THEBES.lon, troops: { saparabara: 9 }, xp: { saparabara: XP(9, 300, 300) }, uid: 1 }];
  extra.attackingCity = 'Thebes'; extra.attackingArmyIdx = 0; extra.lastBattleResult = result;
  return { id: id, title: title, covers: ['AUDIT §2.5'], session: DEFENDER_SESSION(extra),
           url: 'ancient-map.html', waitFor: 'typeof window.onYearAdvance === "function"', checks: checks };
}

/* AUDIT §1.6. Load a doctored save from slot 1 the way a player does, wait for the
   map it opens, then click every marker. The tag is spelled out in some values and
   hidden as \u003c in others. */
function LOAD_BAD_SAVE(id, page, where) {
  var tag = '<img src=x onerror="window.__PWNED=1">', J = JSON.stringify;
  var hide = function (s) { return s.replace(/</g, '\\u003c').replace(/>/g, '\\u003e'); };
  return { id: id, title: 'A doctored save loaded from the ' + where + ' cannot run code', covers: ['AUDIT §1.6'],
    session: { playerSide: 'greece', mapYear: 480 },
    local: { seenMapBriefing: true, showCoachMarks: false, 'save.slot1': { v: 1, name: 'Bad', ts: 1, year: 490, faction: 'greece', data: {
      playerSide: 'greece', difficulty: tag, mapYear: '490', treasury: '100000', taxRate: '8', orbitAngle: '90', enemyArmies: '[]',
      armies: hide(J([{ cityName: 'Athens', lat: 38, lon: 23.73, uid: 1, troops: { hoplite: 3 }, xp: {}, note: tag }])),
      lostCities: J({ Sparta: tag }), neutralCities: '["Thebes"]', neutralCityYear: hide(J({ Thebes: tag })),
      temples: hide(J([{ tid: tag, city: 'Athens' }])) } } },
    url: page,
    waitFor: 'typeof ptlLoadSaveAndGo === "function" && (sessionStorage.getItem("mapYear") === "490" || (window.__ld || (window.__ld = 1, setTimeout(function(){ ptlLoadSaveAndGo("slot1"); }, 0)), false))' +
      ' && typeof window.onYearAdvance === "function" && !window.__ld && document.querySelectorAll(".leaflet-marker-icon").length > 80',
    setup: 'window.__txt = ""; window.__img = 0; [].forEach.call(document.querySelectorAll(".leaflet-marker-icon"), function(e){' +
      '  e.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));' +
      '  window.__img += document.querySelectorAll("img[src=\'x\']").length;' +
      '  window.__txt += [].map.call(document.querySelectorAll(".leaflet-popup"), function(p){ return p.textContent; }).join(" "); });',
    checks: [
      { name: 'no image injected',                 expr: 'window.__img', expect: 0 },
      { name: 'nothing ran',                       expr: 'typeof window.__PWNED', expect: 'undefined' },
      { name: 'the lost city popup was opened',    expr: '/Fallen to the Enemy/.test(window.__txt)', expect: true },
      { name: 'the rebel city popup was opened',   expr: '/In Revolt/.test(window.__txt)', expect: true },
      { name: 'no loaded value holds a tag, spelled or hidden',
        expr: 'Object.keys(sessionStorage).filter(function(k){ return /[<>]|\\\\u003[ce]/i.test(sessionStorage.getItem(k)); }).join()', expect: '' }
    ] };
}
/* Control: a real save, with awkward but legitimate text, comes back byte for byte. */
function LOAD_GOOD_SAVE(id, page, where) {
  var J = JSON.stringify;
  var data = { playerSide: 'greece', difficulty: 'normal', mapYear: '488', treasury: '-2500', taxRate: '8', orbitAngle: '269.60000000000036',
    armies: J(DEFENDER_SESSION().armies), enemyArmies: J(DEFENDER_SESSION().enemyArmies), lostCities: J({ Sparta: 491, Corinth: null }),
    erasedCities: J({ Sardis: { newName: 'N\u00e9a "Hellas" & Sons', history: 'Razed\nthen rebuilt \u2694 \\ 50%' } }), aiState: J(NO_RECRUIT) };
  return { id: id, title: 'Control: a normal save loaded from the ' + where + ' is unchanged', covers: ['AUDIT §1.6'],
    session: { playerSide: 'greece', mapYear: 480 }, local: { seenMapBriefing: true, showCoachMarks: false },
    url: page, waitFor: 'typeof ptlRestoreSnapshot === "function"',
    setup: 'window.__d = ' + J(data) + '; ptlRestoreSnapshot(window.__d);',
    checks: [
      { name: 'every value is identical',
        expr: 'Object.keys(window.__d).filter(function(k){ return sessionStorage.getItem(k) !== window.__d[k]; }).join()', expect: '' },
      { name: 'nothing is added or lost', expr: 'sessionStorage.length', expect: Object.keys(data).length }
    ] };
}

/* AI cavalry guards and infantry blocks. Only AI cavalry and called-out blockers walk. The AI melee line stands at x 2900, its general at 2960,1500. */
function AI_GUARDS(id, title, script, checks) {
  return {
    id: id, title: title, covers: ['AUDIT §2.24'],
    session: { playerSide: 'persia', armyTroops: { saparabara: 4, medianCav: 4 }, enemyTroops: { hoplite: 8, hippeus: 4 } },
    local: { seenBattleBriefing: true, showCoachMarks: false },
    url: 'line-battle.html?from=map&roadBattle=1&defenseMode=1&dryField=1&mapType=small&city=Sardis', waitFor: LAUNCH_AND_DEPLOY,
    setup:
      'var none = function(){}; _aiInitFlanking = _aiManageFlanks = _aiManageBreach = _aiManageMeleeConcentration = _aiUpdateOrder = none;' +
      'var bs = baseSpeedFor; baseSpeedFor = function(s){ return s.team === "A" ? 0 : bs(s); };' +
      'applyDamage = none; globalOrder = "hold"; enemyOrder = "hold"; skirmishOrderA = false; skirmishB = false;' +
      'window.__of = function(t, k){ return soldiers.filter(function(s){ return s.team === t && s.kind === k; }); };' +
      'window.__at = function(s, x, y){ s.container.x = x; s.container.y = y; };' +
      'soldiers.forEach(function(s, i){ _detachFromLine(s); window.__at(s, s.team === "A" ? 600 : 2900, 400 + i * 150); });' +
      'window.__gen = window.__of("B", "general")[0]; window.__cav = window.__of("B", "cavalry"); window.__inf = window.__of("B", "melee"); window.__pc = window.__of("A", "cavalry"); window.__pm = window.__of("A", "melee");' +
      'window.__inf.forEach(function(s, i){ window.__at(s, i < 4 ? 2850 : 2950, 1900 + (i % 4) * 150); }); window.__cav.forEach(function(s, i){ window.__at(s, 3300, 1350 + i * 100); });' +
      'window.__put = function(l, x, y){ l.forEach(function(s, i){ window.__at(s, x, y + i * 70); }); };' +
      'window.__seen = { guard: 0, block: 0, fight: 0 };' +
      'window.__run = function(n){ for (var i = 0; i < n; i++) { window.__at(window.__gen, 2960, 1500); gameScene.sys.step(window.__t += 16.7, 16.7);' +
      ' if (window.__cav.some(function(s){ return s._genGuard; })) window.__seen.guard++; if (_aiState.blockGroup) window.__seen.block++; if (window.__cav.some(function(s){ return s.isEngaged; })) window.__seen.fight++; } };' + script,
    checks: checks
  };
}
/* One army standing part way along a road gets an order. Records its largest step and where it ends up. */
function MID_ROAD(id, title, at, city, attack, want) {
  var checks = [
    { name: 'it sets off',                       expr: 'window.__went', expect: true },
    { name: 'and never moves further than a step at a time', expr: 'window.__max < 0.05 ? "walks" : "jumps " + window.__max.toFixed(2)', expect: 'walks' }];
  if (want.goes === 'forward') checks.push({ name: 'without turning back first', expr: 'window.__back', expect: false });
  if (want.end) checks.push({ name: 'and arrives', expr: 'var e = __l()[0]; e.lat + "," + e.lon + " " + !!e.moving', expect: want.end + ' false' });
  return Object.assign(MERGE(id, title, [['Corinth', 3, at]],
    '__move(0, ' + JSON.stringify(city) + ', ' + attack + '); var p = __l()[0]; window.__went = !!p.moving; window.__max = 0; window.__back = false;' +
    ' for (var k = 0; k < 20000 && p.moving; k++) { __tick(); var q = __l()[0]; window.__max = Math.max(window.__max, Math.hypot(q.lat - p.lat, q.lon - p.lon)); if (q.lon < p.lon - 1e-9) window.__back = true; p = q; }',
    checks), { covers: ['AUDIT §3.28'] });
}

/* One player army and one enemy army on the map, run for up to 500 steps of the clock or until time stops. */
function ROAD_CONTACT(id, title, side, player, enemy, checks) {
  var army = function (o) { return Object.assign({ cityName: 'Susa', lat: 20, lon: 20, uid: 1, xp: {} }, o); };
  return { id: id, title: title, covers: ['AUDIT §3.12'],
    session: { playerSide: side, difficulty: 'normal', mapYear: 490, treasury: 100000, taxRate: 8, orbitAngle: 30,
      armies: [army(Object.assign({ troops: side === 'greece' ? { hoplite: 3 } : { saparabara: 3 }, moving: !!player.movePath, moveWpIdx: 0, moveSegProg: 0 }, player))],
      enemyArmies: [army(Object.assign({ uid: 2, faction: side === 'greece' ? 'P' : 'G', role: 'garrison', troops: side === 'greece' ? { saparabara: 3 } : { hoplite: 3 }, movePath: null, moveAction: null, moveSegIdx: 0, moveFrac: 0 }, enemy))] },
    local: { seenMapBriefing: true, showCoachMarks: false },
    url: 'ancient-map.html',
    waitFor: '(function(){ if (typeof window.tickArmies !== "function" || typeof window.toggleTime !== "function") return false;' +
      ' if (!window.__q) { window.__q = []; window.__qt = Date.now(); window.requestAnimationFrame = function(f){ return window.__q.push(f); }; }' +
      ' return Date.now() - window.__qt > 400 && !window._zoomFreeze && window.__q.some(function(f){ return f.name === "tick"; }); })()',
    setup: 'window._zoomFreeze = false; var now = performance.now() + 1000; var frame = function(ms){ now += ms; var q = window.__q; window.__q = []; q.forEach(function(f){ f(now); }); };' +
      'frame(16); window.toggleTime(); window.__n = 0; while (window.isTimeRunning() && window.__n++ < 500) frame(16.7);' +
      'window.__up = function(id){ return getComputedStyle(document.getElementById(id)).display !== "none"; };' +
      'window.__lon = JSON.parse(sessionStorage.getItem("armies"))[0].lon;',
    checks: checks };
}

var SCENARIOS = [
  MID_ROAD('s3-28-on-the-road-ahead', 'An army ordered onward mid-road carries on from where it stands', { lat: 37.955, lon: 23.13 }, 'Athens', false,
    { goes: 'forward', end: '38,23.73' }),
  MID_ROAD('s3-28-other-way', 'An army ordered elsewhere mid-road walks back to the road, without a jump', { lat: 37.955, lon: 23.13 }, 'Miletus', false,
    { goes: 'any', end: null }),
  MID_ROAD('s3-28-attack', 'An attack ordered mid-road starts from where the army stands', { lat: 38.08, lon: 27.35 }, 'Sardis', true,
    { goes: 'any', end: null }),
  Object.assign(MERGE('s3-27-back-to-the-city-it-left', 'An army a short way out marches back when sent to the city it just left',
    [['Corinth', 3, { lat: 37.955, lon: 23.13 }]],
    '__move(0, "Corinth"); __tick(); var s = __l()[0]; window.__off = !!s.moving && Math.hypot(s.lat - 37.955, s.lon - 23.13) < 0.05;' +
    ' __march(0); var e = __l()[0]; window.__end = e.lat + "," + e.lon + " " + !!e.moving;', [
      { name: 'it sets off from where it stands',  expr: 'window.__off', expect: true },
      { name: 'and reaches Corinth',               expr: 'window.__end', expect: '37.94,22.93 false' },
      { name: 'the arrival is announced',          expr: '/Corinth/.test(window.__popup())', expect: true }
    ]), { covers: ['AUDIT §3.27'] }),
  {
    id: 's3-27-beaten-army-retreats', title: 'An army beaten on the road close to its city marches back to it', covers: ['AUDIT §3.27'],
    session: { playerSide: 'greece', difficulty: 'normal', mapYear: 490, treasury: 100000, taxRate: 8, orbitAngle: 90,
      armies: [{ cityName: 'Corinth', lat: 37.955, lon: 23.13, uid: 1, troops: { hoplite: 3 }, xp: {} }],
      enemyArmies: [{ cityName: 'Susa', lat: 37.96, lon: 23.2, uid: 2, faction: 'P', role: 'garrison', troops: { saparabara: 3 }, xp: {}, movePath: null, moveAction: null, moveSegIdx: 0, moveFrac: 0 }],
      lastBattleResult: 'loss', defenseMode: 1, roadBattle: 1, defensePlayerArmyIdx: 0, attackingEnemyArmyIdx: 0 },
    local: { seenMapBriefing: true, showCoachMarks: false },
    url: 'ancient-map.html', waitFor: 'typeof window.tickArmies === "function" && !!JSON.parse(sessionStorage.getItem("armies"))[0].moveDestCityName',
    setup: 'window.__l = function(){ return JSON.parse(sessionStorage.getItem("armies"))[0]; }; window.__dest = __l().moveDestCityName;' +
      'for (var k = 0; k < 5000 && __l().moving; k++) window.tickArmies();',
    checks: [
      { name: 'it retreats to the nearest city', expr: 'window.__dest', expect: 'Corinth' },
      { name: 'and gets there',                  expr: '__l().lat + "," + __l().lon', expect: '37.94,22.93' }
    ]
  },
  ROAD_CONTACT('s3-12-march-into-parked-army', 'Marching into an enemy army that has stopped starts a road battle', 'greece',
    { movePath: [[20, 20], [20, 60]] }, { lon: 22 }, [
      { name: 'the road battle panel opens',   expr: 'window.__up("road-panel")', expect: true },
      { name: 'and time stops',                expr: 'window.isTimeRunning()', expect: false },
      { name: 'where the armies meet, not past it', expr: 'window.__lon > 21.8 && window.__lon < 22', expect: true }
    ]),
  ROAD_CONTACT('s3-12-march-away', 'An army can march away from a stopped enemy beside it', 'greece',
    { lon: 22.05, movePath: [[20, 22.05], [20, 60]] }, { lon: 22 }, [
      { name: 'no road battle',                expr: 'window.__up("road-panel")', expect: false },
      { name: 'and it gets away',              expr: 'window.__lon > 23', expect: true }
    ]),
  ROAD_CONTACT('s3-12-both-stopped', 'Two stopped armies side by side do not fight', 'greece',
    { lon: 22.05 }, { lon: 22 }, [
      { name: 'no road battle',                expr: 'window.__up("road-panel")', expect: false }
    ]),
  ROAD_CONTACT('s3-12-city-attack-stays-a-siege', 'Attacking a city with an enemy army in it opens the city attack, not a road battle', 'persia',
    { lat: THEBES.lat + 0.6, lon: THEBES.lon, movePath: [[THEBES.lat + 0.6, THEBES.lon], [THEBES.lat, THEBES.lon]],
      moveDestCityName: 'Thebes', moveDestLat: THEBES.lat, moveDestLon: THEBES.lon, moveAttackMapType: 'grand' },
    { cityName: 'Thebes', lat: THEBES.lat, lon: THEBES.lon }, [
      { name: 'the city attack panel opens',   expr: 'window.__up("cityatk-panel")', expect: true },
      { name: 'no road battle',                expr: 'window.__up("road-panel")', expect: false }
    ]),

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
  CAPITAL_PANEL('s2-13-persepolis-attack-panel', 'persian', 'Persepolis', 29.93, 52.89, 'greece', { hoplite: 9 }),

  /* ---- §2.5: an enemy army that defends a city keeps its losses ---- */
  { id: 's2-5-defender-launch', title: 'A defending army enters the battle with its own health and ids', covers: ['AUDIT §2.5'],
    session: DEFENDER_SESSION(), local: { seenMapBriefing: true, seenBattleBriefing: true, showCoachMarks: false },
    url: 'ancient-map.html', waitFor: LAUNCH_AND_DEPLOY,
    setup: 'window.__b = soldiers.filter(function(s){ return s.team === "B" && s.kind !== "general"; });',
    checks: [
      { name: 'garrison and army all deploy (37 + 7)', expr: 'window.__b.length', expect: 44 },
      { name: 'seven of them carry the army\'s ids',   expr: 'window.__b.filter(function(s){ return s._formationId; }).length', expect: 7 },
      { name: 'the ids are all different',
        expr: 'Object.keys(window.__b.reduce(function(o,s){ if (s._formationId) o[s._formationId] = 1; return o; }, {})).length', expect: 7 },
      { name: 'the three wounded units start at half health',
        expr: 'window.__b.filter(function(s){ return Math.abs(s.hp - 300) < 1 && s.subtype === "hoplite"; }).length', expect: 3 },
      { name: 'the briefing counted all 44 units',     expr: 'sessionStorage.getItem("__brief").split("/")[0]', expect: '44' }
    ] },
  { id: 's2-5-defender-round-trip', title: 'Map to battle and back: after a lost attack the defenders stay weakened', covers: ['AUDIT §2.5'],
    session: DEFENDER_SESSION(), local: { seenMapBriefing: true, seenBattleBriefing: true, showCoachMarks: false },
    url: 'ancient-map.html',
    /* In the battle: kill four of the army's units, lose, dismiss. Then wait for the map. */
    waitFor: '(function(){ if (sessionStorage.getItem("__fought")) return typeof window.onYearAdvance === "function" && !sessionStorage.getItem("battleFormationReport");' +
      'if (!' + LAUNCH_AND_DEPLOY + ') return false;' +
      'var own = soldiers.filter(function(s){ return s.team === "B" && s._formationId; });' +
      'own.filter(function(s){ return s.subtype === "hoplite"; }).slice(0,3).concat(own.filter(function(s){ return s.subtype === "psiloi"; }).slice(0,1))' +
      '  .forEach(function(s){ s.hp = 0; s.alive = false; });' +
      'sessionStorage.setItem("__fought", String(own.length)); endBattle("RED", "test"); setTimeout(dismissResults, 0); return false; })()',
    checks: [
      { name: 'two hoplites and one psiloi are left',
        expr: 'JSON.stringify(' + EA + '[0].troops)', expect: '{"hoplite":2,"psiloi":1}' },
      { name: 'the army still holds Thebes',       expr: EA + '[0].cityName', expect: 'Thebes' },
      { name: 'nothing is left staged for the next battle',
        expr: 'sessionStorage.getItem("aiOverrideTroops") === null && sessionStorage.getItem("aiOverrideXp") === null', expect: true }
    ] },
  DEFENDER_RETURN('s2-5-defender-win-retreats', 'After a won attack the surviving defenders retreat with their losses', 'win',
    { enemyArmies: [DEFENDER({ troops: { hoplite: 5 }, xp: { hoplite: XP(5, 600, 600) } }),
                    DEFENDER({ cityName: 'Sparta', lat: 37.08, lon: 22.43, troops: { hoplite: 4 }, xp: { hoplite: XP(4, 600, 600) } })],
      battleFormationReport: { blue: {}, red: { hoplite: [RED('h5_0', false, 0), RED('h5_1', false, 0), RED('h5_2', false, 0), RED('h5_3', true, 150), RED('h5_4', true, 600), RED(null, false, 0), RED(null, true, 600)] } } },
    [ { name: 'two of five are left',               expr: EA + '[0].troops.hoplite', expect: 2 },
      { name: 'the wounded one stays wounded',      expr: EA + '[0].xp.hoplite[0].hpRem', expect: 150 },
      { name: 'its defeat is remembered',           expr: 'typeof ' + EA + '[0].beatenAt', expect: 'number' },
      { name: 'it earned experience',               expr: EA + '[0].xp.hoplite[0].xp', expect: 2 },
      { name: 'it is on the march away',            expr: '!!' + EA + '[0].movePath || ' + EA + '[0].cityName !== "Thebes"', expect: true },
      { name: 'an army elsewhere is untouched',     expr: EA + '[1].troops.hoplite', expect: 4 },
      { name: 'surviving garrison units form no army', expr: EA + '.length', expect: 2 } ]),
  DEFENDER_RETURN('s2-5-defender-wiped-out', 'A defending army with no survivors is removed, win or lose', 'loss',
    { aiState: { momentum: 0, doctrine: 'defensive', strikeArmyIdx: 1, raidArmyIdx: 0, lastChokeKeys: [], recruitCooldown: {} },
      enemyArmies: [DEFENDER({ troops: { hoplite: 2 }, xp: { hoplite: XP(2, 600, 600) } }),
                    DEFENDER({ cityName: 'Sparta', lat: 37.08, lon: 22.43, role: 'strike', troops: { hoplite: 4 }, xp: { hoplite: XP(4, 600, 600) } })],
      battleFormationReport: { blue: {}, red: { hoplite: [RED('h2_0', false, 0), RED('h2_1', false, 0), RED(null, true, 600)] } } },
    [ { name: 'only the other army is left',        expr: EA + '.map(function(a){ return a.cityName; }).join()', expect: 'Sparta' },
      { name: 'the strike order follows its army',  expr: 'JSON.parse(sessionStorage.getItem("aiState")).strikeArmyIdx', expect: 0 },
      { name: 'the raid order is cleared',          expr: 'JSON.parse(sessionStorage.getItem("aiState")).raidArmyIdx', expect: -1 } ]),
  DEFENDER_RETURN('s2-5-bystander-without-records', 'Control: an army that did not fight is left alone', 'loss',
    { enemyArmies: [DEFENDER({ troops: { hoplite: 6 }, xp: {} })],
      battleFormationReport: { blue: {}, red: { hoplite: [RED(null, false, 0), RED(null, true, 600)] } } },
    [ { name: 'it still has all six units',         expr: EA + '[0].troops.hoplite', expect: 6 } ]),

  /* ---- §2.6 / §2.16: rebels fight alone, and nothing leaks to the next battle ---- */
  { id: 's2-16-rebel-city-fights-alone', title: 'An enemy army beside a rebel city joins neither the briefing nor any battle', covers: ['AUDIT §2.16', 'AUDIT §2.6'],
    session: DEFENDER_SESSION({ neutralCities: ['Thebes'], neutralCityYear: { Thebes: 491 }, aiOverrideTroops: { immortals: 12 } }),
    local: { seenMapBriefing: true, seenBattleBriefing: true, showCoachMarks: false },
    url: 'ancient-map.html', waitFor: LAUNCH_AND_DEPLOY,
    setup: 'window.__b = soldiers.filter(function(s){ return s.team === "B" && s.kind !== "general"; });',
    checks: [
      { name: 'the briefing lists the 37 rebels',   expr: 'sessionStorage.getItem("__brief").split("/")[0]', expect: '37' },
      { name: '37 rebels deploy',                   expr: 'window.__b.length', expect: 37 },
      { name: 'no Greek unit is among them',        expr: 'window.__b.filter(function(s){ return UNIT_STATS[s.subtype].side === "greece"; }).length', expect: 0 },
      { name: 'nothing is staged for a later one',  expr: 'sessionStorage.getItem("__staged")', expect: 'null' } ] },

  /* ---- Dev tools: both unlocks stay on from map to battle and back, but stay out of saves ---- */
  { id: 'dev-unlocks-survive-battle', title: 'Dev: both unlocks are still on after a battle, and never enter a save', covers: ['Dev tools'],
    session: { playerSide: 'greece', difficulty: 'normal', mapYear: 490, treasury: 100000, taxRate: 8, orbitAngle: 90, temples: [], armyTroops: { hoplite: 3 } },
    local: { seenMapBriefing: true, seenBattleBriefing: true, showCoachMarks: false },
    /* techEffects is dropped on the way back, so what is read there was rebuilt by the returning map. */
    waitFor: '(function(){ var S = sessionStorage, go = function(u){ location.href = new URL(u, document.baseURI).href; return false; };' +
      'if (typeof BATTLE_TECH === "object") { if (S.getItem("__step") !== "1") return false; S.setItem("__step", "2");' +
      '  S.setItem("__battle", Object.keys(BATTLE_TECH.A.unlockedShouts).length + "/" + Object.keys(BATTLE_TECH.A.unitUnlocks).length); S.removeItem("techEffects"); return go("ancient-map.html?t=1"); }' +
      'if (typeof window.onYearAdvance !== "function") return false;' +
      'if (S.getItem("__step") === "2") return !!S.getItem("techEffects");' +
      'if (S.getItem("__step")) return false; S.setItem("__step", "1");' +
      'document.getElementById("dev-unlock-troops").click(); document.getElementById("dev-unlock-tech").click();' +
      'return go("line-battle.html?from=map&mapType=small&city=Sardis"); })()',
    url: 'ancient-map.html',
    setup: 'var S = sessionStorage, T = document.getElementById("dev-unlock-troops"), G = document.getElementById("dev-unlock-tech"), fx = function(){ var g = JSON.parse(S.getItem("techEffects")).greece; return Object.keys(g.unlockedShouts).length + "/" + Object.keys(g.unitUnlocks).length; };' +
      'window.__m = { back: fx(), labels: T.textContent + "|" + G.textContent, inSave: "devUnlocks" in ptlCampaignSnapshot() };' +
      'G.click(); window.__m.troopsOnly = fx(); window.__m.kept = S.getItem("devUnlocks"); T.click(); window.__m.none = fx(); T.click(); G.click();' +
      'ptlRestoreSnapshot(ptlCampaignSnapshot()); window.__m.loaded = S.getItem("devUnlocks");',
    checks: [
      { name: 'the battle has all shouts and troops',       expr: 'sessionStorage.getItem("__battle")', expect: '6/3' },
      { name: 'back on the map they are still unlocked',    expr: 'window.__m.back', expect: '6/3' },
      { name: 'both buttons say so',                        expr: '/Troops Unlocked\\|.*Temple Tech Unlocked/.test(window.__m.labels)', expect: true },
      { name: 'temple tech switches off by itself',         expr: 'window.__m.troopsOnly + " " + window.__m.kept', expect: '0/3 {"troops":true,"tech":false}' },
      { name: 'and both can be off',                        expr: 'window.__m.none', expect: '0/0' },
      { name: 'a save does not carry them',                 expr: 'window.__m.inSave', expect: false },
      { name: 'and loading a save clears them',             expr: 'window.__m.loaded', expect: null }
    ] },

  /* ---- Dev tools: Unlock Temple Tech. Click it on the map, then go on to a battle ---- */
  ...['greece', 'persia'].map(function (side) {
  var units = side === 'greece' ? 'alexandrian,ekdromoi,hetairoi' : 'heavyCav,heavySkirmisher,scytheChariot,warElephant';
  var KEYS = function (o) { return 'Object.keys(' + o + ').sort().join()'; };
  return { id: 'dev-unlock-temple-tech-' + side, title: 'Dev: Unlock Temple Tech gives ' + side + ' every temple tech, free, on the map and in battle', covers: ['Dev tools'],
    session: { playerSide: side, difficulty: 'normal', mapYear: 490, treasury: 100000, taxRate: 8, orbitAngle: 90, temples: [],
               armyTroops: side === 'greece' ? { hoplite: 3 } : { saparabara: 3 } },
    local: { seenMapBriefing: true, seenBattleBriefing: true, showCoachMarks: false },
    waitFor: '(function(){ if (typeof BATTLE_TECH === "object") return true; if (typeof window.onYearAdvance !== "function" || window.__k) return false; window.__k = 1;' +
      'var S = sessionStorage, b = document.getElementById("dev-unlock-tech"), fx = function(){ return S.getItem("techEffects"); };' +
      'var saved = function(){ return S.getItem("treasury") + S.getItem("temples") + S.getItem("templeUnlocked"); }; var s0 = saved();' +
      'b.click(); var on = fx(); b.click(); var off = fx(); b.click();' +
      'S.setItem("__r", JSON.stringify({ again: fx() === on, off: JSON.parse(off), free: saved() === s0, label: b.textContent }));' +
      'location.href = new URL("line-battle.html?from=map&mapType=small&city=Sardis", document.baseURI).href; return false; })()',
    url: 'ancient-map.html',
    setup: 'window.__m = JSON.parse(sessionStorage.getItem("__r"));',
    checks: [
      { name: 'the battle has all six shouts',            expr: KEYS('BATTLE_TECH.A.unlockedShouts'), expect: 'berserk,flood,heal,pressLine,rally,terrorize' },
      { name: 'and all eight general abilities',          expr: KEYS('BATTLE_TECH.A.unlockedGeneralAbilities'), expect: 'archerRange,armorPierce,attackBuff,boltFromAbove,defenseBuff,fearAura,frenzy,spearDurable' },
      { name: 'and every troop type',                     expr: KEYS('BATTLE_TECH.A.unitUnlocks'), expect: units },
      { name: 'and the largest general bars',             expr: '[BATTLE_TECH.A.barLingerMult, BATTLE_TECH.A.barRadiusMult, BATTLE_TECH.A.barExtraCount, BATTLE_TECH.A.barWedgeDeg].join()', expect: '5,8,3,40' },
      { name: 'the enemy gains nothing',                  expr: KEYS('BATTLE_TECH.B.unlockedShouts') + ' + ' + KEYS('BATTLE_TECH.B.unitUnlocks') + ' + BATTLE_TECH.B.barRadiusMult', expect: '1' },
      { name: 'no gold is spent and no temple appears',   expr: 'window.__m.free', expect: true },
      { name: 'a second click switches it off',           expr: KEYS('window.__m.off.' + side + '.unlockedShouts') + ' + ' + KEYS('window.__m.off.' + side + '.unitUnlocks') + ' + window.__m.off.' + side + '.barRadiusMult', expect: '1' },
      { name: 'the button says it is on',                 expr: 'window.__m.again && /Temple Tech Unlocked/.test(window.__m.label)', expect: true }
    ] };
  }),

  /* ---- A city garrison is not an army: never drawn as one, never billed ---- */
  { id: 's-garrison-not-in-replenish', title: 'Defending a city: garrison losses show in the results, not in the replenish panel',
    covers: ['CLAUDE.md §5 battle handoff'],
    session: { playerSide: 'greece', difficulty: 'normal', mapYear: 490, treasury: 100000, taxRate: 8, orbitAngle: 90,
      armies: [{ cityName: 'Thebes', lat: THEBES.lat, lon: THEBES.lon, troops: { hoplite: 5 }, xp: { hoplite: XP(5, 600, 600) }, uid: 1 }],
      enemyArmies: [DEFENDER({ faction: 'P', role: 'strike', strikeTarget: '38.32,23.32', troops: { saparabara: 6 }, xp: { saparabara: XP(6, 300, 300) } })],
      armyTroops: { hoplite: 9 },
      armyXp: { hoplite: XP(5, 600, 600).concat([1, 2, 3, 4].map(function () { return { id: null, xp: 0, kills: 0, hpRem: 600, hpCap: 600, garrison: true }; })) },
      enemyTroops: { saparabara: 6 }, enemyXp: { saparabara: XP(6, 300, 300) },
      defenseMode: 1, attackingCity: 'Thebes', attackingEnemyArmyIdx: 0, defensePlayerArmyIdx: 0, defenseGarrMelee: 4 },
    local: { seenMapBriefing: true, seenBattleBriefing: true, showCoachMarks: false },
    url: 'line-battle.html?from=map&mapType=grand&city=Thebes&defenseMode=1',
    /* Lose two of the army's units and three of the garrison's, win, go back to the map. */
    waitFor: '(function(){ if (sessionStorage.getItem("__fought")) return typeof window.onYearAdvance === "function" && document.getElementById("replenish-panel").style.display === "flex";' +
      'if (!' + LAUNCH_AND_DEPLOY + ') return false;' +
      'var a = soldiers.filter(function(s){ return s.team === "A" && s.kind === "melee"; }), g = a.filter(function(s){ return s._isGarrison; });' +
      'a.filter(function(s){ return !s._isGarrison; }).slice(0,2).concat(g.slice(0,3)).forEach(function(s){ s.hp = 0; s.alive = false; });' +
      'endBattle("BLUE", "test"); sessionStorage.setItem("__fought", document.getElementById("results-breakdown").textContent);' +
      'setTimeout(dismissResults, 0); return false; })()',
    checks: [
      { name: 'the results screen still lists the garrison', expr: 'sessionStorage.getItem("__fought").indexOf("City Garrison") >= 0', expect: true },
      { name: 'the panel counts only the army\'s two units',
        expr: '(document.getElementById("rep-cas-rows").textContent.match(/\\d+ formations? lost/) || [])[0]', expect: '2 formations lost' },
      { name: 'the army keeps its own three units',          expr: 'JSON.parse(sessionStorage.getItem("armies"))[0].troops.hoplite', expect: 3 },
      { name: 'the garrison did not become an army',         expr: 'JSON.parse(sessionStorage.getItem("armies")).length', expect: 1 }
    ] },
  { id: 's-field-army-label', title: 'An enemy army without strike or raid orders is labelled a field army', covers: [],
    session: { playerSide: 'persia', difficulty: 'normal', mapYear: 490, treasury: 100000, taxRate: 8, orbitAngle: 90, enemyArmies: [DEFENDER()] },
    local: { seenMapBriefing: true, showCoachMarks: false },
    url: 'ancient-map.html', waitFor: 'typeof window.onYearAdvance === "function" && !!' + ENEMY_ICON,
    setup: ENEMY_ICON + '.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));',
    checks: [
      { name: 'it says Field Army',  expr: '/Field Army/.test((document.querySelector(".leaflet-popup") || {}).textContent)', expect: true },
      { name: 'it does not say Garrison', expr: '/Garrison/.test((document.querySelector(".leaflet-popup") || {}).textContent)', expect: false }
    ] },

  /* ---- §2.19: lightning keeps ignoring armor (owner rule); the general is credited with its kills and his own ---- */
  { id: 's2-19-lightning-credited', title: 'Lightning ignores armor, and the results credit the general with its kills and melee kills', covers: ['AUDIT §2.19'],
    session: { playerSide: 'greece', armyTroops: { hoplite: 6 }, armyXp: { hoplite: XP(6, 600, 600) } },
    local: { seenBattleBriefing: true, showCoachMarks: false },
    url: 'line-battle.html?from=map&mapType=small&city=Sardis', waitFor: LAUNCH_AND_DEPLOY,
    /* Force the real once-a-second roll to hit chosen units. The third victim has only
       10 hp left, and the fourth strike lands after the player's general has died. */
    setup: 'window.getAbilityStrengthFor = function(t, a){ return a === "boltFromAbove" ? 1 : 0; }; Math.random = function(){ return 0; };' +
      'window.__of = function(t){ return soldiers.filter(function(s){ return s.team === t && s.kind === "melee"; }); };' +
      'window.__gen = function(t){ return soldiers.filter(function(s){ return s.team === t && s.kind === "general"; })[0]; };' +
      'window.__hit = function(s){ var h = s.hp; s._enemyBarUntil = scaledTime + 5000; s._boltNextRollTime = null; updateAggrFill(); s._enemyBarUntil = 0; return h - s.hp; };' +
      'window.__res = function(){ renderBattleBreakdown(buildBattleBreakdown()); return [].map.call(document.querySelectorAll("#results-breakdown .rb-group"), function(g){' +
      '  var o = { title: g.querySelector(".rb-group-title").textContent, bolt: null };' +
      '  [].forEach.call(g.querySelectorAll("tbody tr"), function(r){ var n = +r.cells[2].textContent.replace(/,/g, "");' +
      '    if (/General/.test(r.cells[0].textContent)) o.bolt = n; if (r.className === "rb-total") { o.killed = n; o.lost = +r.cells[3].textContent.replace(/,/g, ""); } }); return o; }); };' +
      'initBattleStats(); window.__none = window.__res(); var b = window.__of("B"), a = window.__of("A");' +
      'b[0].unitArmor = 0.75; window.__armored = window.__hit(b[0]); window.__hit(b[1]); b[2].hp = 10; window.__hit(b[2]);' +
      'window.__gen("A").alive = false; window.__hit(b[3]); window.__hit(a[0]);' +
      /* Then one ordinary sword blow, at a unit with 7 hp left. */
      'window.__st = [_battleStats.dealt.A.general, _battleStats.taken.B.melee, _battleStats.hits.A.general].join(); b[4].hp = 7; b[4].unitArmor = 0; applyDamage(b[4], 5000, "A", window.__gen("A")); a[1]._formationKills = 77; window.__r = window.__res();' +
      'window.__mine = window.__r.filter(function(g){ return /Your Army/.test(g.title); })[0]; window.__foe = window.__r.filter(function(g){ return !/Your Army/.test(g.title); })[0];',
    checks: [
      { name: 'an armored unit still takes the full 20',        expr: 'window.__armored', expect: 20 },
      { name: 'no General row before any strike',               expr: 'window.__none.every(function(g){ return g.bolt === null; })', expect: true },
      { name: 'the general gets 20+20+10+20, and 7 by sword',   expr: 'window.__gen("A")._formationKills', expect: 77 },
      { name: 'the enemy general gets only its own strike',     expr: 'window.__gen("B")._formationKills', expect: 20 },
      { name: 'half the kills go to the General row',           expr: 'window.__mine.bolt > 0 && Math.abs(window.__mine.bolt * 2 - window.__mine.killed) <= 1', expect: true },
      { name: 'killed still adds up to the enemy\'s losses',    expr: 'window.__mine.killed > 0 && Math.abs(window.__mine.killed - window.__foe.lost) <= 1', expect: true },
      { name: 'the enemy general\'s kills show on its side',    expr: 'window.__foe.bolt > 0 && window.__foe.bolt === window.__foe.killed', expect: true },
      { name: 'troops gain no kills from it',                   expr: 'window.__of("A").reduce(function(n, s){ return n + (s._formationKills || 0); }, 0)', expect: 77 },
      { name: 'the stats panel counts lightning, not as a hit', expr: 'window.__st', expect: '70,70,0' }
    ] },

  /* ---- Small fixes: §3.10, §3.5, §2.15 ---- */
  { id: 's3-10-import-name-clamped', title: 'The title screen limits an imported save name to 20 characters', covers: ['AUDIT §3.10'],
    session: {}, url: 'index.html', waitFor: 'typeof ptlImportSave === "function"',
    setup: 'window.__imp = function(name){ var m = { v: 1, ts: 1, year: 490, faction: "greece", data: { playerSide: "greece" } };' +
      '  if (name !== undefined) m.name = name; return ptlImportSave("slot1", JSON.stringify(m)) + "|" + ptlReadSave("slot1").name; };',
    checks: [
      { name: 'a long name is cut to 20',      expr: 'window.__imp("The Very Long Campaign Of Darius The Great")', expect: 'true|The Very Long Campai' },
      { name: 'a short name is unchanged',     expr: 'window.__imp("Darius")', expect: 'true|Darius' },
      { name: 'a save without a name imports', expr: 'window.__imp()', expect: 'true|undefined' }
    ] },
  { id: 's3-5-battle-text-escaped', title: 'Text from a loaded save cannot run as code in the battle panels', covers: ['AUDIT §3.5'],
    session: { playerSide: 'greece', armyTroops: { hoplite: '<img src=x onerror="window.__PWNED=1">', toxotai: 3 }, armyXp: {},
               techEffects: { greece: { unitUnlocks: { 'x"><img src=y onerror="window.__PWNED2=1">': true } }, persia: {} } },
    local: { seenBattleBriefing: true, showCoachMarks: false },
    url: 'line-battle.html?from=map&mapType=small&city=Sardis',
    waitFor: 'typeof gameScene === "object" && gameScene && !!gameScene.add && document.querySelectorAll("#troop-selector .sub-btn").length > 0',
    setup: 'renderSelector();',
    checks: [
      { name: 'no image injected by a unit count',   expr: 'document.querySelectorAll("img[src=\'x\']").length', expect: 0 },
      { name: 'no image injected by a tech name',    expr: 'document.querySelectorAll("img[src=\'y\']").length', expect: 0 },
      { name: 'nothing ran',                         expr: 'typeof window.__PWNED + typeof window.__PWNED2', expect: 'undefinedundefined' },
      { name: 'an ordinary count still shows',
        expr: 'document.querySelector("#troop-selector [data-sub=toxotai] .s-cnt").textContent', expect: '0 / 3' }
    ] },
  { id: 's2-15-razed-city-population', title: 'An erased city shows the tenth of its population that is left', covers: ['AUDIT §2.15'],
    session: { playerSide: 'greece', difficulty: 'normal', mapYear: 490, treasury: 100000, taxRate: 8, orbitAngle: 90,
      capturedCities: ['Sardis', 'Gordion'], slavedCities: ['Gordion'], erasedCities: { Sardis: { newName: 'Nea Hellas', history: 'Rebuilt' } },
      aiState: NO_RECRUIT, enemyArmies: [] },
    local: { seenMapBriefing: true, showCoachMarks: false },
    url: 'ancient-map.html', waitFor: 'typeof window.onYearAdvance === "function" && document.querySelectorAll(".leaflet-marker-icon").length > 80',
    /* Click every marker and note the population its popup shows. */
    setup: 'window.__read = function(){ var out = {}; [].forEach.call(document.querySelectorAll(".leaflet-marker-icon"), function(e){' +
      '  e.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));' +
      '  var ps = document.querySelectorAll(".leaflet-popup"), p = ps[ps.length - 1], m = p && p.textContent.match(/Population: ([\\d,]+)/);' +
      '  if (m) out[p.querySelector(".pname").textContent] = +m[1].replace(/,/g, ""); }); return out; };' +
      'window.__p0 = window.__read(); Math.random = function(){ return 0.9; }; window.onYearAdvance();' +
      'if (window.isTimeRunning && window.isTimeRunning()) window.toggleTime(); window.__p1 = window.__read();',
    checks: [
      { name: 'the erased city shows a tenth',            expr: 'window.__p0["Nea Hellas"]', expect: 5937 },
      { name: 'still about a tenth after a year',         expr: 'window.__p1["Nea Hellas"] > 0 && window.__p1["Nea Hellas"] < 5937 * 1.2', expect: true },
      { name: 'the enslaved city is unchanged',           expr: 'window.__p0["Gordion"]', expect: 30000 },
      { name: 'an untouched enemy city is unchanged',     expr: 'window.__p0["Damascus"]', expect: 237456 }
    ] },
  { id: 's1-5-army-records-cleaned', title: 'A doctored army record in a loaded save cannot run code on the map', covers: ['AUDIT §1.5'],
    session: { playerSide: 'greece', difficulty: 'normal', mapYear: 490, treasury: 100000, taxRate: 8, orbitAngle: 90,
      armies: [{ cityName: 'Athens', lat: 38, lon: 23.73, uid: 1, xp: { hoplite: XP(2, 600, 600) }, troops: { hoplite: '<img src=x onerror="window.__PWNED=1">' } }],
      enemyArmies: [{ cityName: 'Sardis', lat: 38.49, lon: 28.04, faction: 'P', role: 'garrison', xp: {}, troops: { saparabara: 7, immortals: '3' },
                      moveAction: 'move', movePath: null, moveDestName: '<img src=x onerror="window.__PWNED=1">' }] },
    local: { seenMapBriefing: true, showCoachMarks: false },
    url: 'ancient-map.html', waitFor: 'typeof window.onYearAdvance === "function" && document.querySelectorAll(".leaflet-marker-icon").length > 80',
    setup: '[].forEach.call(document.querySelectorAll(".leaflet-marker-icon"), function(e){ e.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });' +
      'window.__pop = [].map.call(document.querySelectorAll(".leaflet-popup"), function(p){ return p.innerHTML; }).join("");',
    checks: [
      { name: 'no image injected',               expr: 'document.querySelectorAll("img[src=\'x\']").length + (/<img src="?x/.test(window.__pop) ? 1 : 0)', expect: 0 },
      { name: 'nothing ran',                     expr: 'typeof window.__PWNED', expect: 'undefined' },
      { name: 'the bad count becomes zero',      expr: 'JSON.parse(sessionStorage.getItem("armies"))[0].troops.hoplite', expect: 0 },
      { name: 'good counts are kept',            expr: 'JSON.stringify(' + EA + '[0].troops)', expect: '{"saparabara":7,"immortals":3}' },
      { name: 'the next save would be clean',    expr: '/[<>]/.test(JSON.stringify(ptlCampaignSnapshot()))', expect: false }
    ] },
  { id: 's1-5-ordinary-armies-untouched', title: 'Control: ordinary army records load exactly as saved', covers: ['AUDIT §1.5'],
    session: DEFENDER_SESSION({ orbitAngle: 90 }), local: { seenMapBriefing: true, showCoachMarks: false },
    url: 'ancient-map.html', waitFor: 'typeof window.onYearAdvance === "function"',
    checks: [
      { name: 'the player army is identical', expr: 'sessionStorage.getItem("armies")', expect: JSON.stringify(DEFENDER_SESSION().armies) },
      { name: 'the enemy army is identical',  expr: 'sessionStorage.getItem("enemyArmies")', expect: JSON.stringify(DEFENDER_SESSION().enemyArmies) }
    ] },
  LOAD_BAD_SAVE('s1-6-doctored-save-title', 'index.html', 'title screen'),
  LOAD_BAD_SAVE('s1-6-doctored-save-map', 'ancient-map.html', 'map'),
  LOAD_GOOD_SAVE('s1-6-normal-save-title', 'index.html', 'title screen'),
  LOAD_GOOD_SAVE('s1-6-normal-save-map', 'ancient-map.html', 'map'),
  { id: 's1-6-temple-id-in-button', title: 'A doctored temple id cannot run code from the Burn button', covers: ['AUDIT §1.6'],
    session: { playerSide: 'greece', difficulty: 'normal', mapYear: 490, treasury: 100000, taxRate: 8, orbitAngle: 90,
      temples: ["x');window.__PWNED=1;('", 't7'].map(function (tid) {
        return { tid: tid, god: 'zeus', city: 'Athens', slot: 0, status: 'done', completeYear: 495, startYear: 496 }; }) },
    local: { seenMapBriefing: true, showCoachMarks: false },
    url: 'ancient-map.html', waitFor: 'typeof window.onYearAdvance === "function" && typeof window.openTempleManager === "function"',
    setup: 'window.openTempleManager("Athens"); window.__act = [].map.call(document.querySelectorAll(".tm-burn"), function(b){ return b.getAttribute("onclick"); });' +
      'document.querySelector(".tm-burn").click(); document.querySelector(".tm-burn-yes").click();',
    checks: [
      { name: 'clicking Burn runs nothing extra', expr: 'typeof window.__PWNED', expect: 'undefined' },
      { name: 'an ordinary id is unchanged',      expr: 'window.__act[1]', expect: "window.templeBurnAction('t7')" },
      { name: 'Burn still burns that temple',     expr: 'document.querySelectorAll(".tm-burn").length', expect: 1 }
    ] },
  /* AUDIT 2.9: Burn asks first. __s() lists the temples left in storage. */
  { id: 's2-9-burn-asks-first', title: 'Burning a temple asks first, and only a confirmed burn destroys it', covers: ['AUDIT §2.9'],
    session: { playerSide: 'greece', difficulty: 'normal', mapYear: 490, treasury: 100000, taxRate: 8, orbitAngle: 90,
      temples: [['t7', 'zeus'], ['t8', 'zeus']].map(function (t, i) {
        return { tid: t[0], god: t[1], city: 'Athens', slot: i, status: 'done', completeYear: 495, startYear: 496 }; }) },
    local: { seenMapBriefing: true, showCoachMarks: false },
    url: 'ancient-map.html', waitFor: 'typeof window.onYearAdvance === "function" && typeof window.openTempleManager === "function"',
    setup: 'window.__s = function(){ return JSON.parse(sessionStorage.getItem("temples")).map(function(t){ return t.tid; }).join(); };' +
      'window.__c = function(sel){ var e = document.querySelector(sel); if (e) e.click(); return !!e; };' +
      'window.__r = {}; window.openTempleManager("Athens"); __c(".tm-burn");' +
      '__r.asked = __s(); __r.text = document.getElementById("temple-manage-list").textContent;' +
      '__r.first = document.querySelector(".tm-row .tm-btn").textContent;' +
      '__c(".tm-keep"); __r.kept = __s() + " " + document.querySelectorAll(".tm-burn-yes").length;' +
      '__c(".tm-burn"); window.closeTempleManager(); window.openTempleManager("Athens"); __r.reopened = __s() + " " + document.querySelectorAll(".tm-burn-yes").length;' +
      'if (window.templeBurnConfirm) window.templeBurnConfirm(); __r.stray = __s();' +
      '[].slice.call(document.querySelectorAll(".tm-burn"), -1)[0].click(); __c(".tm-burn-yes"); __r.burned = __s();' +
      '__c(".tm-burn"); __c(".tm-burn-yes"); __r.last = __s() + "|" + document.getElementById("temple-manage-panel").style.display;',
    checks: [
      { name: 'clicking Burn destroys nothing yet',      expr: '__r.asked', expect: 't7,t8' },
      { name: 'it asks, naming the god',                 expr: '/Burn the temple of Zeus\\?/i.test(__r.text)', expect: true },
      { name: 'Keep sits where Burn was',                expr: '__r.first', expect: 'Keep' },
      { name: 'Keep leaves both temples standing',       expr: '__r.kept', expect: 't7,t8 0' },
      { name: 'closing the panel drops the question',    expr: '__r.reopened', expect: 't7,t8 0' },
      { name: 'a confirm with no question does nothing', expr: '__r.stray', expect: 't7,t8' },
      { name: 'confirming burns the chosen temple only', expr: '__r.burned', expect: 't7' },
      { name: 'burning the last temple closes the panel', expr: '__r.last', expect: '|none' }
    ] },

  /* ---- AUDIT 2.8: a marching army joins the army it was sent to, whatever happens to the list ----
     __order sends army i to merge with army j through the real Merge button and marker click;
     __march runs the clock until n armies are left or nobody is marching. __a() is "city troops" per army. */
  MERGE('s2-8-merge-right-army', 'An army marching to merge still finds its target after another merge',
    [['Corinth', 10], ['Athens', 20], ['Thebes', 5], ['Miletus', 100], ['Smyrna', 40]],
    '__order(2, 3); __order(0, 1); __march(4); window.__mid = __a(); __march(3); window.__pop = document.getElementById("order-complete-body").textContent;',
    [ { name: 'the other merge lands first',   expr: '__mid', expect: 'Athens 30, Thebes 5, Miletus 100, Smyrna 40' },
      { name: 'the army joins Miletus',        expr: '__a()', expect: 'Athens 30, Miletus 105, Smyrna 40' },
      { name: 'the announcement says Miletus', expr: '/Miletus/.test(__pop)', expect: true } ]),
  MERGE('s2-8-merge-target-gone', 'If the target army is gone, the marching army stops and stays its own army',
    [['Thebes', 5], ['Miletus', 100], ['Ephesus', 40], ['Smyrna', 30]],
    '__order(0, 1); __order(1, 2); __march(0);',
    [ { name: 'it joins nobody',             expr: '__a()', expect: 'Thebes 5, Ephesus 140, Smyrna 30' },
      { name: 'it is no longer marching',    expr: '!!__l()[0].moving', expect: false },
      { name: 'it can be sent on to another army', expr: '__order(0, 2); __march(2); __a()', expect: 'Ephesus 140, Smyrna 35' } ]),
  /* __apart is how far apart the merging armies were just before they joined. */
  MERGE('s2-8-chase-target', 'A merging army follows a target that has marched away',
    [['Miletus', 5], ['Ephesus', 100], ['Athens', 40]],
    '__order(0, 1); __order(1, 2); __ticks(2); window.__aim = __l()[0].moveDestCityName; __march(2); window.__gap = __apart; window.__n = __a(); window.__pop = __popup();',
    [ { name: 'it heads for where the target is going', expr: '__aim', expect: 'Athens' },
      { name: 'they join',                      expr: '__n', expect: 'Ephesus 105, Athens 40' },
      { name: 'and only when they are together', expr: '__gap < 0.1', expect: true } ]),
  MERGE('s2-8-chase-moved-later', 'The target leaves while the other army is on its way',
    [['Athens', 5], ['Miletus', 100]],
    '__order(0, 1); __ticks(60); __move(1, "Smyrna"); __march(1); window.__gap = __apart;',
    [ { name: 'they join in the end', expr: '__l().length + " " + __l()[0].troops.hoplite', expect: '1 105' },
      { name: 'only when they are together', expr: '__gap < 0.1', expect: true } ]),
  MERGE('s2-8-chase-first-to-arrive', 'An army that reaches the meeting place first waits quietly for its target',
    [['Ephesus', 5], ['Athens', 100]],
    '__order(0, 1); __move(1, "Smyrna"); __ticks(1); window.__aim = __l()[0].moveDestCityName;' +
      'for (var k = 0; k < 20000 && __l()[0].cityName !== "Smyrna"; k++) __tick(); window.__early = __a(); __ticks(5);' +
      'window.__shown = document.getElementById("order-complete-panel").style.display; __march(1); window.__gap = __apart;',
    [ { name: 'it heads for Smyrna',        expr: '__aim', expect: 'Smyrna' },
      { name: 'it gets there first',        expr: '__early', expect: 'Smyrna 5, Athens 100' },
      { name: 'nothing is announced',       expr: '__shown === "flex"', expect: false },
      { name: 'then they join',             expr: '__l().length + " " + __l()[0].troops.hoplite', expect: '1 105' },
      { name: 'only when they are together', expr: '__gap < 0.1', expect: true } ]),
  MERGE('s2-8-chase-each-other', 'Two armies sent to join each other meet at a city near the middle of the road',
    [['Athens', 5], ['Miletus', 100]],
    '__order(0, 1); __order(1, 0); window.__aims = __l().map(function(a){ return a.moveDestCityName; }); __ticks(30);' +
      'window.__later = __l().map(function(a){ return a.moveDestCityName; }).join(); __march(1); window.__gap = __apart; window.__pop = __popup(); window.__s = __l()[0];',
    [ { name: 'both head for the same city',    expr: '__aims[0] === __aims[1] && !!__aims[0]', expect: true },
      { name: 'it is neither one\'s own city',  expr: '["Athens", "Miletus"].indexOf(__aims[0])', expect: -1 },
      { name: 'the choice does not drift',      expr: '__later === __aims.join()', expect: true },
      { name: 'they become one army there',     expr: '__l().length + " " + __s.troops.hoplite + " " + (__s.cityName === __aims[0]) + " " + !!__s.moving', expect: '1 105 true false' },
      { name: 'the announcement names the city', expr: '__pop === "Your forces have joined at " + __aims[0] + "."', expect: true },
      { name: 'only when they are together',    expr: '__gap < 0.1', expect: true } ]),
  /* Sardis is Persian, so the road to it is contested (purple). */
  MERGE('s2-8-chase-contested-road', 'A merging army follows its target onto a contested road and joins it there',
    [['Smyrna', 300], ['Smyrna', 5]],
    '__move(0, "Sardis", true); __ticks(20); __order(1, 0); window.__s1 = __l(); __march(1); window.__gap = window.__apart; window.__pop = __popup(); window.__s = __l()[0];',
    [ { name: 'the target set out first', expr: '__s1.length + " " + (Math.hypot(__s1[0].lat - __s1[1].lat, __s1[0].lon - __s1[1].lon) > 0.05)', expect: '2 true' },
      { name: 'they join on the road',   expr: '__s.troops.hoplite + ": " + __pop', expect: '305: Your forces have joined on the road to Sardis.' },
      { name: 'and march on to attack',  expr: '!!__s.moving && __s.moveDestCityName + " " + !!__s.moveAttackMapType', expect: 'Sardis true' },
      { name: 'only when they are together', expr: '__gap < 0.1', expect: true } ]),
  MERGE('s2-8-chase-attacker-retreats', 'If the target reaches the enemy city first, the merging army keeps coming and joins it later',
    [['Ephesus', 100], ['Ephesus', 100]],
    '__move(1, "Sardis", true); __ticks(15); __order(0, 1); var CP = document.getElementById("cityatk-panel");' +
      'for (var k = 0; k < 20000 && CP.style.display !== "flex"; k++) __tick(); window.__at = __l(); window.__shown = CP.style.display + " " + /blocked/.test(__popup());' +
      'window.doCityRetreat(); __march(1); window.__gap = window.__apart; window.__said = /blocked/.test(__popup());',
    [ { name: 'the attack briefing opens, with no blocked popup', expr: '__shown', expect: 'flex false' },
      { name: 'the merging army is still on its way', expr: '!!__at[0].moving && __at[0].moveDestArmyIdx', expect: 1 },
      { name: 'after a retreat they join',     expr: '__l().length + " " + __l()[0].troops.hoplite + " " + __said', expect: '1 200 false' },
      { name: 'only when they are together', expr: '__gap < 0.1', expect: true } ]),
  MERGE('s2-8-wait-here', 'Wait Here holds the attacker outside the city until the other army joins, then briefs again',
    [['Ephesus', 100], ['Ephesus', 100]],
    'var CP = document.getElementById("cityatk-panel"), B = document.getElementById("btn-cityatk-wait"); var till = function(){ for (var k = 0; k < 20000 && CP.style.display !== "flex" && __l().length > 1; k++) __tick(); };' +
      '__move(1, "Sardis", true); __ticks(40); __order(0, 1); till(); window.__btn = B.textContent + " " + (B.style.display !== "none");' +
      'B.click(); __ticks(3); var h = __l()[1]; window.__held = CP.style.display + " " + h.cityName + " " + (Math.hypot(h.lat - 38.48, h.lon - 27.98) > 0.05);' +
      'till(); window.__gap = window.__apart; window.__joined = __a(); for (var k = 0; k < 500 && CP.style.display !== "flex"; k++) __tick();' +
      'window.__again = CP.style.display + " " + CP.dataset.cityName + " " + CP.dataset.originCity + " " + __l()[0].troops.hoplite;',
    [ { name: 'the button is offered',        expr: '__btn', expect: 'Wait Here true' },
      { name: 'the attacker holds outside',   expr: '__held', expect: 'none Ephesus true' },
      { name: 'the other army joins it',      expr: '__joined', expect: 'Ephesus 200' },
      { name: 'only when they are together',  expr: '__gap < 0.1', expect: true },
      { name: 'the briefing opens again with both', expr: '__again', expect: 'flex Sardis Ephesus 200' } ]),
  MERGE('s2-8-wait-here-called-off', 'If the other army is sent elsewhere, the waiting attacker goes on alone',
    [['Ephesus', 100], ['Ephesus', 100]],
    'var CP = document.getElementById("cityatk-panel"); var till = function(){ for (var k = 0; k < 2000 && CP.style.display !== "flex"; k++) __tick(); };' +
      '__move(1, "Sardis", true); __ticks(15); __order(0, 1); till(); document.getElementById("btn-cityatk-wait").click();' +
      '__move(0, "Miletus"); till(); window.__s = CP.style.display + " " + __l()[1].troops.hoplite;',
    [ { name: 'the briefing opens for it alone', expr: '__s', expect: 'flex 100' } ]),
  MERGE('s2-8-attack-from-gates', 'An army that joined outside an enemy city can be ordered to attack that city',
    [['Ephesus', 100], ['Ephesus', 100]],
    'var CP = document.getElementById("cityatk-panel"); var till = function(){ for (var k = 0; k < 20000 && CP.style.display !== "flex" && __l().length > 1; k++) __tick(); };' +
      '__move(1, "Sardis", true); __ticks(40); __order(0, 1); till(); document.getElementById("btn-cityatk-wait").click(); till();' +
      '__move(0, "Sardis", true); window.__s = CP.style.display + " " + CP.dataset.cityName + " " + CP.dataset.originCity + " " + __l()[0].troops.hoplite;',
    [ { name: 'the briefing opens at once for the joined army', expr: '__s', expect: 'flex Sardis Ephesus 200' } ]),
  MERGE('s2-8-wait-here-alone', 'With no army on its way, Wait Here holds the army until it gets new orders',
    [['Smyrna', 100], ['Miletus', 100]],
    'var CP = document.getElementById("cityatk-panel"), B = document.getElementById("btn-cityatk-wait"); var till = function(){ for (var k = 0; k < 2000 && CP.style.display !== "flex"; k++) __tick(); };' +
      '__move(0, "Sardis", true); till(); window.__btn = CP.style.display + " " + (B.style.display !== "none"); B.click(); __ticks(500); window.__held = CP.style.display + " " + __l()[0].cityName;' +
      '__move(0, "Sardis", true); window.__again = CP.style.display + " " + CP.dataset.originCity; B.click(); __order(1, 0); till(); window.__both = CP.style.display + " " + __a();' +
      'window.doCityRetreat(); __march(0); window.__home = __a() + " " + !!__l()[0].moving + " " + __l()[0].lat;',
    [ { name: 'the button is offered',              expr: '__btn', expect: 'flex true' },
      { name: 'the army holds outside',             expr: '__held', expect: 'none Smyrna' },
      { name: 'ordered to attack, it is briefed at once', expr: '__again', expect: 'flex Smyrna' },
      { name: 'an army sent later can join it',     expr: '__both', expect: 'flex Sardis 200' },
      { name: 'Retreat still leads home',           expr: '__home', expect: 'Smyrna 200 false 38.42' } ]),
  /* With Marathon lost, enemy roads separate Anatolia from the rest of Greece. */
  MERGE('s2-8-chase-blocked', 'An army cut off by enemy roads on its way stops, pauses the game and says so',
    [['Thebes', 5, { moving: true, movePath: [[38.32, 23.32], [38, 23.73]], moveCityKeys: ['38.32,23.32', '38,23.73'], moveWpIdx: 0, moveSegProg: 0, moveDestCityName: 'Athens', moveDestArmyIdx: 1 }], ['Miletus', 100]],
    'if (!window.isTimeRunning()) window.toggleTime(); window.tickArmies();' +
      'window.__run = window.isTimeRunning(); window.__shown = document.getElementById("order-complete-panel").style.display; window.__pop = __popup(); __ticks(5); window.__s = __l()[0];',
    [ { name: 'the popup says so',  expr: '__shown + ": " + __pop', expect: 'flex: Army is blocked from merging, issue new orders.' },
      { name: 'the game is paused', expr: '__run', expect: false },
      { name: 'it is its own army, free for new orders', expr: '[__s.troops.hoplite, !!__s.moving, __s.moveDestArmyIdx].join()', expect: '5,false,' } ],
    { lostCities: { Marathon: 491 } }),
  MERGE('s2-8-chase-blocked-at-order', 'Ordering a merge across enemy roads says so at once',
    [['Athens', 5], ['Miletus', 100]],
    '__order(0, 1); window.__pop = __popup(); window.__s = __l()[0];',
    [ { name: 'the popup says so',    expr: '__pop', expect: 'Army is blocked from merging, issue new orders.' },
      { name: 'the army stays put',   expr: '!!__s.moving + " " + __s.cityName', expect: 'false Athens' } ],
    { lostCities: { Marathon: 491 } }),
  /* A save taken mid-march before this fix holds only the list position. */
  MERGE('s2-8-merge-older-save', 'A merge march from an older save still arrives',
    [['Thebes', 5, { moving: true, movePath: [[38.32, 23.32], [37.52, 27.28]], moveWpIdx: 0, moveSegProg: 0, moveDestCityName: 'Miletus', moveDestArmyIdx: 1 }], ['Miletus', 100], ['Smyrna', 40]],
    '__march(2);',
    [ { name: 'the army joins Miletus', expr: '__a()', expect: 'Miletus 105, Smyrna 40' } ]),

  /* ---- §2.17: AI armies judge the balance of power around them ---- */
  FALLBACK('ai-fallback-3-to-1', 'Outnumbered 3 to 1, an AI army falls back one city toward its capital',
    [GREEKS('Miletus', 10)], [PERSIANS('Sardis', 60)],
    [ { name: 'it falls back toward Athens', expr: FELL, expect: 'falls back to Marathon' },
      { name: 'it has no attack order',      expr: 'window.__m.strikeTarget || null', expect: null } ]),
  FALLBACK('ai-fallback-under-3-to-1', 'Just under 3 to 1, it stays',
    [GREEKS('Miletus', 10)], [PERSIANS('Sardis', 59)], [ { name: 'it stays', expr: FELL, expect: 'stays' } ]),
  FALLBACK('ai-fallback-beaten-2-to-1', 'Beaten half a year ago, it falls back beyond 2 to 1',
    [GREEKS('Miletus', 10, { beatenAt: 8.5 })], [PERSIANS('Sardis', 41)], [ { name: 'it falls back', expr: FELL, expect: 'falls back to Marathon' } ]),
  FALLBACK('ai-fallback-beaten-exactly-2-to-1', 'Beaten recently, but at exactly 2 to 1, it stays',
    [GREEKS('Miletus', 10, { beatenAt: 8.5 })], [PERSIANS('Sardis', 40)], [ { name: 'it stays', expr: FELL, expect: 'stays' } ]),
  FALLBACK('ai-fallback-beaten-long-ago', 'A defeat more than a year old no longer counts',
    [GREEKS('Miletus', 10, { beatenAt: 7.5 })], [PERSIANS('Sardis', 41)], [ { name: 'it stays', expr: FELL, expect: 'stays' } ]),
  FALLBACK('ai-fallback-friends-count', 'A friendly army nearby evens the odds',
    [GREEKS('Miletus', 10, { tag: 'me' }), GREEKS('Miletus', 10, { lat: 37.95, lon: 27.37, cityName: 'Ephesus' })], [PERSIANS('Sardis', 60)],
    [ { name: 'it stays', expr: FELL, expect: 'stays' } ]),
  FALLBACK('ai-fallback-out-of-range', 'A huge army more than four cities away is ignored',
    [GREEKS('Miletus', 10)], [PERSIANS('Susa', 900)], [ { name: 'it stays', expr: FELL, expect: 'stays' } ]),
  FALLBACK('ai-fallback-capital-holds', 'An army in the capital never falls back, and will not attack hopeless odds',
    [GREEKS('Athens', 10)], [PERSIANS('Corinth', 900)],
    [ { name: 'it stays',           expr: FELL, expect: 'stays' },
      { name: 'it is still there',  expr: 'window.__m.lat === 38 && !window.__m.movePath', expect: true },
      { name: 'it does not attack', expr: 'window.__m.hunt || null', expect: null } ], { capturedCities: ['Corinth'] }),
  FALLBACK('ai-hunts-near-capital', 'A player army it can take on near the capital is attacked',
    [GREEKS('Athens', 50)], [PERSIANS('Corinth', 20)],
    [ { name: 'it marches on Corinth', expr: 'window.__m.moveDestName', expect: 'Corinth' },
      { name: 'it will attack there',  expr: 'window.__m.strikeTarget', expect: '37.94,22.93' } ], { capturedCities: ['Corinth'] }),
  /* With Marathon taken, the Greek cities of Anatolia are a network of their own and
     Miletus is its largest city. */
  FALLBACK('ai-fallback-cut-off', 'Cut off from the capital, it falls back one city toward the largest city in its supply network',
    [GREEKS('Smyrna', 10)], [PERSIANS('Sardis', 60)],
    [ { name: 'it falls back toward Miletus', expr: FELL, expect: 'falls back to Ephesus' } ], { capturedCities: ['Marathon'] }),
  FALLBACK('ai-fallback-cut-off-own-network', 'A larger city in another network does not count',
    [GREEKS('Smyrna', 10)], [PERSIANS('Sardis', 60)],
    [ { name: 'it falls back to Atarneus, not toward Miletus', expr: FELL, expect: 'falls back to Atarneus' } ], { capturedCities: ['Marathon', 'Ephesus'] }),
  FALLBACK('ai-fallback-cut-off-stands', 'Already in the largest city of a cut-off network, it stands there',
    [GREEKS('Miletus', 10)], [PERSIANS('Sardis', 60)],
    [ { name: 'it is falling back but does not march', expr: '!!window.__m.fallFrom && !window.__m.movePath', expect: true } ], { capturedCities: ['Marathon'] }),
  FALLBACK('ai-fallback-cut-off-recruiting', 'Recruiting in the largest city does not send the army on to the next largest',
    [GREEKS('Miletus', 10)], [PERSIANS('Sardis', 60)],
    [ { name: 'it stays in Miletus', expr: '!!window.__m.fallFrom && !window.__m.movePath', expect: true } ],
    { capturedCities: ['Marathon'], cityPopReductions: { Miletus: 20000 } }),
  FALLBACK('ai-fallback-waits', 'Having fallen back, it waits while the danger it left is still there',
    [GREEKS('Athens', 10, { fallFrom: '37.52,27.28' })], [PERSIANS('Sardis', 60)],
    [ { name: 'it still waits', expr: 'window.__m.fallFrom || null', expect: '37.52,27.28' },
      { name: 'it has no orders', expr: '!!(window.__m.movePath || window.__m.strikeTarget)', expect: false } ]),
  FALLBACK('ai-fallback-returns', 'Once the danger is gone, it returns to normal orders',
    [GREEKS('Athens', 10, { fallFrom: '37.52,27.28' })], [PERSIANS('Sardis', 59)],
    [ { name: 'it no longer waits', expr: 'window.__m.fallFrom || null', expect: null } ]),
  FALLBACK('ai-fallback-reinforced', 'New recruits march to the army that is falling back',
    [GREEKS('Athens', 10, { fallFrom: '37.52,27.28', tag: 'me' })], [PERSIANS('Sardis', 900)],
    [ { name: 'new armies are on their way to join it',
        expr: 'window.__e.filter(function(a){ return a.tag !== "me" && a.joining && a.moveDestName === "Athens"; }).length > 0', expect: true },
      { name: 'the army itself was reinforced where it stands', expr: 'window.__m.troops.hoplite > 10 || Object.keys(window.__m.troops).length > 1', expect: true } ],
    { aiTreasury: 9000000, aiArms: 900000, aiState: { momentum: 0, doctrine: 'consolidating', strikeArmyIdx: -1, raidArmyIdx: -1, lastChokeKeys: [], recruitCooldown: {} } }),

  /* ---- §2.18: archers follow move orders while an enemy is in shooting range (owner rule) ---- */
  ARCHER_ORDERS('s2-18-archers-obey', 'Bow archers follow orders while shooting', 'persia', 'toxotai',
    /* four units pull back, four form a line, both with the enemy 150 px away */
    'var a = window.__of("archer"); window.__a = a.slice(0, 4); window.__b = a.slice(4, 8);' +
    'window.__put(window.__a, 2600, 900); window.__put(window.__b, 2600, 2000); window.__foes([[2750, 1000], [2750, 2100]]); window.__run(20);' +
    'window.__order(window.__a, "move", [{ x: 2350, y: 1000 }]); window.__order(window.__b, "line", [{ x: 2400, y: 2000 }, { x: 2400, y: 2210 }]);' +
    'window.__run(600);',
    [ { name: 'the ones told to move reach their spot',      expr: 'window.__a.every(function(s){ return !s._moveGroup && s.container.x < 2450; })', expect: true },
      { name: 'the ones told to form a line reach it',       expr: 'window.__b.every(function(s){ return s._lineDone && Math.abs(s.container.x - 2400) < 30; })', expect: true },
      { name: 'they shoot while walking',                    expr: 'window.__walkShots > 0', expect: true },
      { name: 'they hold when they arrive',                  expr: 'window.__a.concat(window.__b).every(function(s){ return s._orderOverride === "hold"; })', expect: true } ]),
  ARCHER_ORDERS('s2-18-order-survives-range', 'An order is kept when an enemy comes into range on the way', 'persia', 'toxotai',
    'window.__a = window.__of("archer").slice(0, 2); window.__put(window.__a, 2300, 1060); window.__foes([[2700, 900]]); window.__run(20);' +
    'window.__out = window.__a.every(function(s){ return !s.isEngaged; }); window.__order(window.__a, "move", [{ x: 2950, y: 1095 }]); window.__near = false; for (var k = 0; k < 90; k++) { window.__run(20); if (window.__a[0].isEngaged) window.__near = true; }',
    [ { name: 'the enemy starts out of range',               expr: 'window.__out', expect: true },
      { name: 'they come into range',                        expr: 'window.__near', expect: true },
      { name: 'and still finish the walk',                   expr: 'window.__a.every(function(s){ return Math.hypot(s.container.x - 2950, s.container.y - 1095) < 110; })', expect: true } ]),
  ARCHER_ORDERS('s2-18-slingers-obey', 'Slingers follow orders, and Form a Line works with Skirmish on', 'greece', 'psiloi',
    'window.__a = window.__of("archer").slice(0, 4); window.__put(window.__a, 2600, 950); window.__foes([[2950, 1150]]); window.__run(20);' +
    'skirmishOrderA = true; window.__order(window.__a, "line", [{ x: 2620, y: 1180 }, { x: 2620, y: 1390 }]); window.__run(600);',
    [ { name: 'they form the line',                          expr: 'window.__a.every(function(s){ return s._lineDone && Math.abs(s.container.x - 2620) < 30 && s.container.y > 1150; })', expect: true },
      { name: 'and go back to skirmishing',                  expr: 'window.__a.every(isSkirmishing)', expect: true } ]),
  ARCHER_ORDERS('s2-18-flee-and-melee', 'Archers still flee a close enemy, and fighting melee still ignore orders', 'persia', 'toxotai',
    'window.__a = window.__of("archer").slice(0, 1); window.__put(window.__a, 2600, 900); window.__m = window.__of("melee").slice(0, 1); window.__put(window.__m, 2600, 2000);' +
    'window.__foes([[2650, 900], [2624, 2000]]); window.__run(20); window.__fight = window.__m[0].isEngaged; var x = window.__a[0].container.x;' +
    'window.__order(window.__a, "move", [{ x: 2900, y: 900 }]); window.__order(window.__m, "move", [{ x: 2300, y: 2000 }]); window.__took = !!window.__m[0]._moveGroup;' +
    'window.__run(40); window.__dx = window.__a[0].container.x - x;',
    [ { name: 'the archer runs from the enemy first',        expr: 'window.__dx < 0', expect: true },
      { name: 'but keeps its order',                         expr: '!!window.__a[0]._moveGroup', expect: true },
      { name: 'the melee unit is in a fight',                expr: 'window.__fight', expect: true },
      { name: 'and does not take the order',                 expr: 'window.__took', expect: false } ]),
  /* ---- §2.24: the AI's own archer orders ---- */
  AI_ARCHERS('s2-24-close-in', 'An AI archer that is outranged walks up and shoots back',
    /* 0: a slinger 350 px away. 1: the same, with player infantry beside the spot it would walk to */
    'var a = window.__a, s = window.__sl; window.__at(a[0], 2950, 1200); window.__at(s[0], 2600, 1200);' +
    'window.__at(a[1], 2950, 3000); window.__at(s[1], 2600, 3000); window.__at(window.__foot[0], 2700, 3000);' +
    'window.__run(600); window.__gap = window.__d(a[0], s[0]); window.__held = a[1].container.x; window.__hit = window.__shots;' +
    'window.__at(s[0], 600, 1200); window.__run(60);',
    [ { name: 'it closes to its own range',                  expr: 'window.__gap > 120 && window.__gap < 210', expect: true },
      { name: 'it shoots back',                              expr: 'window.__hit > 0', expect: true },
      { name: 'it does not walk up to player infantry',      expr: 'Math.abs(window.__held - 2950) < 30', expect: true },
      { name: 'the order ends once nothing outranges it',    expr: '!window.__a[0]._moveGroup && !window.__a[0]._orderOverride', expect: true } ]),
  AI_ARCHERS('s2-24-dodge', 'An AI archer gets behind infantry when cavalry nears',
    /* 0: infantry 100 px further back. 1: no infantry within 900 px */
    'var a = window.__a; window.__at(a[0], 2950, 1000); window.__at(window.__cav[0], 2750, 1000); window.__at(window.__inf[0], 3050, 1000); window.__at(window.__inf[1], 3100, 800);' +
    'window.__at(a[1], 2950, 3600); window.__at(window.__cav[1], 2750, 3600); window.__run(600);',
    [ { name: 'the infantry is between it and the rider',    expr: 'window.__a[0].container.x > window.__inf[0].container.x + 50 && Math.abs(window.__a[0].container.y - 1000) < 80', expect: true },
      { name: 'with no infantry near, it backs away',        expr: 'window.__d(window.__a[1], window.__cav[1]) > 300', expect: true } ]),
  AI_ARCHERS('s2-24-dodge-after-duel', 'It still dodges after losing the ranged duel, but not while falling back',
    /* the rider comes from above, so the duel-loss line (which only shifts x) cannot be mistaken for a dodge */
    'var a = window.__a; _aiState.rangedReformBehind = true; window.__at(a[0], 2950, 1200); window.__at(window.__cav[0], 2950, 1000); window.__at(window.__inf[0], 2950, 1280); window.__at(window.__inf[1], 2950, 1550);' +
    'window.__run(600); window.__y = a[0].container.y;' +
    'window.__at(window.__cav[0], a[0].container.x, a[0].container.y - 200); window.__run(35); window.__had = a[0]._aiArcherOrder; enemyOrder = "fallback"; window.__run(35);',
    [ { name: 'it gets behind the infantry',                 expr: 'window.__y > 1330', expect: true },
      { name: 'a new threat gives it a new order',           expr: 'window.__had', expect: 'dodge' },
      { name: 'a general retreat cancels it',                expr: 'window.__a[0]._aiArcherOrder || null', expect: null } ]),
  AI_GUARDS('s2-24-no-false-guard', 'Fighting at the front does not pull AI cavalry or infantry back to guard',
    /* player horse and foot within 300 px of the AI general, but still in front of his line */
    'window.__put(window.__pc, 2740, 1380); window.__put(window.__pm, 2700, 1380); window.__run(600);',
    [ { name: 'no cavalry is put on guard',                  expr: 'window.__seen.guard', expect: 0 },
      { name: 'no infantry is sent to block',                expr: 'window.__seen.block', expect: 0 } ]),
  AI_GUARDS('s2-24-guards-attack', 'Player cavalry past the AI line is met by guards that attack it',
    /* four riders 220 px behind the AI general. Guards post 120 px out, so they only reach the riders by charging */
    'window.__put(window.__cav, 3300, 700); window.__put(window.__pc, 3180, 1395); window.__run(900); var s = window.__seen; window.__was = { guard: s.guard, block: s.block, fight: s.fight };' +
    'window.__put(window.__pc, 600, 1400); window.__run(120);',
    [ { name: 'cavalry is sent to guard him',                expr: 'window.__was.guard > 0', expect: true },
      { name: 'the guards attack the riders',                expr: 'window.__was.fight > 0', expect: true },
      { name: 'infantry still blocks',                       expr: 'window.__was.block > 0', expect: true },
      { name: 'guards and blockers stand down afterwards',   expr: '!_aiState.blockGroup && !window.__cav.some(function(s){ return s._genGuard || s._orderOverride === "hold"; })', expect: true } ]),
  AUTOSAVE('s3-17-autosave-warning', 'A refused autosave warns on the New Year screen and in the save panel, until one works', true, {},
    [ { name: 'nothing was saved',                           expr: 'window.__saved', expect: false },
      { name: 'the New Year screen warns',                   expr: 'window.__first', expect: 'warned' },
      { name: 'the save panel warns',                        expr: 'window.__panel', expect: 'warned' },
      { name: 'Silence hides the notice at once',            expr: 'window.__gone', expect: true },
      { name: 'it stays hidden the next year',               expr: 'window.__quiet', expect: 'silent' },
      { name: 'it is remembered across page loads',          expr: 'window.__key', expect: '1' },
      { name: 'but not in saved games',                      expr: 'window.__snap', expect: false },
      { name: 'the save panel still warns',                  expr: 'window.__panelQ', expect: 'warned' },
      { name: 'after a working autosave, a new failure warns', expr: 'window.__third', expect: 'warned' },
      { name: 'the next autosave works',                     expr: 'window.__saved2', expect: true },
      { name: 'the New Year warning is gone',                expr: 'window.__second', expect: 'silent' },
      { name: 'the save panel warning is gone',              expr: 'window.__panel2', expect: 'silent' } ]),
  AUTOSAVE('s3-17-autosave-quiet', 'A working autosave shows no warning', false, {},
    [ { name: 'it saved',                                    expr: 'window.__saved', expect: true },
      { name: 'no New Year warning',                         expr: 'window.__first', expect: 'silent' },
      { name: 'no save panel warning',                       expr: 'window.__panel', expect: 'silent' } ]),
  AUTOSAVE('s3-17-tutorial-quiet', 'The tutorial, which never autosaves, shows no warning', true, { tutorialActive: true, tutorialStep: 'set-tax' },
    [ { name: 'nothing was saved',                           expr: 'window.__saved', expect: false },
      { name: 'no New Year warning',                         expr: 'window.__first', expect: 'silent' } ]),

  /* 5.2: redraws are delivered by hand at a chosen rate, so this does not depend on the
     real display. It waits until it holds the clock itself and the map's opening zoom, which pauses
     the clock, is over: on a slow machine both come late. Two seconds of any display must move the year and both armies the same. */
  {
    id: 's5-2-map-clock-real-time', title: 'The campaign runs at one speed on every display', covers: ['AUDIT §5.2'],
    session: { playerSide: 'greece', difficulty: 'normal', mapYear: 490, treasury: 100000, taxRate: 8, orbitAngle: 30,
      armies: [{ cityName: 'Athens', lat: 20, lon: 20, uid: 1, troops: { hoplite: 1 }, xp: { hoplite: [] }, moving: true, movePath: [[20, 20], [20, 60]], moveWpIdx: 0, moveSegProg: 0 }],
      enemyArmies: [{ cityName: 'Susa', lat: 45, lon: 20, faction: 'P', role: 'garrison', troops: { saparabara: 1 }, xp: {}, movePath: [[45, 20], [45, 60]], moveSegIdx: 0, moveFrac: 0, moveAction: 'move', moveDestName: 'Susa' }] },
    local: { seenMapBriefing: true, showCoachMarks: false },
    url: 'ancient-map.html',
    waitFor: '(function(){ if (typeof window.tickArmies !== "function" || typeof window.toggleTime !== "function") return false;' +
      ' if (!window.__q) { window.__q = []; window.__qt = Date.now(); window.requestAnimationFrame = function(f){ return window.__q.push(f); }; }' +
      ' return Date.now() - window.__qt > 400 && !window._zoomFreeze && window.__q.some(function(f){ return f.name === "tick"; }); })()',
    setup:
      'window._zoomFreeze = false; var now = performance.now() + 1000; var frame = function(ms){ now += ms; var q = window.__q; window.__q = []; q.forEach(function(f){ f(now); }); };' +
      'var see = function(){ return [parseFloat(sessionStorage.getItem("orbitAngle")), JSON.parse(sessionStorage.getItem("armies"))[0].lon, JSON.parse(sessionStorage.getItem("enemyArmies"))[0].lon]; };' +
      'frame(16); window.toggleTime(); frame(16); window.__r = {};' +
      'var arrows = 0, mk = L.marker; L.marker = function(p, o){ if (o && o.icon && o.icon.options.className === "ptl-route-arrow") arrows++; return mk.apply(this, arguments); };' +
      'window.renderRoutes(); var one = arrows; arrows = 0; frame(100); window.__draws = Math.round(arrows / one); L.marker = mk;' +
      '[30, 60, 120, 144].forEach(function(hz){ var a = see(); for (var i = 0; i < hz * 2; i++) frame(1000 / hz); var b = see();' +
      '  window.__r[hz] = [b[0] - a[0], (b[1] - a[1]) * 10, (b[2] - a[2]) * 10]; });' +
      /* 2 s is 48 degrees of year and 1.667 map units of march, x1.2 for the lighter AI army; a step either way is allowed */
      'window.__ok = function(hz){ var r = window.__r[hz]; return Math.abs(r[0] - 48) < 0.9 && Math.abs(r[1] - 16.67) < 0.3 && Math.abs(r[2] - 20) < 0.3 ? "same" : r.map(function(v){ return v.toFixed(1); }).join(" / "); };' +
      'var s0 = see()[0]; frame(60000); window.__stall = see()[0] - s0;' +
      'var n = 0; while (window.isTimeRunning() && n++ < 500) frame(100); frame(100); frame(100);' +
      'window.__end = see()[0]; window.__year = sessionStorage.getItem("mapYear");',
    checks: [
      { name: '30 redraws a second: year, player army and AI army', expr: 'window.__ok(30)', expect: 'same' },
      { name: '60 a second',                                 expr: 'window.__ok(60)', expect: 'same' },
      { name: '120 a second',                                expr: 'window.__ok(120)', expect: 'same' },
      { name: '144 a second',                                expr: 'window.__ok(144)', expect: 'same' },
      { name: 'a redraw that catches up several steps draws the routes once', expr: 'window.__draws', expect: 1 },
      { name: 'a one-minute stall does not jump ahead',      expr: 'window.__stall < 2.5', expect: true },
      { name: 'on a slow display the new year still stops the clock at once', expr: 'window.__end > 269.4 && window.__end < 269.9', expect: true },
      { name: 'and counts one year',                         expr: 'window.__year', expect: '489' }
    ]
  },
  {
    id: 's5-3-ai-thinks-in-real-time', title: 'The battle AI re-plans at one pace on every display', covers: ['AUDIT §5.3'],
    session: { playerSide: 'persia', armyTroops: { saparabara: 4 }, enemyTroops: { hoplite: 4 } },
    local: { seenBattleBriefing: true, showCoachMarks: false },
    url: 'line-battle.html?from=map&roadBattle=1&defenseMode=1&dryField=1&mapType=small&city=Sardis', waitFor: LAUNCH_AND_DEPLOY,
    setup:
      'applyDamage = function(){}; baseSpeedFor = function(){ return 0; }; window.__n = 0;' +
      'var cs = _aiComputeBattleState; _aiComputeBattleState = function(t){ window.__n++; return cs(t); };' +
      'window.__think = function(hz){ window.__n = 0; for (var i = 0; i < hz * 6; i++) gameScene.sys.step(window.__t += 1000 / hz, 1000 / hz); return Math.abs(window.__n - 12) <= 1 ? "12 in 6 s" : window.__n; };' +
      'window.__r = { 30: __think(30), 60: __think(60), 120: __think(120), 144: __think(144) };' +
      'gameSpeed = 0; window.__n = 0; for (var i = 0; i < 120; i++) gameScene.sys.step(window.__t += 16.7, 16.7); window.__frozen = window.__n; gameSpeed = 1;',
    checks: [
      { name: 'at 30 frames a second',                       expr: 'window.__r[30]', expect: '12 in 6 s' },
      { name: 'at 60',                                       expr: 'window.__r[60]', expect: '12 in 6 s' },
      { name: 'at 120',                                      expr: 'window.__r[120]', expect: '12 in 6 s' },
      { name: 'at 144',                                      expr: 'window.__r[144]', expect: '12 in 6 s' },
      { name: 'it does not think while the tutorial pauses the battle', expr: 'window.__frozen', expect: 0 }
    ]
  },

  /* 3.13: two lines facing each other, with the whole field turned to each angle. Each unit should be
     paired with the one opposite; positions wobble a little, as real lines do. */
  {
    id: 's3-13-pairing-any-angle', title: 'Facing melee lines pair up cleanly at every angle', covers: ['AUDIT §3.13'],
    session: { playerSide: 'greece', armyTroops: { hoplite: 6 }, enemyTroops: { saparabara: 6 } },
    local: { seenBattleBriefing: true, showCoachMarks: false },
    url: 'line-battle.html?from=map&roadBattle=1&defenseMode=1&dryField=1&mapType=small&city=Sardis', waitFor: LAUNCH_AND_DEPLOY,
    setup:
      'tickEnemyAI = function(){}; applyDamage = function(){}; skirmishOrderA = false; skirmishB = false;' +
      'var of = function(t){ return soldiers.filter(function(s){ return s.team === t && s.kind === "melee"; }); }, A = of("A"), B = of("B"); window.__n = A.length + "v" + B.length;' +
      'var wob = [3, -4, 1, 4, -2, -3], gens = soldiers.filter(function(s){ return s.kind === "general"; });' +
      'var lay = function(deg, groups){ var r = deg * Math.PI / 180, fx = Math.cos(r), fy = Math.sin(r);' +
      '  [[A, -1], [B, 1]].forEach(function(p){ p[0].forEach(function(s, i){ var t = (i - 2.5) * FORM_SPACING, d = p[1] * 200 + wob[(i + (p[1] > 0 ? 2 : 0)) % 6];' +
      '    s.container.x = 2000 + fx * d - fy * t; s.container.y = 1500 + fy * d + fx * t; if (s.lineChain) _detachFromLine(s); s._orderOverride = null; s._cachedNearest = null; }); });' +
      '  gens.forEach(function(g){ var k = g.team === "A" ? -700 : 700; g.container.x = 2000 + fx * k; g.container.y = 1500 + fy * k; });' +
      '  groups.forEach(function(g){ assignFormationOffsets(g); g._lockedFacingAngle = g[0].team === "A" ? r : r + Math.PI; }); };' +
      'var right = function(){ var n = 0; A.forEach(function(s, i){ if (s._meleePairTarget === B[i]) n++; if (B[i]._meleePairTarget === s) n++; }); return n; };' +
      'window.__r = {}; [0, 45, 90, -90].forEach(function(d){ lay(d, [A.slice(), B.slice()]); assignMeleeTargets(); var one = right();' +
      '  lay(d, [A.slice(0, 3), A.slice(3), B.slice()]); assignMeleeTargets(); var n = 0; A.forEach(function(s, i){ if (s._meleePairTarget === B[i]) n++; });' +
      '  window.__r[d] = one + " of 12, " + n + " of 6"; });' +
      'lay(90, [A.slice(), B.slice()]); globalOrder = enemyOrder = "charge"; var last = new Map(), sw = 0, met = 0;' +
      'for (var f = 0; f < 240; f++) { globalOrder = enemyOrder = "charge"; gameScene.sys.step(window.__t += 16.7, 16.7); A.concat(B).forEach(function(s){ if (s.isEngaged) { met = 1; return; } var t = s._meleePairTarget; if (last.has(s) && last.get(s) !== t) sw++; last.set(s, t); }); }' +
      'window.__sw = sw; window.__met = met;',
    checks: [
      { name: 'six units a side',                            expr: 'window.__n', expect: '6v6' },
      { name: 'left to right: one line, then two lines against one', expr: 'window.__r[0]', expect: '12 of 12, 6 of 6' },
      { name: 'turned 45 degrees',                           expr: 'window.__r[45]', expect: '12 of 12, 6 of 6' },
      { name: 'the enemy straight below',                    expr: 'window.__r[90]', expect: '12 of 12, 6 of 6' },
      { name: 'the enemy straight above',                    expr: 'window.__r[-90]', expect: '12 of 12, 6 of 6' },
      { name: 'marching at an enemy straight below, they keep their targets', expr: 'window.__sw', expect: 0 },
      { name: 'and the lines met',                           expr: 'window.__met', expect: 1 }
    ]
  },
  {
    id: 's2-15-marker-size-on-load', title: 'City markers load at the size of the current population', covers: ['AUDIT §2.15'],
    session: { playerSide: 'greece', difficulty: 'normal', mapYear: 490, treasury: 100000, taxRate: 8, orbitAngle: 90,
      capturedCities: ['Sardis', 'Gordion'], slavedCities: ['Gordion'], erasedCities: { Sardis: { newName: 'Nea Hellas', history: 'Rebuilt' } },
      cityPopReductions: { Tyre: 1e6 }, aiState: NO_RECRUIT, enemyArmies: [] },
    local: { seenMapBriefing: true, showCoachMarks: false },
    url: 'ancient-map.html', waitFor: 'typeof window.onYearAdvance === "function" && document.querySelectorAll(".leaflet-marker-icon").length > 80',
    /* Note each marker's halo size, and the battlefield its popup would open. */
    setup: 'window.__read = function(){ var out = {}; [].forEach.call(document.querySelectorAll(".leaflet-marker-icon"), function(e){' +
      '  e.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));' +
      '  var ps = document.querySelectorAll(".leaflet-popup"), p = ps[ps.length - 1], b = p && p.querySelector(".view-bf-btn");' +
      '  var c = e.querySelector("circle[stroke-width=\\"1.2\\"]");' +
      '  if (b && c) out[p.querySelector(".pname").textContent] = { tier: b.getAttribute("onclick").split("\'")[3], r: +c.getAttribute("r") }; }); return out; };' +
      'window.__m0 = window.__read(); Math.random = function(){ return 0.9; }; window.onYearAdvance();' +
      'if (window.isTimeRunning && window.isTimeRunning()) window.toggleTime(); window.__m1 = window.__read();',
    checks: [
      { name: 'the enslaved city loads as a medium battlefield', expr: 'window.__m0["Gordion"].tier', expect: 'medium' },
      { name: 'the razed city loads as a small one',       expr: 'window.__m0["Nea Hellas"].tier', expect: 'small' },
      { name: 'their markers do not change size at the next refresh', expr: '["Gordion", "Nea Hellas"].every(function(n){ return window.__m0[n].r === window.__m1[n].r; })', expect: true },
      { name: 'the razed marker is the smaller of the two',  expr: 'window.__m0["Nea Hellas"].r < window.__m0["Gordion"].r', expect: true },
      { name: 'an emptied city loads small too',           expr: 'window.__m0["Tyre"].tier', expect: 'small' },
      { name: 'an untouched city is unchanged',            expr: 'window.__m0["Damascus"].tier', expect: 'grand' }
    ]
  },
  {
    id: 's3-18-shout-push-stays-in-bounds', title: 'A shout cannot push troops into the city or off the field', covers: ['AUDIT §3.18'],
    session: { playerSide: 'greece', armyTroops: { hoplite: 6 } },
    local: { seenBattleBriefing: true, showCoachMarks: false },
    url: 'line-battle.html?from=map&mapType=small&city=Sardis', waitFor: LAUNCH_AND_DEPLOY,
    setup:
      'var s = soldiers.filter(function(u){ return u.team === "B" && u.kind === "melee"; })[0]; window.__p = {};' +
      'var shove = function(k, x, y, gx, gy){ s.container.x = x; s.container.y = y; window.__clear = !isBlocked(x, y); _applyShoutEffect(SHOUTS.pressLine, "pressLine", s, gx, gy);' +
      '  for (var i = 0; i < 20; i++) _applyShoutPushes(0.0167);' +
      '  window.__p[k] = { from: window.__clear, blocked: isBlocked(s.container.x, s.container.y), dx: Math.round(s.container.x - x), dy: Math.round(s.container.y - y), left: s._pushRemaining }; };' +
      'var ox = W / 2, oy = H / 2; for (var r = 0; r < 2000 && (isBlocked(ox, oy) || isBlocked(ox + 25, oy)); r += 20) oy = H / 2 + r;' +
      'shove("open", ox, oy, ox - 200, oy);' +
      'var wx = _cityOnRight ? W - CITY_STRIP_DEPTH - 5 : CITY_STRIP_DEPTH + 5, side = _cityOnRight ? -200 : 200; shove("wall", wx, H / 2, wx + side, H / 2);' +
      'var spot = null; for (var gy = 30; gy < H - 30 && !spot; gy += 30) for (var gx = 400; gx < W - 800 && !spot; gx += 10)' +
      '  if (!isBlocked(gx, gy) && (geoBlockedAt(gx + 20, gy) || geoImpassableWaterAt(gx + 20, gy)) && isBlocked(gx + 25, gy)) spot = [gx, gy];' +
      'window.__spot = !!spot; if (spot) shove("terrain", spot[0], spot[1], spot[0] - 200, spot[1]);' +
      '_geo = null; var ex = W / 2; shove("edge", ex, 20, ex, 220); shove("slide", ex, 20, ex - 200, 220);',
    checks: [
      { name: 'every push started on open ground', expr: '["open","wall","terrain","edge","slide"].every(function(k){ return window.__p[k].from; })', expect: true },
      { name: 'in the open it still shoves 25',    expr: 'window.__p.open.dx + "," + window.__p.open.dy', expect: '25,0' },
      { name: 'not into the city',                 expr: 'window.__p.wall.blocked', expect: false },
      { name: 'not into mountains or water',          expr: 'window.__spot && window.__p.terrain.blocked', expect: false },
      { name: 'not off the field',                 expr: 'window.__p.edge.blocked', expect: false },
      { name: 'it slides along the edge',          expr: 'window.__p.slide.blocked + "," + window.__p.slide.dx', expect: 'false,18' },
      { name: 'and the push is used up',           expr: '["open","wall","terrain","edge","slide"].every(function(k){ return window.__p[k].left <= 0; })', expect: true }
    ]
  }
];



if (typeof window !== 'undefined') { window.SCENARIOS = SCENARIOS; window.RAW_SESSION_KEYS = RAW_SESSION_KEYS; }
