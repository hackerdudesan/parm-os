'use strict';
/*
 * Multi-app monkey test for the plan-C resident-state branch.
 *
 * Unlike test/monkey-pim-1000.js (one fresh instance per PIM app),
 * this driver keeps one host session and randomly switches among
 * the bundled applications, exercising the live resetAppSession()
 * path (with the recreate fallback the page uses when reset
 * blockers object). Switch routes are the user routes: Launcher
 * grid taps, the four PIM hard keys (SysHandleEvent launches the
 * assigned app), and HOME. DA launches are included: DA Launcher
 * is switched ON at setup, and DA actions open the command bar,
 * tap the DA Launcher button, pick SimpleClock DA or acWord
 * Count from the DA list at random, then close the DA dialog.
 *
 * In-app actions follow the earlier monkey drivers: mulberry32
 * PRNG with a fixed seed, taps (30% aimed at a form object),
 * keys, drags and long presses. Every action is recorded in the
 * results JSON with the app it ran in, so a finding can be
 * replayed from the seed.
 *
 * Collected: CPU faults, halts, suspected hangs (no EvtGetEvent
 * return for 20 consecutive in-app actions while not suspended),
 * abnormal exits, normal exits (the app's own refusal notice --
 * expired trial, unsupported device, missing data, unavailable
 * library -- classified by the displayed text, see
 * monkey-exit-classify.js; user instruction 2026-12-11),
 * unimplemented traps, app-reported errors (with the app that
 * emitted each error, counted per app, plus every individual
 * occurrence in appErrorEvents with its input number and recent
 * transitions -- ToDo 215, so an accumulated-state error can be
 * replayed instead of only counted),
 * other error-log kinds, app transitions by route, persistent
 * vs fallback switches with blocker reasons, DA launch outcomes,
 * dynamic-heap free bytes around every app switch (before the
 * outgoing session is torn down and after the incoming app has
 * settled; compact series plus per-exiting-app aggregates, for
 * the app-exit heap-leak investigation, ToDo 186), and
 * resident-state integrity (notification registrations,
 * DA Launcher running marker, a feature sentinel, clipboard
 * shape, database registry sanity).
 *
 * Heap exhaustion ends the shard (user instruction 2026-12-10):
 * once the dynamic heap runs out, later inputs only pile up
 * launch errors, so the first exhaustion error -- the fatal
 * DynamicHeap log entry, or an app-reported Out of memory /
 * Error launching application -- stops the run and is recorded
 * in result.termination with the input number and the heap
 * free bytes at detection.
 *
 * Usage: node test/monkey-multi-app.js [--inputs N] [--seed S]
 *        [--out path.json]
 * Default output: the goal's hidden_files directory, falling
 * back to this directory.
 */
const fs = require('fs');
const path = require('path');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS, trapName, HEAP_SIZE } = require('../parmos.js');
const { launchApp, parsePrc, parseDbImage } = require('../prcloader.js');
const { classifyNormalExit, classifyDelayedStop } =
  require('./monkey-exit-classify.js');

const ROOT = path.join(__dirname, '..');
const PEN = 0xFF0000;
const BTN = 0xFF0006; // HOME button register (bit0)
const SYS = new Uint8Array(
  fs.readFileSync(path.join(ROOT, 'bundleApp/System.prc')));
// ToDo 611: pruned-System resource list, as template.html passes it,
// so generic system alerts show instead of silently returning 0.
const REMOVED_SYS_RES = JSON.parse(fs.readFileSync(
  path.join(ROOT, 'testapp/real/NotIncludedResources.json'), 'utf8'));

// Bundled apps (bundleApp/, build.js scans that directory). acWord Count is a
// DAcc database (launched as a DA, not from the grid).
const APPS = [
  ['Launcher', 'bundleApp/Launcher.prc'],
  ['Date2', 'bundleApp/Datebook.prc'],
  ['Memo2', 'bundleApp/MemoPad.prc'],
  ['Todo2', 'bundleApp/ToDo.prc'],
  ['Address2', 'bundleApp/AddressBook.prc'],
  ['Snakey', 'bundleApp/Snakey.prc'],
  ['Prefs', 'bundleApp/Preferences.prc'],
  ['AmidaDeGoColor', 'bundleApp/AmidaDeGoColor.prc'],
  ['JDocReaderJ', 'bundleApp/JDocReaderJ.prc'],
  ['DALauncher', 'bundleApp/DALauncher.prc'],
  ['acWordCount', 'bundleApp/AcWordCount.prc'],
].map(([label, file]) => {
  const bytes = new Uint8Array(fs.readFileSync(path.join(ROOT, file)));
  const info = parseDbImage(bytes);
  const fourcc = s => ((s.charCodeAt(0) << 24) |
    (s.charCodeAt(1) << 16) | (s.charCodeAt(2) << 8) |
    s.charCodeAt(3)) >>> 0;
  return { label, file, bytes, name: info.name, type: info.type,
    creator: info.creator, typeNum: fourcc(info.type),
    creatorNum: fourcc(info.creator) };
});
// Apps excluded from monkey testing (user instruction 2026-12-10):
// Vexed stalls every shard for long stretches; its own
// investigation is ToDo 189. WordSmith excluded 2026-12-11 (user
// instruction): its errors are an app bug -- this build opens the
// OS 5.2 Memos DB ('DATA'/'PMem'), which does not exist in the
// OS 3.5-equivalent environment, so every visit logs
// PRecordDatabase.cpp:247 and exits; not a Parm problem.
// Rotated out 2026-12-12 (user instruction: replace apps that
// never show problems with fresh PalmDB apps): Bang!, Climb2002,
// Butterfly, ChangeName, GundamFortune, Hanoi, Galax, Froggy and
// Rotation had zero abnormal exits / app errors / unimplemented
// traps / CPU faults across the v9+v10+v11 1M-input runs
// (3M inputs total, ~450-740 visits each); Napalm Racing and
// MiniGolf normal-exited on every visit (unsupported device) and
// Planetarium on every visit too, so they exercised nothing.
// Replaced by MineHunt, SubHunt, Snood, Bubblet, Bookworm,
// TetrisClassic, PalmSokoban, Chuzzle, AcidFreeCell,
// MobileDBLite, DueYesterday and CandyTrain (PalmDB, 2026-12-12).
// Excluded 2026-12-12 (user instruction): CandyTrain, MinTest and
// MinTs2. MinTest/MinTs2 are self-made launch probes that ignore
// HOME/PIM keys, so shards could only leave via stuck-escape and
// they ate ~49% of v14 inputs. CandyTrain spins forever after
// HOME (suspected Parm compatibility issue, separate ToDo) and
// dominated v14 wall-clock. Matched by file name or DB name.
// Rotated out 2026-12-15 (user instruction: replace third-party
// apps with untested ones): MineHunt, SubHunt, Snood, Bubblet,
// Bookworm, TetrisClassic, PalmSokoban, Chuzzle, MobileDBLite
// and DueYesterday (the 2026-12-12 PalmDB additions that stayed
// clean) plus PacTrial and PiledCard had zero abnormal exits /
// app errors / other errors / unimplemented traps / CPU faults
// across the v13+v15+v16 1M-input runs (3M inputs total,
// ~1,200-1,800 visits each). Replaced by CrazyDaisy, EyeOfHorus,
// LinkLetters, RocketMania, Atomica, Mahjongg, Checkers, Domino,
// FreeJongg, KoiKoi, FreeGrid and Astroids (PalmDB, 2026-12-15;
// see testapp/palmdb-apps-2026-12-15.txt). Filez, McFile and
// DateBk5 stay despite zero problems (user decision), as do the
// bundled/own apps and the major utilities kept in 2026-12-12.
// Rotated out again 2026-12-15 (user instruction: swap about 20
// more): Benchmark, Address Plus, Elite, Display Chars, Insider,
// Quest, Lemmings, PictureLogic, PalmMJmono, PalmMJC,
// SpaceTrader, Star Soldier, ZuDoDonPae, TapStepMusic, Pyramid,
// DiddleBug, Zap!2000c, zanac-trc, pBill and BigClock had no
// abnormal exits / app errors / other errors / CPU faults across
// v13+v15+v16 (3M inputs, ~1,200-1,900 visits each; PalmMJC only
// normal-exited on the unavailable IrDA library dispatch, which
// is not an unimplemented OS trap). Replaced by BigMoney,
// TextTwist, Equilibria, CandyCruncher, Enigma, PipeFrenzy,
// RushHour, Backgammon, Connect4, Hearts, BiplaneAce, Bzzz,
// Bouldermania, DefenderII, Invaders, Booty, DopeWars,
// ParensLite, Progect and DrawIt (PalmDB, 2026-12-15; see
// testapp/palmdb-apps-2026-12-15-2.txt). Filez, McFile and
// DateBk5 still stay (user decision).
// Rotated out 2026-12-17 (user instruction: swap about half the
// test apps again): 22 of the 44 third-party targets. AcidFreeCell,
// Bejeweled!, Qed, PalmLife, ChromaGames, Weasel (normal exits
// only) and DayNotez, plus Astroids, RocketMania, Connect4,
// Atomica, Booty 2000, Enigma, BigMoney, TextTwist, CrazyDaisy,
// Checkers, Invaders, BGammon, DopeWars, KoiKoi and Parens Lite
// had zero CPU faults / halts / suspected hangs / abnormal exits /
// app errors / other errors in the internal 278 focus-32
// 1,000,000-input run (the focus apps at ~4,000 visits each).
// Replaced by Suguru, Tetravex, Blocks, Kalah, Ishido, Nono256,
// HexaMine, NetWalkDemo, Zippit, PWordle3, Swirl, OpenChess,
// YAtzee, SinkTheShip, PilotGo, Quarto, AccordionSolitaire, Ludo,
// LodeRunner, Taipan, StarGrid and 4Corners (PalmDB, 2026-12-17;
// see testapp/palmdb-apps-2026-12-17.txt). Apps that still show
// problems stay (FreeGrid, FreeJongg, HappyDays, Link Letters,
// Candy, Equilibria, Bzzz, Ace, HandyShopper), as do Filez,
// McFile and DateBk5 (user decision).
// Rotated out 2026-12-18 (user instruction: swap 30 apps after the
// LodeRunner investigation, then a 1,000,000-input monkey run):
// 13 of the 2026-12-17 additions that were clean in the internal
// 281 focus-22 1M run (Suguru, Tetravex, Kalah, Ishido, Nono,
// OpenChess, YAtzee, SinkTheShip, PilotGo, Taipan, StarGrid,
// Zippit, Wordle), 11 older clean third-party apps (Amida De Go
// non-color, Bouldermania, DefenderII, Domino, DrawIt, EyeOfHorus,
// Hearts, Mahjongg, PipeFrenzy, Progect, RushHour) and 6 self-made
// probes (BtnTsA, BtnTsB, TextTs2-5). Replaced by 30 PalmDB apps
// (see testapp/palmdb-apps-2026-12-18.txt). Kept for verification
// or because they still show problems: Quarto, LodeRunner,
// HappyDays, AccordionSolitaire, 4Corners, Ludo, Blocks, HexaMine,
// NetWalk, Swirl, Rally 1000 and the earlier problem apps, plus
// Filez, McFile and DateBk5 (user decision). Two of the new 30
// were swapped again after a 3,000-input smoke run: GemGrabber
// (MathLib missing, app error every visit) and PalmLander (serial
// library missing, error every visit) are excluded and replaced
// by Mazera (lowres) and Salvo, keeping the new set at 30.
// Five more were swapped after per-app timing (300 inputs each):
// Gridcannon (>90s) and Patience (>60s) never finished, Ababall
// took 25.7s, Euchre 13.9s and Glinx 9.5s, against 1.3-4.6s for
// the rest, so a 1M run would not finish in practical time (the
// Vexed precedent). Replaced by PokerAttack, Pokerzee, Yahdice,
// PocketCiv and RobotAttack; Monsta (14.9s) stays out as reserve.
// RobotAttack surfaced unimplemented $A1F9 WinInitializeWindow
// and $A1FA WinAddWindow (auto-ToDo 266/267).
// Rotated out 2026-12-18 (user instruction: swap 30 apps again,
// then a 1,000,000-input monkey run; §4-391): 18 of the previous
// focus-30 that were clean in the internal 287 1M run (2048,
// AcidSolitaire, Black Jack, BugTrap, FlySnake, HardBall, HexCon,
// Joggle, Mazera, Ohana, Railroad, Remember!, RevMaster,
// Robot Attack!, Salvo, Slide-Em, TheVault, Wumpus), Rummy /
// Crazy 8's / Yahdice (their faults/abnormal exits were the
// monkey driver's missing appStop delivery and delayed-stop
// misclassification, fixed in ToDo 273-275 and verified clean in
// the 100,000-input error-app run), Converter (its one fault was
// 'os is not defined' and its unimplemented traps were
// implemented in ToDo 269/270; clean in the 100k run), List /
// Zeppelin / Pocket Civ (only 3/1/10 callback other-errors, no
// faults/halts/hangs/abnormal/app errors), and Quarto /
// LodeRunner / HappyDays / Rally 1000 / Swirl (fixes verified,
// clean in the internal 287 run; Swirl only called an
// uninstalled library via dispatch). Replaced by 30 PalmDB apps
// (see testapp/palmdb-apps-2026-12-18-2.txt). Kept: apps still
// showing other-errors (BricksAhoy, Montana Solitaire, Pokerzee,
// Poker Attack, ToDo PLUS, Accordion Solitaire, 4Corners, Ludo,
// Blocks, HexaMine, NetWalk), the older problem apps (FreeGrid,
// FreeJongg, Link Letters, Candy, Equilibria, Bzzz, Ace,
// HandyShopper), Filez, McFile and DateBk5 (user decision), and
// the bundled/own apps and probes. '^converter$'/'^list$' are
// anchored so the new FnCConverter stays in. One of the new 30
// was swapped after the 6,000-input smoke run: JMaze is a Java
// app (java/lang/ArrayStoreException, CPU fault on 18 of 21
// visits without a JVM) and is excluded, replaced by MiserMind
// (OS4 low-res build, clean in a 400-input probe), keeping the
// new set at 30.
// MegaMemo2 excluded 2026-12-19 (user decision): treat it as an
// unsupported app; its absent-library/unopened-database errors
// need no Parm investigation.
const MONKEY_EXCLUDED = new RegExp(
  'vexed|wordsmith|megamemo2|candytrain|mintest|mints2' +
  '|bang|climb2002|butterfly|changename|gundamfortune|hanoi' +
  '|galax|froggy|napalm|minigolf|planetarium|^rotation$' +
  '|minehunt|subhunt|snood|bubblet|book ?worm|tetris' +
  '|palm ?sokoban|chuzzle|mobiledblite' +
  '|pactrial|pacman|piledcard' +
  '|^elite$|dispchar|display chars' +
  '|insider|kylesquest|^quest$|lemmings|picturelogic|palmmj' +
  '|spacetrader|star soldier|stasol|tapstepmusic' +
  '|pyramid|diddlebug|zap2000|zap!2000|zanac|pbill|bigclock' +
  '|acid ?free ?cell|palmlife|chromagames|weasel' +
  '|astroids|rocketmania|connect4|atomica|booty|enigma|bigmoney' +
  '|texttwist|crazydaisy|checkers|invaders|backgammon|bgammon' +
  '|dopewars|koikoi|parens' +
  '|suguru|tetravex|kalah|ishido|^nono$|openchess|yatzee' +
  '|sinktheship|pilot ?go|taipan|stargrid|zippit|wordle' +
  '|amida ?de ?go$|bouldermania|defender|domino|drawit|horus' +
  '|hearts|mahjongg|pipefrenzy|rushhour' +
  '|btntsa|btntsb|textts[2-5]|gemgrab|palm ?lander' +
  '|gridcannon|patience|ababall|euchre|glinx|monsta' +
  '|^2048$|acidsolitaire|black ?jack|bugtrap|flysnake|hardball' +
  '|hexcon|joggle|mazera|ohana|railroad|revmaster' +
  '|robot ?attack|salvo|slide-?em|thevault|wumpus|rummy' +
  '|crazy ?8|yahdice|^converter$|zeppelin|pocket ?civ' +
  '|quarto|loderunner|rally ?1000|swirl|jmaze' +
  // PIM-centred rotation 2026-12-19 (user instruction): 30 clean
  // non-PIM focus/probe apps out, 30 PIM/replacement apps in
  // (see testapp/palmdb-apps-2026-12-19-pim.txt). Problem apps
  // from internal 288 (Clock/Monte Carlo other-errors,
  // FourInALine hangs, FreeGrid fault, DateBk5 halts) stay.
  '|3lttt|blackout|^cells$|dekses|digipet|dotty|fncconverter' +
  '|^fours$|gobble|knightshift|^knight$|lazerball|misermind' +
  '|nicenine|palmhanafuda|palmsimon|cfbpong|^pong$|quizwiz' +
  '|sfcave|shenzhen|mobilesnake|^snake$|taktik|theole' +
  '|tophitori|^yacht$|^fives$|robotfindskitten|metronome' +
  '|btntest|neirodb|texttest|memo ?plus|thoughtmanager' +
  // Test fixtures, not monkey targets (ToDo 439): ClockHack is the
  // resident EvtGetEvent-patch fixture from ToDo 436 -- installing
  // it in the pool patches every app's event loop -- and NeiroTest
  // is the phase-2 trap exerciser (test.prc).
  '|clockhack|neirotest' +
  // PIM-centred rotation 2026-12-21 (user instruction 23:12 JST):
  // TimeFlow + 25 clean non-PIM apps + 4 PIM apps with heavy
  // normal-exit churn / clean records out, 30 new PIM-centred
  // apps in (see testapp/palmdb-apps-2026-12-21-pim2.txt).
  // Basic 4 PIM, Launcher, Prefs, Filez, McFile, DateBk5,
  // Abroad!, Date2/Agenda/Progect and bundled/own apps stay.
  '|timeflow|4corners|accordionsolitaire|biplaneace|^ace$' +
  '|asciichart|bricksahoy|bzzz|candycruncher|clocksolitaire' +
  '|equilibria|fourinaline|freegrid|freejongg|handyshopper' +
  '|handyshop2|hexamine|linkletters|^ludo$|montanasolitaire' +
  '|montecarlo|neirofield|^field$|netwalk|pokerattack|pokerzee' +
  '|textts1|todoplus|^blocks$|listpro|dueyesterday|^yesterday$' +
  '|studentsuite|thoughtmill|neiroform' +
  // rotation40 2026-12-23: 40 problem-free apps out (27 focus +
  // 13 non-focus, clean in the internal 355 100,000-input run),
  // 40 new PalmDB apps in (see
  // testapp/palmdb-apps-2026-12-23-rotation40.txt). Kept: basic
  // 4 PIM, Launcher, Prefs, bundled/own apps, Filez, McFile,
  // DateBk5, Abroad!, Agenda, Progect, problem-verification apps
  // (SiEd, BabyDays, How Long) and low-visit untested apps
  // (FreeWrite, HanDBase, HappyDays, DayNotez, Project Planner,
  // Shadow, SmartListToGo, SugarMemo, WikiDB-PtWk, Woman).
  // Short names are anchored (^list$, ^strip$, ^vok$, ^qed$,
  // ^secret!$, ^sorg$, ^paco$, ^tamar$, ^finance$, ^dinex$,
  // ^editc$) so the new apps are not caught by substring match.
  '|40student|4\\.0student|adarianmoney|autolog|ccrypt|countsix' +
  '|^dinex$|dinex\\.prc|dragonedit|eatwatch|^editc$|editc\\.prc' +
  '|finance401|^finance$|flightsplus|flights \\+|matirelire' +
  '|ma tirelire|meditimer|medvisit|^paco$|paco\\.prc|prjpunch' +
  '|quickpoint|quicksheet|quickword|^strip$|strip\\.prc' +
  '|tcassist|tc assist|^tamar$|tamar\\.prc|timesheet' +
  '|^vok$|vok\\.prc|weekup|zdoc|tejpwriter' +
  '|addressplus|address plus|cryptopad|datebk3|dualdate' +
  '|^list$|list\\.prc|mobiledb202|^mobiledb$|notestudio' +
  '|note studio|palmjournal|^qed$|qed\\.prc|remember' +
  '|studentorganizer|^sorg$|sorg\\.prc|^secret!$|secret\\.prc' +
  '|zdocj' +
  // rotation38 2026-12-24: 38 problem-free apps out (35 of the
  // rotation40 focus apps clean in the internal 365 1,000,000-input
  // run, plus Abroad!/Agenda/BabyDays), 38 new PalmDB apps in (see
  // testapp/palmdb-apps-2026-12-24-rotation38.txt). Kept: basic
  // 4 PIM, Launcher, Prefs, bundled/own apps, Filez, McFile,
  // DateBk5, the error apps (NeoCal, EasyAddress, LexSpell,
  // VehicleLog, ChordPad) and low-visit untested apps (DayNotez,
  // FreeWrite, HanDBase, HappyDays, How Long, Progect, Project
  // Planner, Shadow, SiEd, SmartListToGo, SugarMemo, WikiDB-PtWk,
  // Woman). Short names anchored (^balls$, ^kye$, ^lost$, ^mulg$,
  // ^jedi$, ^torte$) so new apps are not caught by substring.
  '|^balls$|balls\\.prc|battleship|bestbuy|binaryclock|chemtable' +
  '|^cryptos$|cryptos\\.prc|eurocoins|fototimer|fretboard' +
  '|giraffe|graypaint|gray paint|^jedi$|jedi\\.prc|kmovecolor' +
  '|kingdom|^kye$|kye\\.prc|^lost$|lost\\.prc|mathpad|medcalc' +
  '|mendeleev|^metro$|metro\\.prc|moonphase|moon phase|^mulg$' +
  '|mulg\\.prc|obstrat|parkinglot|parking lot|picomap|pocketdoan' +
  '|qdraw|q_draw|seawar|sea war|sketchy|sysinfo|tidetool|tide tool' +
  '|^torte$|torte\\.prc|tricorder|dabacus|abroad|agenda|babydays' +
  // rotation35 2026-12-24: 35 problem-free apps out (the rotation38
  // focus apps clean at ~3,300-3,800 visits each in the internal 367
  // 1,000,000-input run; Astro/miniMusic/leonardo-en stay as error-
  // suspect, low-visit apps stay unconfirmed), 35 new PalmDB apps in
  // (see testapp/palmdb-apps-2026-12-24-rotation35.txt). Kept: basic
  // 4 PIM, Launcher, Prefs, bundled/own apps, Filez, McFile, DateBk5,
  // error-suspect apps (Astro, miniMusic, leonardo-en, EasyAddress,
  // NeoCal, LexSpell, VehicleLog, ChordPad) and low-visit untested
  // apps. Short names anchored (^eliza$, ^gene$, ^go$, ^rpn$).
  '|airclock|animateme|asteria|betterfind|better find|biotables' +
  '|bubblewrap|chessgenius|chordbuddy|crimson|cuarenta|cylcalc' +
  '|^eliza$|eliza\\.prc|etchsketch|^gene$|gene\\.prc|geodb' +
  '|^go$|go\\.prc|griddler|hellclock|hexmine|hex mine|iplator' +
  '|masstransit|mccolors|nekocat|origami|palmdle|puzzpuzz' +
  '|^rpn$|rpn\\.prc|sc123pu|sc-123pu|scrabble|spacewar|totp' +
  '|tides|tiktok|violintutor|bezier' +
  // rotation29 2026-12-25: 29 problem-free focus apps out (clean
  // in the internal 369 1,000,000-input rerun; CityZen/ABPa/
  // LabAidPC/Lock'em up/OligoCalc/AutoMobil stay as error-
  // suspect, 559 Lock'em up open per user instruction), 29 new
  // PalmDB apps in (see
  // testapp/palmdb-apps-2026-12-25-rotation29.txt). Probe
  // failures Billiards/CardTXT/MicroQuad/LPP/Solebon were
  // reference-checked 2026-12-25: same missing-file / OS-version
  // / high-resolution alerts on the reference emulator, so they
  // stay out as specification; Cooties4 works on both but calls
  // an uninstalled library via dispatch, Plucker is a clean
  // reserve, BatteryTime download was PToolboxLib (not an app).
  '|c3palm|dilute|astropocket|^matrix$|matrix\\.prc|pongclock' +
  '|mcchords|ukechords|esp tester|esp_tester|face painter' +
  '|face_painter|^oracle$|oracle\\.prc|^atum$|atum\\.prc' +
  '|illusion|onlines|pilomns|cchess|elixir|pocketshogi' +
  '|worldwar|portafish|^void$|void\\.prc|palmpulus|pda check' +
  '|pda_check|noah lite|noah_lite|wordtutor|md titler|md_titler' +
  '|mcecho|blinken|lcdanalyzer|michau' +
  '|billiards|cardtxt|microquad|^lpp$|lpp\\.prc|solfree|solebon' +
  '|cooties|plucker|ptoolboxlib|batterytime' +
  // rotation40 2026-12-27 (user instruction: quality improvement
  // resumes after GitHub publication; swap about 40 apps including
  // McFile/Filez/DateBk5, Japanese mode): 40 apps out (31 older
  // pool + Matches/Next/pullpom/Swizzle/Lemonade/Quotes/1Hor/
  // Angles/centipede/SF52RDK), 40 uploaded-zip apps in (probe
  // 300-input pass at internal 390, Japanese). Kept: bundled 11 +
  // 19 rotation29 apps. Old exclusions for Benchmark/Bejeweled/
  // CityTime/ZuDoDonPae/Bang! removed as they re-enter.
  '|abpa|astro|automobil|chordpad|cityzen|datebk5|daynotez' +
  '|easyaddress|filez|freewrite|handbase|happydays|how ?long' +
  '|labaidpc|leonardo|lexspell|lock.?em|mcfile|minimusic|neocal' +
  '|oligocalc|progect|project ?planner|shadow|sied|smartlist' +
  '|sugarmemo|vehiclelog|wikidb|^woman$|woman\\.prc' +
  '|matches|^next$|next\\.prc|pullpom|swizzle|lemonade' +
  '|quotes|1hor|angles|centipede|sf52rdk' +
  // rotation40 2026-12-28 (user instruction: next app swap after
  // internal 394 formal release, Japanese mode): 40 problem-free
  // apps out, 40 uploaded-zip apps in (probe 300-input pass/notice
  // from 109 candidates; see
  // testapp/uploaded-apps-20261228-rotation40.txt). Benchmark-it
  // is out by user decision 2026-12-28 (its temporary-DB residual
  // "Out of Memory" halts bury other errors); Benchmark (Bnch)
  // stays. Kept error-suspect: ABPb_fivejive, Drop X, PiFrac,
  // WordMagician, DblTrouble2, P-Jongg, Richman, Starship,
  // StarCommand, Autopond, Battle City, DragonBane, BoneMan,
  // BUNKO Viewer, CodeDiver, Crash, FlexButton, Benchmark,
  // CityTime. Monkey runs are capped at 1 hour from this cycle
  // (user decision 2026-12-28); report reached count/denominator.
  '|benchmark-it|sun ?compass|^piano$|piano\\.prc|borkovdb' +
  '|revertris|^valence$|valence\\.prc|^hunting$|hunting\\.prc' +
  '|^monopoly$|monopoly\\.prc|eventinspector|iutap|zudodonpae' +
  '|addrex|afro|alchemicpb|an-first|animalp|^ap3$|ap3\\.prc' +
  '|aven-nex|battery ?bench|bejeweled|bical|bikeordie' +
  '|bubble ?p|capsize|collect ?in|comictime2|cool ?curling' +
  '|crabomber|crazyballoon|danmaku|dataviztech|date@glance' +
  '|defaultdirectory|dekoboko|detectmachine|diceq|fun2' +
  '|gamecalcex' +
  // rotation40 2026-12-29 (formal internal 398, Japanese mode):
  // 40 problem-free apps out, 40 uploaded-zip apps in (probe
  // 300-input pass/notice from 120 candidates NYMaJ..VFSMark;
  // see testapp/uploaded-apps-20261229-rotation.txt). Kept:
  // bundled 11, 16 retained verification apps (ABPb_fivejive,
  // Drop X, PiFrac, WordMagician, DblTrouble2, P-Jongg, Richman,
  // StarCommand, Autopond, DragonBane, Benchmark, BUNKO Viewer,
  // CityTime, CodeDiver, Crash, FlexButton) and the internal 398
  // monkey error suspects GetDialy / GetReport / mpuz (Date2 /
  // Todo2 are bundled). budgie was still in the actual pool
  // (rotated out 2026-12-28 but never excluded) and MineHunter
  // was out via the 'minehunt' substring; both are now explicit.
  // Short names anchored (^mee$, ^isilo$, ^ispin$, ^lefty$,
  // ^liberty$, ^mywb$, ^starship$, ^budgie$, ^greeting$,
  // ^jfile$) so new apps (Sketch, StarWarsAscii, Sample) stay in.
  '|battle ?city|boneman|getbooks|graffitirush|^greeting$|guru2' +
  '|handtime|holidaymaker|hpnv|hyperdia|icondbsplitter' +
  '|importtobonsai|j-mate|^jfile$|jacksafe|kblightsoff' +
  '|kb lightsoff|kpilo|kidsketch|lupincolour|magesmaze' +
  "|mage's maze|mathphilia|matrixnine|mctransfer|memourl" +
  '|minicalc|miniwrite|mobilezip|mylibjogtester|nreditor' +
  '|nr editor|newpen|^starship$|starship\\.prc|^budgie$' +
  '|budgie\\.prc|^isilo$|isilo\\.prc|^ispin$|ispin\\.prc' +
  '|^lefty$|^liberty$|lightnzip|^mee$|mee\\.prc|^mywb$' +
  '|minehunter' +
  // rotation40 2026-12-30 (user instruction, candidate internal
  // 409 basis, formal 408): 40 problem-free apps out, 40 new in
  // (5 uploaded-zip remainder + 35 PalmDB; probe 300-input
  // pass/notice; see testapp/uploaded-apps-20261230-rotation.txt).
  // Kept: bundled 11, retained verification 15 (ABPb_fivejive
  // ToDo 570 / StarCommand ToDo 571 held for reproduction,
  // GetDialy/GetReport/mpuz 398 error suspects, Drop X, PiFrac,
  // WordMagician, P-Jongg, Richman, DragonBane, Benchmark,
  // CityTime, Crash, FlexButton) and focus suspects TAO, Pearl
  // (ToDo 639 verify), PalmSand (ToDo 640 verify), TakoShi
  // (399 monkey app errors, fixed, verify). Removed focus apps
  // were clean at ~3,200 visits each in the internal 399+400
  // 1,000,000-input monkeys; BUNKO Viewer/CodeDiver matched in
  // comparison, Autopond/DblTrouble2 clean retained. Short names
  // anchored (^pico$, ^polar$, ^ramen$, ^sample$, ^sketch$,
  // ^takos$ so TakoShi stays, ^p-man$) so new apps stay in.
  '|autopond|bunko|codediver|dbltrouble2|nymaj|pgzip|palmgzip' +
  '|palmarov|pegjump|petra-luna|pgmrcalc|piecepuzzle|pipeworks' +
  '|^p-man$|pman\\.prc|pocketc|pocketrogue|pook|psmemo|qrmail' +
  '|removefp|remove flashpro|room_builder|room builder|rsrcedit' +
  '|snumerus|ssski2001|splashclock|stabu362|starwarsascii' +
  '|ttimeconf|tabletennis3d|timekp|pbench|pdatetool|papim' +
  '|^pico$|pico-ja|^polar$|polar-ja|powerfont|^ramen$|ramen\\.prc' +
  '|^sample$|sample\\.prc|save2005|save 2005|^sketch$|sketch\\.prc' +
  '|^takos$|takos\\.prc' +
  // Wedding March passed the 300-input probe but the 6,000-input
  // smoke showed callback divide-by-zero x26; swapped out for
  // PalmDB reserve Snow Bob before adoption (investigation
  // candidate, same class as ToDo 637/638).
  '|weddingmarch|wedding march',
  'i');
// --focus-apps a.prc,b.prc,... (2026-12-15, user instruction:
// monkey-test centred on the newly added apps): switch actions
// mostly target these apps, DA actions are rarer, and the
// stuck-escape also lands on them. Default behaviour unchanged.
// Parsed before the --all-apps scan so an explicitly named focus
// app is installed even if a later rotation excluded it from the
// default target set: shard-replay regression tests
// (todo273-274) name the rotated-out Rummy / Yahdice / Crazy 8's
// as focus apps, and silently dropping them made the replay
// visit them zero times (the Yahdice delayed-app-stop check
// then failed on a count of 0 while the abnormal-exit checks
// passed vacuously).
const focusArg = process.argv.find(a => a.startsWith('--focus-apps='));
const FOCUS_FILES = focusArg
  ? new Set(focusArg.slice('--focus-apps='.length).split(',')
      .map(x => x.trim().toLowerCase()).filter(Boolean))
  : new Set();
// --all-apps (2026-12-10): also install every 'appl' .prc found
// under testapp/, testapp/real/ and bundleApp/ (including the PalmDB set),
// deduped by creator, so the monkey switches among all test apps.
// HACK/libr/DAcc databases are not grid-launchable and stay out.
if (process.argv.includes('--all-apps')) {
  const seen = new Set(APPS.map(a => a.creator));
  const dirs = ['testapp', 'testapp/real', 'bundleApp'];
  for (const d of dirs) {
    for (const f of fs.readdirSync(path.join(ROOT, d)).sort()) {
      if (!/\.prc$/i.test(f)) continue;
      const file = d + '/' + f;
      let bytes, info;
      try {
        bytes = new Uint8Array(fs.readFileSync(path.join(ROOT, file)));
        info = parseDbImage(bytes);
      } catch (e) { continue; }
      if (info.type !== 'appl' || seen.has(info.creator)) continue;
      if (!FOCUS_FILES.has(f.toLowerCase()) &&
          (MONKEY_EXCLUDED.test(f) ||
           MONKEY_EXCLUDED.test(info.name || ''))) continue;
      seen.add(info.creator);
      const fourcc = t => ((t.charCodeAt(0) << 24) |
        (t.charCodeAt(1) << 16) | (t.charCodeAt(2) << 8) |
        t.charCodeAt(3)) >>> 0;
      APPS.push({ label: info.name || f, file, bytes,
        name: info.name, type: info.type, creator: info.creator,
        typeNum: fourcc(info.type), creatorNum: fourcc(info.creator) });
    }
  }
}
const FOCUS = APPS.filter(a =>
  FOCUS_FILES.has(path.basename(a.file).toLowerCase()));
const EMBEDDED = APPS.map(a => a.bytes);
const byLabel = new Map(APPS.map(a => [a.label, a]));
const PIM_KEYS = [
  ['Date2', 0x0204], ['Address2', 0x0205],
  ['Todo2', 0x0206], ['Memo2', 0x0207],
];
const DA_NAMES = ['SimpleClock DA', 'acWord Count'];
const SENTINEL_KEY = '1296126533/1'; // creator 'MONK', feature 1
const SENTINEL_VALUE = 0x4D4F4E4B;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KEY_CHARS =
  'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .,!?-/';
const KEY_SPECIALS = [8, 10, 9, 0x0B, 0x0C, 0x1C, 0x1D, 0x1E, 0x1F];

// First dynamic-heap exhaustion ends the shard (see header).
function isHeapExhaustionError(e) {
  if (!e) return false;
  const detail = String(e.detail || '');
  return (e.kind === 'fatal' &&
      detail.startsWith('DynamicHeapを使い切りました')) ||
    (e.kind === 'app' &&
      /Out of memory|Error launching application/.test(detail));
}

function main() {
  const args = process.argv.slice(2);
  let inputs = 1000;
  let seed = 0xDA17C0DE;
  let out = null;
  let startNow = null; // ToDo 439: --now <ms> fixes the virtual clock start
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--inputs') inputs = parseInt(args[++i], 10);
    else if (args[i] === '--seed') seed = parseInt(args[++i], 0) >>> 0;
    else if (args[i] === '--out') out = args[++i];
    else if (args[i] === '--now') startNow = parseInt(args[++i], 0);
    else if (args[i].startsWith('--now=')) startNow = parseInt(args[i].slice(6), 0);
  }
  if (!out) {
    const hidden = path.join(process.env.HOME,
      'workspace/goals/neiro-os-3-5-palm-emulator/hidden_files');
    out = fs.existsSync(hidden)
      ? path.join(hidden, 'monkey-multi-app-results.json')
      : path.join(__dirname, 'monkey-multi-app-results.json');
  }
  const rng = mulberry32(seed);
  const pick = arr => arr[Math.floor(rng() * arr.length)];

  const result = {
    driver: 'monkey-multi-app',
    focusApps: FOCUS.map(a => a.label),
    focusFiles: FOCUS.map(a => a.file),
    branch: 'resident-state-plan-c',
    startedAt: new Date().toISOString(),
    startNow: (startNow === null || !isFinite(startNow)) ? null : startNow, // ToDo 439: replay needs seed + startNow
    seed: '0x' + seed.toString(16),
    inputsPlanned: inputs,
    inputsCompleted: 0,
    actions: {},
    appVisits: {},
    transitions: [],
    transitionCounts: {},
    switches: { persistent: 0, fallback: 0, fallbackReasons: {} },
    // Dynamic-heap free bytes at app switches (ToDo 186). The
    // series is one compact numeric row per switch (see
    // seriesColumns); byExitApp aggregates the after-switch free
    // bytes per outgoing app so a leak on app exit shows up as a
    // falling first->last / min trend for that app.
    heap: {
      size: HEAP_SIZE, switches: 0,
      firstAfterFree: null, lastAfterFree: null,
      minFreeBefore: null, minFreeAfter: null, minFreeAfterAt: null,
      seriesColumns: ['seq', 'atInput', 'beforeFree', 'afterFree',
        'afterMaxFree', 'afterUsedChunks', 'afterResidentBytes',
        'afterSessionBytes'],
      series: [], byExitApp: {}, final: null,
    },
    da: { attempts: 0, listOpened: 0, launched: 0, byName: {},
      closed: 0, blocked: {}, ensureOn: 0 },
    cpuFaults: [], halts: [], suspectedHangs: [], abnormalExits: [],
    normalExits: [], normalExitCounts: {}, sysResets: 0,
    unimplementedTraps: {}, appErrors: {}, knownAppErrors: {}, otherErrors: {},
    appErrorEvents: [], appErrorFirstEvidence: {},
    residentIssues: [],
    termination: null, // set on dynamic-heap exhaustion
    finalApp: null, finalForm: null, databases: {},
    actionStream: [],
  };

  let cpu = null;
  let palm = null;
  // ToDo 215: the virtual clock starts at the wall clock, not 0.
  // palm.nowFn drives the timed waits AND the alarm clock
  // (_alarmNowSecs), while TimGetSeconds reads the wall clock;
  // with vnow starting at 0 the alarm clock sat in 1970 for the
  // whole run, so no alarm set from TimGetSeconds ever came due
  // in a monkey run. Starting at Date.now() unifies the two
  // scales; vnow then advances only virtually, so a run is
  // still replayable from its seed apart from the start date.
  let vnow = (startNow === null || !isFinite(startNow)) ? Date.now() : startNow; // ToDo 439
  let current = null; // app label
  let evtReturns = 0;
  let lastTrapLen = 0;
  let pendingErrors = [];
  let drawnTexts = []; // text drawn during the current app visit
  let heapExhaustion = null; // first exhaustion error, at detection
  let daExpectedOn = false;
  // A HOME / PIM hard-key stop request the app has not acted on
  // yet (ToDo 274, Yahdice): while the app blocks in SysTaskDelay
  // the appStopEvent sits in the queue and the exit only lands
  // several inputs later, during an ordinary tap. Remember the
  // request so that delayed exit is classified as the normal
  // stop it is, not as an abnormal in-app exit. Cleared on any
  // host switch (startApp) and once the exit is processed.
  let pendingStop = null; // { app, atInput, route }
  function noteStopRequest(route, atInput) {
    if (current && current !== 'Launcher') {
      pendingStop = { app: current, atInput, route };
    }
  }

  function installEvtHook() {
    const orig = palm.traps[0xA11D];
    palm.traps[0xA11D] = (os) => {
      orig(os);
      if (!cpu.suspended) evtReturns++;
    };
    // logError folds identical repeats into one entry with a
    // count, so scanning errorLog for new entries undercounts.
    // Queue every logError call through the host hook instead.
    palm.onError = (e) => {
      // Capture the emitting app now: collect() runs after the
      // action, by which time an app switch may have changed
      // `current` (user instruction 2026-12-11: record which app
      // each app error came from).
      pendingErrors.push({ e, app: current });
      if (!heapExhaustion && isHeapExhaustionError(e)) {
        heapExhaustion = { kind: e.kind, detail: e.detail,
          app: current, heap: heapStats() };
        // ToDo 630: stop the chunked run() at the same point the
        // old per-step loop stopped.
        cpu.stopRequested = true;
      }
    };
    // Record text drawn during this visit so an exit can be
    // classified by the notice the app displayed (alert lines,
    // form labels and WinDrawChars text all pass through here).
    for (const m of ['_drawText', '_drawTextColor']) {
      if (typeof palm[m] !== 'function' || palm[m]._monkeyHook) {
        continue;
      }
      const orig = palm[m].bind(palm);
      const hook = (x, y, s, ...rest) => {
        if (s && String(s).trim()) {
          drawnTexts.push(String(s));
          if (drawnTexts.length > 400) {
            drawnTexts.splice(0, drawnTexts.length - 400);
          }
        }
        return orig(x, y, s, ...rest);
      };
      hook._monkeyHook = true;
      palm[m] = hook;
    }
  }
  function run(n) {
    // ToDo 630: run in 8192-step blocks (cpu.run) instead of
    // stepping from JS, so the wasm core's speed is not eaten by
    // the per-step loop. Stop conditions match the old loop:
    // modal suspension breaks via stopOnSuspended (then the idle
    // fast-forward below polls once per quantum), heap
    // exhaustion sets stopRequested from the error hook, faults
    // halt, app exit halts. Virtual time advances 5 ms per
    // 8192-step block, as before.
    let done = 0;
    while (done < n && !cpu.error && !heapExhaustion) {
      if (cpu.suspended) {
        // Idle fast-forward: a suspended step only polls for the
        // wait/modal resolution, and virtual time advances 5 ms
        // per 8192 steps below, so polling once and crediting
        // the whole quantum reaches the same resolution without
        // burning it step by step (1000-input outcome verified
        // identical, ~9x faster -- needed for 100,000 inputs).
        cpu.step(); vnow += 5; done += 8192; continue;
      }
      cpu.stopRequested = false;
      cpu.stopOnSuspended = true;
      let ran;
      try {
        ran = cpu.run(Math.min(8192, n - done));
      } catch (e) { cpu.error = e.message; break; }
      done += ran;
      vnow += 5;
      if (palm.appExited) break;
      if (ran === 0) break;
    }
    if (palm._alarmPollFrame) {
      try { palm._alarmPollFrame(); } catch (e) { /* recorded via log */ }
    }
  }
  // Run until the app parks in EvtGetEvent (suspended) or the step
  // budget is spent; a minimum keeps quick taps honest.
  function runIdle(maxSteps, minSteps) {
    let done = 0;
    let idleChunks = 0;
    while (done < maxSteps && !cpu.error && !palm.appExited &&
        !heapExhaustion) {
      const chunk = Math.min(50000, maxSteps - done);
      run(chunk);
      done += chunk;
      if (cpu.suspended && done >= (minSteps || 0)) {
        if (++idleChunks >= 2) break;
      } else idleChunks = 0;
    }
    return done;
  }
  function setPen(x, y, down) {
    cpu.mem[PEN] = down ? 1 : 0;
    cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
  }
  function tap(x, y, budget) {
    setPen(x, y, true); runIdle(budget || 500000, 60000);
    setPen(x, y, false); runIdle(budget || 500000, 60000);
  }
  function formId() {
    return palm.activeForm ? palm.activeForm.id : null;
  }
  // ToDo 657: a FrmHelp dialog opened by a random tap on a
  // form's (i) icon is modal over whatever is underneath
  // (SimpleClock DA included); taps aimed at the DA's OK are
  // consumed by the help poll and the DA never closes. A user
  // dismisses the help first; do the same.
  function dismissHelp() {
    for (let guard = 0; guard < 4 && palm.helpDlg &&
         palm.helpDlg.result === null && palm.helpDlg.okBtn &&
         !palm.appExited && !cpu.error; guard++) {
      const b = palm.helpDlg.okBtn;
      tap(b.x + (b.w >> 1), b.y + (b.h >> 1), 400000);
      result.switches.helpDismissed =
        (result.switches.helpDismissed || 0) + 1;
    }
  }
  function recentTransitions() {
    return result.transitions.slice(-8);
  }
  function collect(atInput) {
    if (palm.trapLog.length < lastTrapLen) lastTrapLen = 0;
    for (let i = lastTrapLen; i < palm.trapLog.length; i++) {
      const t = palm.trapLog[i];
      const key = '$' + t.trap.toString(16).toUpperCase();
      const rec = result.unimplementedTraps[key] ||
        (result.unimplementedTraps[key] = {
          trap: key, name: t.name || trapName(t.trap), count: 0,
          firstInput: atInput, firstApp: current,
          transitions: recentTransitions(),
        });
      rec.count++;
    }
    lastTrapLen = palm.trapLog.length;
    for (const { e, app } of pendingErrors) {
      if (e.kind === 'trap') continue;
      // ToDo 614: logError detail may be a catalog template
      // object; String() collapsed Benchmark-it's Fatal Alert
      // to '[object Object]'. Keep id + params readable.
      const detailText = typeof e.detail === 'string' ? e.detail
        : e.detail && e.detail.id
          ? e.detail.id + ' ' + JSON.stringify(e.detail.params || {})
          : JSON.stringify(e.detail);
      // ToDo 304/328-330: exact known app-side errors are counted
      // separately so they do not masquerade as Parm faults.
      // Each entry is an (app name, detail) pair verified by
      // seed replay in the internal 304 monkey investigation:
      // - TimeFlow: "Record access conflict!" when its database
      //   is empty and the empty list area is tapped; DmGetRecord
      //   correctly returns NULL. App name is part of the match
      //   so a genuine busy-record conflict elsewhere is not
      //   absorbed (ToDo 330).
      // - Progect: stack-overflow callback from its own infinite
      //   recursion over a monkey-corrupted cyclic task tree;
      //   the stack guard isolates it (ToDo 328). "stack
      //   overflow" alone is NOT known -- only Progect's.
      // - Agenda/Date2: Date Book-family debug reports
      //   ("Record not on day" / "Error Querying record") with
      //   every Dm return value correct (ToDo 329).
      const KNOWN_APP_ERRORS = [
        ['TimeFlow', /TimeFlow\.c:1132 Record access conflict!/],
        ['Progect', /^stack overflow \(SP=/],
        ['Agenda', /DateDay\.c:6647 Record not on day/],
        ['Date2', /DateDB\.c:2509 Error Querying record/],
      ];
      const knownApp = KNOWN_APP_ERRORS.some(([name, re]) =>
        app === name && re.test(detailText));
      const bucket = knownApp ? result.knownAppErrors
        : e.kind === 'app' ? result.appErrors
        : result.otherErrors;
      const key = e.kind + '|' + detailText;
      const rec = bucket[key] ||
        (bucket[key] = {
          kind: e.kind, detail: detailText, count: 0,
          firstInput: atInput, firstApp: app, apps: {},
          transitions: recentTransitions(),
        });
      rec.count++;
      const appName = app || '(unknown)';
      rec.apps[appName] = (rec.apps[appName] || 0) + 1;
      // ToDo 616: first PIM integrity/calculation error keeps
      // database counts + recent actions, so a later flood
      // (Date2 633,000 in 391) can be traced to its origin.
      if (rec.count === 1 && /DB integrity error|Calculation error|Empty field/.test(detailText) &&
          !result.appErrorFirstEvidence[key]) {
        const dbs = {};
        for (const d of palm.databases || []) {
          dbs[d.name] = { records: d.records ? d.records.length : null,
            deleted: d.records ? d.records.filter(x => x.attr & 0x80).length : null,
            openCount: d.openCount };
        }
        result.appErrorFirstEvidence[key] = {
          atInput, app: appName, detail: detailText, databases: dbs,
          transitions: recentTransitions(),
          recentActions: result.actionStream.slice(-8),
        };
      }
      // ToDo 215/616: keep occurrences, but cap repeats of one
      // detail so a flood cannot evict later first occurrences.
      if (result.appErrorEvents.length < 100000 && rec.count <= 20) {
        result.appErrorEvents.push({
          atInput, app: appName, kind: e.kind, detail: detailText,
          transitions: recentTransitions(),
        });
      }
    }
    pendingErrors = [];
    if (heapExhaustion && !result.termination) {
      result.termination = {
        reason: 'dynamic-heap-exhausted',
        atInput,
        app: heapExhaustion.app,
        error: { kind: heapExhaustion.kind,
          detail: heapExhaustion.detail },
        heapFree: heapExhaustion.heap
          ? heapExhaustion.heap.free : null,
        heap: heapExhaustion.heap,
      };
    }
  }

  // Dynamic-heap snapshot from the heap block list (the same
  // figures MemHeapFreeBytes reports for heap 0, plus used-chunk
  // count and used bytes by owner kind). External regions (code
  // images) are not dynamic heap and stay out.
  function heapStats() {
    if (!palm || !palm.heap) return null;
    let free = 0, maxFree = 0, usedChunks = 0;
    const byOwnerKind = {};
    for (const b of palm.heap.blocks) {
      if (!b.used) {
        free += b.size;
        if (b.size > maxFree) maxFree = b.size;
      } else {
        usedChunks++;
        const k = b.ownerKind || 'unknown';
        byOwnerKind[k] = (byOwnerKind[k] || 0) + b.size;
      }
    }
    return { free, maxFree, used: HEAP_SIZE - free, usedChunks,
      byOwnerKind };
  }
  function recordHeapSwitch(from, to, route, persistent, before, after) {
    if (!after) return;
    const h = result.heap;
    const seq = h.switches++;
    const atInput = result.inputsCompleted;
    h.series.push([seq, atInput, before ? before.free : null,
      after.free, after.maxFree, after.usedChunks,
      after.byOwnerKind.resident || 0,
      after.byOwnerKind.session || 0]);
    if (h.firstAfterFree === null) h.firstAfterFree = after.free;
    h.lastAfterFree = after.free;
    if (before && (h.minFreeBefore === null ||
        before.free < h.minFreeBefore)) {
      h.minFreeBefore = before.free;
    }
    if (h.minFreeAfter === null || after.free < h.minFreeAfter) {
      h.minFreeAfter = after.free;
      h.minFreeAfterAt = { seq, atInput, from, to, route, persistent,
        free: after.free, maxFree: after.maxFree,
        usedChunks: after.usedChunks, byOwnerKind: after.byOwnerKind };
    }
    const key = from || '(initial)';
    const rec = h.byExitApp[key] || (h.byExitApp[key] = {
      switches: 0, firstAfterFree: after.free, lastAfterFree: null,
      minAfterFree: null, totalDeltaFree: 0, worstDeltaFree: null,
    });
    rec.switches++;
    rec.lastAfterFree = after.free;
    if (rec.minAfterFree === null || after.free < rec.minAfterFree) {
      rec.minAfterFree = after.free;
    }
    if (before) {
      const delta = after.free - before.free;
      rec.totalDeltaFree += delta;
      if (rec.worstDeltaFree === null || delta < rec.worstDeltaFree) {
        rec.worstDeltaFree = delta;
      }
    }
  }

  // Host app switch, mirroring template.html startApp: persistent
  // resetAppSession when the blockers allow, recreate with
  // snapshot + ResidentState carry-over otherwise.
  function startApp(app, route, launchRequest, opts) {
    if (heapExhaustion) return;
    drawnTexts = []; // notice text belongs to the incoming visit
    const from = current;
    pendingStop = null; // a host switch supersedes a queued stop
    // App-stop handshake (ToDo 273, Rummy): a real app switch
    // always delivers appStopEvent to the outgoing app first, so
    // its exit-time save runs. Host-switching a still-running app
    // without it left Rummy's freshly created DB record
    // uninitialized (reused-chunk residue); the next launch
    // restored that garbage as saved state and the card-count
    // field (0x5858) drove a bubble sort across the stack into
    // code1 -- 10 CPU faults and 5 abnormal exits in the
    // internal-287 1M-input run, none of them a Parm defect.
    // Deliver the HOME edge and run bounded until the app exits
    // or parks again (modal / long SysTaskDelay); only then
    // reset/recreate as before. Apps that already exited (the
    // processExited path) and faulted CPUs skip this.
    if (palm && cpu && !cpu.error && !palm.appExited && from) {
      // ToDo 615: a modal alert blocks the HOME/appStop path on
      // hardware until answered; force-switching past it left
      // Benchmark-it's temporary NSBasic database behind and
      // every later visit Fatal-Alerted 'Out of Memory 2'.
      // Answer the alert with its default button first, as a
      // user must, then deliver appStop.
      const dismissBlocking = () => {
      dismissHelp();
      for (let guard = 0; guard < 4 && palm.alert &&
           palm.alert.buttons && palm.alert.buttons.length &&
           !palm.appExited && !cpu.error; guard++) {
        const b = palm.alert.buttons[palm.alert.defaultButton || 0] ||
          palm.alert.buttons[0];
        tap(b.x + (b.w >> 1), b.y + (b.h >> 1), 400000);
        result.switches.alertDismissed =
          (result.switches.alertDismissed || 0) + 1;
      }
      // ToDo 657 (internal 411 monkey, HitoNuri 147): a DA dialog
      // left open (SimpleClock form 9950 / acWord Count form
      // 9000) likewise blocks appStop delivery -- the outgoing
      // handler is parked inside FrmDoDialog, so HOME never
      // reaches it and the forced switch discarded its exit
      // save. A user must close the DA before switching apps;
      // tap its OK button first, as with the alert above.
      for (let guard = 0; guard < 4 && palm.activeForm &&
           (palm.activeForm.id === 9950 ||
            palm.activeForm.id === 9000) &&
           !palm.appExited && !cpu.error; guard++) {
        const ok = palm.activeForm.objects.find(o =>
          o.text === 'OK' && o.bounds);
        if (!ok) break;
        tap(ok.bounds.x + (ok.bounds.w >> 1),
          ok.bounds.y + (ok.bounds.h >> 1), 900000);
        result.switches.daDismissed =
          (result.switches.daDismissed || 0) + 1;
      }
      };
      dismissBlocking();
      cpu.mem[BTN] = 1;
      runIdle(400000, 30000);
      cpu.mem[BTN] = 0;
      if (!palm.appExited) runIdle(400000, 30000);
      // ToDo 655 (internal 410 monkey, HitoNuri
      // StringIndexOutOfBoundsException 344): an app parked in
      // a blocking wait that queued events do not cut short
      // (SysTaskDelay, wakeOnEvent=false) never reaches the
      // queued appStopEvent within runIdle's budget -- virtual
      // time advances only 5 ms per 8192 steps, so a 200 ms
      // delay outlives the idle cutoff and the forced switch
      // truncates the exit-time save (HitoNuri left its
      // heading-only MemoDB record behind and crashed on every
      // relaunch). The page switch waits for the app to exit
      // on its own in this state; mirror that by advancing the
      // virtual clock to the wait deadline (bounded) and
      // running again until the app exits or parks elsewhere.
      // ToDo 657: the exit save itself can chain many such
      // delays (HitoNuri appends its board in slices separated
      // by SysTaskDelay(20); the internal-411 replay needed
      // ~4.4 s of virtual time, past the original 8-iteration
      // cap, so the switch still truncated the save and 147
      // startup exceptions remained). Bound by total virtual
      // time waited instead of iteration count.
      let waitedMs = 0;
      const waitExit = () => {
      for (let guard = 0; guard < 256 && !palm.appExited &&
           !cpu.error && palm.timedWait && !palm.timedWait.done &&
           !palm.timedWait.wakeOnEvent; guard++) {
        const waitMs = palm.timedWait.deadline - vnow;
        if (waitMs > 5000) break; // long delay: keep old behaviour
        if (waitedMs + Math.max(0, waitMs) > 30000) break;
        waitedMs += Math.max(0, waitMs);
        if (waitMs > 0) vnow = palm.timedWait.deadline;
        runIdle(400000, 30000);
        result.switches.appStopWaited =
          (result.switches.appStopWaited || 0) + 1;
      }
      };
      waitExit();
      // ToDo 657: a modal can also appear DURING the exit save
      // (HitoNuri chunk4 shard1: an alert came up after appStop
      // was delivered, before the board append finished).
      // Dismiss it and keep waiting, as a user would, instead
      // of force-switching past it.
      for (let guard = 0; guard < 4 && !palm.appExited &&
           !cpu.error && (palm.alert || palm.helpDlg ||
           (palm.activeForm && (palm.activeForm.id === 9950 ||
            palm.activeForm.id === 9000))); guard++) {
        dismissBlocking();
        if (!palm.appExited) runIdle(400000, 30000);
        waitExit();
      }
      result.switches[palm.appExited
        ? 'appStopDelivered' : 'appStopBlocked'] =
        (result.switches[palm.appExited
          ? 'appStopDelivered' : 'appStopBlocked'] || 0) + 1;
    }
    const heapBefore = heapStats();
    let persistent = false;
    let reasons = null;
    // SysReset (ToDo 243): a soft reset drops resident state
    // and reboots, so the persistent-session path (which
    // keeps resident state) must not be used.
    const dropResident = !!(opts && opts.dropResident);
    if (palm && cpu && !cpu.error && !dropResident) {
      try {
        const resetOpts = {
          installedPrCs: EMBEDDED.map(b => parseDbImage(b)),
          nextPrc: parsePrc(app.bytes),
          systemPrc: parsePrc(SYS),
        };
        const can = palm.canResetAppSession(resetOpts);
        if (can.ok) {
          const reset = palm.resetAppSession(resetOpts);
          if (!reset.ok) throw new Error(reset.reasons.join(', '));
          palm._setScreenMode(8, true);
          persistent = true;
        } else reasons = can.reasons;
      } catch (e) {
        reasons = [String(e && e.message ? e.message : e)];
        persistent = false;
      }
    }
    if (persistent) {
      result.switches.persistent++;
      launchApp(cpu, palm, app.bytes, {
        systemBytes: SYS, removedSysRes: REMOVED_SYS_RES, installedApps: EMBEDDED,
        embeddedApps: EMBEDDED, launchRequest: launchRequest || null,
      });
    } else {
      if (palm) {
        result.switches.fallback++;
        for (const r of reasons || ['initial']) {
          result.switches.fallbackReasons[r] =
            (result.switches.fallbackReasons[r] || 0) + 1;
        }
      }
      const seedDbs = palm ? palm.exportDataDbs() : null;
      const errLog = palm ? palm.exportErrorLog() : null;
      const sysPrefs = palm ? palm.sysPrefsBytes() : null;
      const resident = (palm && !dropResident)
        ? palm.exportResidentState() : null;
      cpu = new CPU68K();
      palm = new PalmOS(cpu, resident);
      palm.nowFn = () => vnow;
      palm._setScreenMode(8, true);
      installEvtHook();
      if (seedDbs) palm.importDataDbs(seedDbs);
      if (errLog) palm.importErrorLog(errLog);
      if (sysPrefs) palm.setSysPrefsBytes(sysPrefs);
      palm.importResidentStateBeforeLaunch();
      launchApp(cpu, palm, app.bytes, {
        systemBytes: SYS, removedSysRes: REMOVED_SYS_RES, installedApps: EMBEDDED,
        embeddedApps: EMBEDDED, launchRequest: launchRequest || null,
      });
      palm.importResidentStateAfterLaunch();
      lastTrapLen = 0;
    }
    current = app.label;
    // ToDo 313: setup launches (PIM database creation, DA
    // Launcher ON, initial Memo2) are accounted separately in
    // result.setup/setupPim, never as target-app visits or
    // transitions.
    const isSetup = !!(opts && opts.setup);
    if (!isSetup) {
      result.appVisits[current] = (result.appVisits[current] || 0) + 1;
    }
    if (!isSetup && from && from !== current) {
      const tr = { from, to: current, route,
        persistent, atInput: result.inputsCompleted };
      result.transitions.push(tr);
      const key = from + '->' + current + ' (' + route + ')';
      result.transitionCounts[key] =
        (result.transitionCounts[key] || 0) + 1;
    }
    runIdle(2500000, 200000);
    if (!isSetup) {
      recordHeapSwitch(from, current, route, persistent,
        heapBefore, heapStats());
    }
  }

  // After an action, an exited app either left a launch request
  // or returns to the Launcher, as in the page frame loop.
  function processExited(route, atInput) {
    let guard = 0;
    while (palm.appExited && !heapExhaustion && guard++ < 5) {
      // SysReset ($A08C, ToDo 243): the app requested a soft
      // reset (BGammon after its insufficient-memory alert).
      // That is a normal termination of the visit, not an
      // abnormal exit: reboot to the Launcher with resident
      // state dropped, as on hardware.
      if (palm.resetRequested) {
        result.sysResets++;
        result.normalExits.push({
          atInput, app: current, exitCode: 0, reason: 'sys-reset',
          notice: 'SysReset',
        });
        result.normalExitCounts['sys-reset'] =
          (result.normalExitCounts['sys-reset'] || 0) + 1;
        startApp(byLabel.get('Launcher'), route, null,
          { dropResident: true });
        rearmResidentAfterReset();
        continue;
      }
      const req = palm.launchRequest;
      const exitCode = palm.exitCode;
      let target = null;
      if (req) {
        target = APPS.find(a => a.typeNum === (req.type >>> 0) &&
          a.creatorNum === (req.creator >>> 0)) ||
          APPS.find(a => a.creatorNum === (req.creator >>> 0)) ||
          null;
      }
      if (!target) target = byLabel.get('Launcher');
      // Delayed appStop (ToDo 274, Yahdice): the stop request was
      // queued while the app blocked in SysTaskDelay, so the exit
      // lands during a later ordinary input. ToDo 316 hardening:
      // that alone no longer makes the exit normal -- it masked
      // ListPro's garbage exit codes 151/63 (nested FrmDoDialog
      // handler resumed out of order) as 'delayed-app-stop'. A
      // delayed exit is normal only with exit code 0 or a
      // displayed notice that classifies as the app's own normal
      // refusal (licence No -> 1 and friends); any other non-zero
      // code is recorded abnormal below even with a pending stop.
      const delayedStop = pendingStop &&
        pendingStop.app === current && route === 'in-app'
        ? pendingStop : null;
      pendingStop = null;
      // Notice text the app displayed during this visit, for the
      // normal-exit classification (by displayed text, not app
      // name; user instruction 2026-12-11).
      const noticeLines = [];
      if (palm.alert) {
        if (palm.alert.title) noticeLines.push(palm.alert.title);
        noticeLines.push(...(palm.alert.lines || []));
      }
      if (palm.activeForm && palm.activeForm.objects) {
        for (const o of palm.activeForm.objects) {
          if (o.text) noticeLines.push(o.text);
          if (o.label) noticeLines.push(o.label);
        }
      }
      noticeLines.push(...drawnTexts);
      const noticeText = noticeLines.join('\n');
      if (delayedStop && !req &&
          classifyDelayedStop(noticeText, exitCode)) {
        result.normalExits.push({
          atInput, app: current, exitCode,
          reason: 'delayed-app-stop',
          notice: 'stop requested at input ' +
            delayedStop.atInput + ' via ' + delayedStop.route,
        });
        result.normalExitCounts['delayed-app-stop'] =
          (result.normalExitCounts['delayed-app-stop'] || 0) + 1;
      } else
      // An exit that leaves a launch request is the app handing off
      // to another app (Insider's Open button launches the selected
      // application and returns 1), not an abnormal termination
      // (ToDo 198: all 153 Insider exits carried cmd 0 to a PIM app).
      if (exitCode && !req && route === 'in-app') {
        const reason = classifyNormalExit(noticeText, exitCode);
        if (reason) {
          const notice = [...new Set(noticeLines
            .filter(l => classifyNormalExit(l, exitCode) === reason))]
            .join(' / ').slice(0, 200);
          result.normalExits.push({
            atInput, app: current, exitCode, reason, notice,
          });
          result.normalExitCounts[reason] =
            (result.normalExitCounts[reason] || 0) + 1;
        } else {
          result.abnormalExits.push({
            atInput, app: current, exitCode,
            launchRequest: req ? { cmd: req.cmd } : null,
            // ToDo 629: keep the displayed notice so an
            // unclassified exit can be classified from the
            // result file alone (395's HyperDia/Greeting
            // exits carried no text).
            notice: noticeText.slice(0, 400),
            transitions: recentTransitions(),
          });
        }
      }
      startApp(target, route, req);
    }
  }

  function gridNames() {
    const count = cpu.r16(0x530A0);
    const names = [];
    for (let i = 0; i < count && i < 200; i++) {
      let t = '';
      for (let j = 0; j < 32; j++) {
        const c = cpu.r8(0x54000 + i * 44 + 12 + j);
        if (!c) break;
        t += String.fromCharCode(c);
      }
      names.push(t);
    }
    return names;
  }
  function gridTap(index) {
    const col = index % 3;
    const row = Math.floor(index / 3);
    // Scroll the grid so the target row is visible (4 rows shown):
    // drag up/down in the grid area until topRow fits.
    for (let guard = 0; guard < 40; guard++) {
      const top = cpu.r16(0x530A8);
      if (row >= top && row < top + 4) break;
      const up = row >= top + 4;
      setPen(80, up ? 130 : 40, true); run(30000);
      setPen(80, up ? 60 : 110, true); run(30000);
      setPen(80, up ? 60 : 110, false); runIdle(300000, 30000);
    }
    const top = cpu.r16(0x530A8);
    tap(col * 53 + 26, 20 + (row - top) * 35 + 17, 700000);
  }
  function pressHome(atInput) {
    noteStopRequest('HOME', atInput);
    cpu.mem[BTN] = 1;
    runIdle(700000, 60000);
    cpu.mem[BTN] = 0;
    runIdle(700000, 60000);
    processExited('HOME', atInput);
  }
  function goLauncher(atInput) {
    if (current !== 'Launcher') pressHome(atInput);
    if (current !== 'Launcher') {
      // HOME was intercepted (modal etc.); host-level switch so
      // the monkey keeps moving, recorded as its own route.
      startApp(byLabel.get('Launcher'), 'host-fallback');
    }
  }
  // ToDo 596: DA-on means DA Launcher's own registrations, not
  // any app's. Other apps (LaunchNotify) register/unregister
  // legitimately; counting every registration made the resident
  // check flag their self-unregistration as corruption
  // (internal 374-376: 2 resident issues, final regs intact).
  function daRegs() {
    return (palm.notifyRegs || []).filter(r =>
      /DALauncher|DA Launcher/.test(r.dbName || ''));
  }
  function ensureDaOn(atInput) {
    if (daRegs().length > 0) {
      daExpectedOn = true;
      return true;
    }
    result.da.ensureOn++;
    goLauncher(atInput);
    const names = gridNames();
    let idx = names.findIndex(n => /DALauncher|DA Launcher/.test(n));
    if (idx >= 0) {
      gridTap(idx);
      processExited('launcher-grid', atInput);
    }
    if (current !== 'DALauncher') {
      startApp(byLabel.get('DALauncher'), 'host-fallback');
    }
    const running = palm.activeForm &&
      palm.activeForm.objects.find(o => o.id === 1201);
    if (running) {
      tap(running.bounds.x + (running.bounds.w >> 1),
        running.bounds.y + (running.bounds.h >> 1), 700000);
    }
    daExpectedOn = daRegs().length > 0;
    if (!daExpectedOn) {
      result.da.blocked['ensure-on-failed'] =
        (result.da.blocked['ensure-on-failed'] || 0) + 1;
      return false;
    }
    // Leave DA Launcher for a PIM app via its hard key, the way a
    // user would, so the DA opens over another app.
    const [label, chr] = pick(PIM_KEYS);
    noteStopRequest('pim-hard-key', atInput);
    palm.setKeyState(chr, true);
    runIdle(700000, 60000);
    palm.setKeyState(chr, false);
    runIdle(700000, 60000);
    processExited('pim-hard-key', atInput);
    if (current === 'DALauncher') startApp(byLabel.get(label),
      'host-fallback');
    return true;
  }

  function daAction(atInput) {
    result.da.attempts++;
    if (!ensureDaOn(atInput)) return { type: 'da', ok: false };
    if (current === 'Launcher' || current === 'DALauncher') {
      // Open the DA over a PIM app, as in normal use; the
      // Launcher's own command-bar button would take the
      // rightmost slot the DA Launcher icon normally occupies.
      const [, chr] = pick(PIM_KEYS);
      noteStopRequest('pim-hard-key', atInput);
    palm.setKeyState(chr, true);
      runIdle(800000, 60000);
      palm.setKeyState(chr, false);
      runIdle(800000, 60000);
      processExited('pim-hard-key', atInput);
    }
    if (palm.doDialog || palm.alert || palm.menuUI) {
      result.da.blocked['modal-up'] =
        (result.da.blocked['modal-up'] || 0) + 1;
      return { type: 'da', ok: false, blocked: 'modal-up' };
    }
    if (!palm.cmdBar || !palm.cmdBar.displayed) {
      palm.pressCommandButton();
      runIdle(900000, 60000);
    }
    tap(150, 152, 900000); // DA Launcher button, rightmost slot
    const listForm = palm.activeForm;
    const lst = listForm && listForm.objects.find(o => o.items);
    if (!listForm || listForm.id !== 9900 || !lst) {
      result.da.blocked['list-not-opened'] =
        (result.da.blocked['list-not-opened'] || 0) + 1;
      return { type: 'da', ok: false, form: formId() };
    }
    result.da.listOpened++;
    const wanted = pick(DA_NAMES);
    let row = lst.items.indexOf(wanted);
    if (row < 0) row = Math.floor(rng() * lst.items.length);
    const name = lst.items[row];
    tap(lst.bounds.x + 27, lst.bounds.y + row * 11 + 5, 900000);
    const opened = !!palm.doDialog ||
      formId() === 9950 || formId() === 9000;
    if (!opened) {
      result.da.blocked['da-not-opened'] =
        (result.da.blocked['da-not-opened'] || 0) + 1;
      return { type: 'da', ok: false, name, form: formId() };
    }
    result.da.launched++;
    result.da.byName[name] = (result.da.byName[name] || 0) + 1;
    // ToDo 657: SimpleClock DA (form 9950) is not a FrmDoDialog
    // modal in Parm's state (doDialog stays null), so judging
    // "closed" by doDialog alone reported it closed while its
    // form was still up; the next host switch then discarded
    // the parked outgoing handler (HitoNuri exit save). The DA
    // is open while either modal state or a DA form is up.
    const daOpen = () => !!palm.doDialog ||
      formId() === 9950 || formId() === 9000;
    // A couple of random inputs inside the DA, then close it.
    for (let k = 0; k < 2; k++) {
      if (rng() < 0.5) {
        tap(Math.floor(rng() * 160), Math.floor(rng() * 160), 400000);
      } else {
        palm.queueKey(KEY_CHARS.charCodeAt(
          Math.floor(rng() * KEY_CHARS.length)));
        run(60000);
      }
      if (!daOpen()) break;
    }
    dismissHelp();
    let closed = !daOpen();
    if (!closed && palm.activeForm) {
      const ok = palm.activeForm.objects.find(o =>
        o.text === 'OK' && o.bounds);
      if (ok) {
        tap(ok.bounds.x + (ok.bounds.w >> 1),
          ok.bounds.y + (ok.bounds.h >> 1), 900000);
      }
      closed = !daOpen();
    }
    if (closed) result.da.closed++;
    else {
      result.da.blocked['da-not-closed'] =
        (result.da.blocked['da-not-closed'] || 0) + 1;
    }
    processExited('in-app', atInput);
    return { type: 'da', ok: true, name, closed };
  }

  function switchAction(atInput) {
    if (FOCUS.length && rng() < 0.85) {
      const app = pick(FOCUS);
      // Mostly host-switch straight to the focus app (still the
      // resetAppSession path): HOME+grid scrolling through 60+
      // apps dominated wall-clock in the smoke run. The grid
      // route keeps a share for route coverage.
      if (rng() < 0.85) {
        startApp(app, 'focus-host');
        processExited('focus-host', atInput);
        return { type: 'switch', route: 'focus-host',
          target: app.label };
      }
      if (current !== 'Launcher') pressHome(atInput);
      if (current === 'Launcher') {
        const idx = gridNames().indexOf(app.name);
        if (idx >= 0) {
          gridTap(idx);
          processExited('launcher-grid', atInput);
          return { type: 'switch', route: 'launcher-grid-focus',
            target: app.label };
        }
      }
      startApp(app, 'focus-host');
      processExited('focus-host', atInput);
      return { type: 'switch', route: 'focus-host',
        target: app.label };
    }
    const r = rng();
    if (r < 0.45) {
      const [label, chr] = pick(PIM_KEYS);
      noteStopRequest('pim-hard-key', atInput);
    palm.setKeyState(chr, true);
      runIdle(800000, 60000);
      palm.setKeyState(chr, false);
      runIdle(800000, 60000);
      processExited('pim-hard-key', atInput);
      return { type: 'switch', route: 'pim-hard-key', target: label };
    }
    if (r < 0.70 && current !== 'Launcher') {
      pressHome(atInput);
      return { type: 'switch', route: 'HOME' };
    }
    // Launcher grid: go HOME first unless already there.
    if (current !== 'Launcher') pressHome(atInput);
    if (current !== 'Launcher') {
      return { type: 'switch', route: 'launcher-grid',
        blocked: 'not-in-launcher' };
    }
    const names = gridNames();
    if (!names.length) {
      return { type: 'switch', route: 'launcher-grid',
        blocked: 'empty-grid' };
    }
    const idx = Math.floor(rng() * names.length);
    gridTap(idx);
    processExited('launcher-grid', atInput);
    return { type: 'switch', route: 'launcher-grid',
      cell: names[idx] };
  }

  function inAppAction() {
    const r = rng();
    if (r < 0.60) {
      let x, y, aimed = false;
      if (rng() < 0.30) {
        const targets = [];
        if (palm.alert && palm.alert.buttons) {
          for (const b of palm.alert.buttons) targets.push(b);
        }
        if (palm.activeForm && palm.activeForm.objects) {
          for (const o of palm.activeForm.objects) {
            if (o.bounds && o.bounds.w > 0 && o.bounds.h > 0) {
              targets.push(o.bounds);
            }
          }
        }
        if (targets.length) {
          const b = pick(targets);
          x = Math.min(159, Math.max(0,
            b.x + Math.floor(rng() * b.w)));
          y = Math.min(159, Math.max(0,
            b.y + Math.floor(rng() * b.h)));
          aimed = true;
        }
      }
      if (!aimed) {
        x = Math.floor(rng() * 160);
        y = Math.floor(rng() * 160);
      }
      tap(x, y, 450000);
      return { type: 'tap', x, y, aimed };
    }
    if (r < 0.85) {
      let chr;
      if (rng() < 0.85) {
        chr = KEY_CHARS.charCodeAt(
          Math.floor(rng() * KEY_CHARS.length));
      } else chr = pick(KEY_SPECIALS);
      palm.queueKey(chr);
      run(90000);
      return { type: 'key', chr };
    }
    if (r < 0.95) {
      const x1 = Math.floor(rng() * 160);
      const y1 = Math.floor(rng() * 160);
      const x2 = Math.floor(rng() * 160);
      const y2 = Math.floor(rng() * 160);
      setPen(x1, y1, true); run(30000);
      for (let s = 1; s <= 3; s++) {
        setPen(Math.round(x1 + (x2 - x1) * s / 4),
          Math.round(y1 + (y2 - y1) * s / 4), true);
        run(15000);
      }
      setPen(x2, y2, false); runIdle(300000, 30000);
      return { type: 'drag', x1, y1, x2, y2 };
    }
    const x = Math.floor(rng() * 160);
    const y = Math.floor(rng() * 160);
    setPen(x, y, true); run(250000);
    setPen(x, y, false); runIdle(300000, 30000);
    return { type: 'longpress', x, y };
  }

  // ToDo 619: record each resident issue once when it first
  // appears, not at every 100-input check. A single loss that
  // persists (internal 393: feature sentinel after sys-reset)
  // was counted 1,631 times, burying the actual event count.
  const residentIssueActive = new Set();
  function residentCheck(atInput) {
    const issues = [];
    if (palm.features.get(SENTINEL_KEY) !== SENTINEL_VALUE) {
      issues.push('feature sentinel lost');
    }
    if (daExpectedOn && current !== 'DALauncher' &&
        daRegs().length === 0) {
      issues.push('notification registrations lost');
    }
    if (palm.clipboard && !(palm.clipboard instanceof Map)) {
      issues.push('clipboard is not a Map');
    }
    const seen = new Set();
    for (const d of palm.databases) {
      const id = d.name + '/' + d.type + '/' + d.creator;
      if (seen.has(id)) issues.push('duplicate database ' + id);
      seen.add(id);
      if (d.openCount < 0) issues.push('negative openCount ' + id);
    }
    for (const issue of issues) {
      if (residentIssueActive.has(issue)) continue;
      residentIssueActive.add(issue);
      result.residentIssues.push({
        atInput, app: current, issue,
        transitions: recentTransitions(),
      });
    }
    for (const issue of [...residentIssueActive]) {
      if (!issues.includes(issue)) residentIssueActive.delete(issue);
    }
  }

  // ToDo 619: a soft reset (SysReset) drops resident state by
  // design (ToDo 243) -- feature table, notification
  // registrations and clipboard do not survive a reboot on
  // hardware either. The harness sentinel/DA expectation must
  // therefore be re-armed after the reboot, exactly as at
  // setup; without this, every later residentCheck reported
  // 'feature sentinel lost' (internal 393: 1,631 records from
  // the first Crash Soft Reset at chunk0 shard3 input 5,399,
  // plus 2 'notification registrations lost'). ToDo 614's new
  // halt-without-appExited sys-reset path is what first
  // exercised this: in 391 the same reset went through
  // halt-recovery without dropping resident state.
  function rearmResidentAfterReset() {
    palm.features.set(SENTINEL_KEY, SENTINEL_VALUE);
    if (!palm.clipboard) palm.clipboard = new Map();
    palm.clipboard.set(0, Array.from('MONKEY').map(c => c.charCodeAt(0)));
    // DA Launcher is OFF after a reboot until switched on
    // again; do not expect its registrations.
    daExpectedOn = false;
    residentIssueActive.clear();
  }

  // ToDo 313: PIM database setup. PIM-replacement apps assume
  // the four basic PIM databases already exist, so at the
  // start of every fresh shard launch Address2, Date2, Todo2
  // and Memo2, let each reach its main form/event wait, exit
  // via the normal HOME/appStop path, and verify the database
  // it creates. Setup launches/errors are recorded only in
  // result.setupPim (never target visits/inputs/problem
  // counts). A database that already exists (accumulated
  // state carried into this environment) is left untouched:
  // its app is not relaunched, so existing PIM data is never
  // wiped or altered by setup.
  const PIM_SETUP = [
    ['Address2', 'AddressDB'],
    ['Date2', 'DatebookDB'],
    ['Todo2', 'ToDoDB'],
    ['Memo2', 'MemoDB'],
  ];
  const dbExists = (name) =>
    !!(palm && palm.databases.some(d => d.name === name));
  function drainSetupErrors(rec) {
    for (let i = lastTrapLen; i < palm.trapLog.length; i++) {
      const t = palm.trapLog[i];
      rec.unimplementedTraps.push(
        '$' + t.trap.toString(16).toUpperCase() + ' ' +
        (t.name || trapName(t.trap)));
    }
    lastTrapLen = palm.trapLog.length;
    for (const { e } of pendingErrors) {
      if (e.kind === 'trap') continue;
      rec.errors.push(e.kind + ': ' + e.detail);
    }
    pendingErrors = [];
  }
  result.setupPim = { apps: [], databases: {}, ok: false };
  for (const [label, dbName] of PIM_SETUP) {
    const rec = {
      app: label, db: dbName,
      existedBefore: dbExists(dbName),
      launched: false, form: null, exitedCleanly: false,
      dbExistsAfter: false, errors: [], unimplementedTraps: [],
    };
    if (!rec.existedBefore) {
      rec.launched = true;
      startApp(byLabel.get(label), 'setup-pim', null,
        { setup: true });
      rec.form = formId();
      // Normal HOME/appStop exit, as a user leaving the app.
      cpu.mem[BTN] = 1;
      runIdle(700000, 60000);
      cpu.mem[BTN] = 0;
      if (!palm.appExited) runIdle(700000, 60000);
      rec.exitedCleanly = !!palm.appExited && !cpu.error;
      rec.exitCode = palm.exitCode;
      drainSetupErrors(rec);
    }
    rec.dbExistsAfter = dbExists(dbName);
    result.setupPim.databases[dbName] = rec.dbExistsAfter;
    result.setupPim.apps.push(rec);
  }
  result.setupPim.ok =
    PIM_SETUP.every(([, dbName]) =>
      result.setupPim.databases[dbName]);

  // Setup: DA Launcher ON, resident sentinel, then Memo2.
  startApp(byLabel.get('DALauncher'), 'setup', null,
    { setup: true });
  const running = palm.activeForm &&
    palm.activeForm.objects.find(o => o.id === 1201);
  if (running) {
    tap(running.bounds.x + (running.bounds.w >> 1),
      running.bounds.y + (running.bounds.h >> 1), 900000);
  }
  daExpectedOn = daRegs().length > 0;
  palm.features.set(SENTINEL_KEY, SENTINEL_VALUE);
  if (!palm.clipboard) palm.clipboard = new Map();
  palm.clipboard.set(0, Array.from('MONKEY').map(c => c.charCodeAt(0)));
  startApp(byLabel.get('Memo2'), 'setup', null, { setup: true });
  const setupRec = { errors: [], unimplementedTraps: [] };
  drainSetupErrors(setupRec);
  result.setup = {
    daOn: daExpectedOn,
    notifyRegs: (palm.notifyRegs || []).length,
    form: formId(),
    errors: setupRec.errors,
    unimplementedTraps: setupRec.unimplementedTraps,
    pimDatabases: result.setupPim.databases,
    pimSetupOk: result.setupPim.ok,
  };

  let noEvtStreak = 0;
  let lastTransitionAt = 0;
  let lastTransitionCount = 0;
  let hangRecorded = false;
  for (let i = 0; i < inputs && !result.termination; i++) {
    evtReturns = 0;
    const appBefore = current;
    const r = rng();
    let action;
    if (FOCUS.length) {
      if (r < 0.80) action = inAppAction();
      else if (r < 0.95) action = switchAction(i);
      else action = daAction(i);
    } else if (r < 0.55) action = inAppAction();
    else if (r < 0.80) action = switchAction(i);
    else action = daAction(i);
    if (action.type === 'tap' || action.type === 'key' ||
        action.type === 'drag' || action.type === 'longpress') {
      processExited('in-app', i);
    }
    // A random visit to DA Launcher may have toggled it OFF;
    // that is user behaviour, not resident corruption.
    if (current === 'DALauncher' && daRegs().length === 0) {
      daExpectedOn = false;
    }
    result.actions[action.type] =
      (result.actions[action.type] || 0) + 1;
    result.actionStream.push(
      Object.assign({ i, app: appBefore }, action));
    result.inputsCompleted = i + 1;
    collect(i);
    if (result.termination) break;
    if (cpu.error) {
      result.cpuFaults.push({
        atInput: i, app: current, message: String(cpu.error),
        transitions: recentTransitions(),
      });
      cpu.error = null;
      startApp(byLabel.get('Launcher'), 'fault-recovery');
      collect(i);
    } else if (cpu.halted && !palm.appExited && palm.resetRequested) {
      // ToDo 614: SysReset halts without appExited (Crash's
      // Soft Reset menu); that is a normal sys-reset, not a halt.
      result.sysResets++;
      result.normalExits.push({
        atInput: i, app: current, exitCode: 0, reason: 'sys-reset',
        notice: 'SysReset',
      });
      result.normalExitCounts['sys-reset'] =
        (result.normalExitCounts['sys-reset'] || 0) + 1;
      startApp(byLabel.get('Launcher'), 'sys-reset', null,
        { dropResident: true });
      rearmResidentAfterReset();
      collect(i);
    } else if (cpu.halted && !palm.appExited) {
      result.halts.push({
        atInput: i, app: current,
        reason: palm.fatalStop ? 'fatal-alert' : 'halt',
        fatalStop: palm.fatalStop || null,
        transitions: recentTransitions(),
      });
      startApp(byLabel.get('Launcher'), 'halt-recovery');
      collect(i);
    }
    if (result.termination) break;
    if (action.type === 'switch' || action.type === 'da') {
      noEvtStreak = 0;
      hangRecorded = false;
    } else if (!cpu.suspended && evtReturns === 0 &&
        !palm.appExited && !cpu.error) {
      noEvtStreak++;
      if (noEvtStreak >= 20 && !hangRecorded) {
        hangRecorded = true;
        result.suspectedHangs.push({
          atInput: i, app: current, streakStart: i - 19,
          transitions: recentTransitions(),
        });
      }
    } else {
      noEvtStreak = 0;
      hangRecorded = false;
    }
    // Escape hatch (2026-12-10, --all-apps): some test apps
    // (MinTest) never exit on HOME/switch, so a shard would burn
    // its whole input budget in one app. After 2000 inputs with
    // no transition, host-switch to a random appl app; recorded
    // as route 'stuck-escape' in transitions.
    if (result.transitions.length !== lastTransitionCount) {
      lastTransitionCount = result.transitions.length;
      lastTransitionAt = i;
    } else if (i - lastTransitionAt >= 2000) {
      const appl = FOCUS.length ? FOCUS
        : APPS.filter(a => a.type === 'appl');
      startApp(pick(appl), 'stuck-escape');
      processExited('stuck-escape', i);
      lastTransitionCount = result.transitions.length;
      lastTransitionAt = i;
    }
    if ((i + 1) % 100 === 0) {
      residentCheck(i);
      console.log('  ' + (i + 1) + '/' + inputs + ' app=' + current +
        ' form=' + formId() +
        ' transitions=' + result.transitions.length +
        ' da=' + result.da.launched + '/' + result.da.attempts +
        // ToDo 631: name the traps in the progress log too, so a
        // shard stopped by the time cap still identifies them
        // without its results JSON (internal 396 chunk11 traps=1
        // could not be identified from the log alone).
        ' traps=' + Object.keys(result.unimplementedTraps).length +
        (Object.keys(result.unimplementedTraps).length
          ? '[' + Object.values(result.unimplementedTraps)
              .map(t => t.trap + '@' + t.firstApp + '#' + t.firstInput)
              .join(',') + ']'
          : '') +
        ' appErrs=' + Object.keys(result.appErrors).length);
    }
  }
  residentCheck(Math.max(-1, result.inputsCompleted - 1));
  collect(Math.max(-1, result.inputsCompleted - 1));
  result.finalApp = current;
  result.finalForm = formId();
  result.heap.final = heapStats();
  result.finalResident = {
    notifyRegs: (palm.notifyRegs || []).length,
    daExpectedOn,
    sentinelOk: palm.features.get(SENTINEL_KEY) === SENTINEL_VALUE,
    clipboardFormats: palm.clipboard ? palm.clipboard.size : 0,
  };
  for (const d of palm.databases) {
    result.databases[d.name] = {
      records: d.records ? d.records.length : null,
      deleted: d.records
        ? d.records.filter(x => x.attr & 0x80).length : null,
      openCount: d.openCount,
    };
  }
  result.clean = result.cpuFaults.length === 0 &&
    result.halts.length === 0 &&
    result.suspectedHangs.length === 0 &&
    result.abnormalExits.length === 0 &&
    Object.keys(result.unimplementedTraps).length === 0 &&
    Object.keys(result.appErrors).length === 0 &&
    Object.keys(result.otherErrors).length === 0 &&
    result.residentIssues.length === 0 &&
    !result.termination &&
    result.inputsCompleted === inputs;
  result.finishedAt = new Date().toISOString();
  fs.writeFileSync(out, JSON.stringify(result, null, 1));
  console.log('monkey-multi-app: ' + result.inputsCompleted + '/' +
    inputs + ' inputs, transitions=' + result.transitions.length +
    ', DA launched=' + result.da.launched + '/' +
    result.da.attempts + ', heapFreeAfter min=' +
    result.heap.minFreeAfter + ' last=' + result.heap.lastAfterFree +
    (result.termination
      ? ', terminated=' + result.termination.reason +
        ' atInput=' + result.termination.atInput +
        ' heapFree=' + result.termination.heapFree
      : '') +
    ', clean=' + result.clean);
  console.log('results: ' + out);
}

main();
