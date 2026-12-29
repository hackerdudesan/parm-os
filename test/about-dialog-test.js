'use strict';
// ToDo 599-3: Japanese mode now shows Japanese OS strings; expectations
// below are the exact Shift_JIS byte strings for that display.
/*
 * §4-49: AbtShowAbout picked the wrong database (user report
 * 2026-11-27). The trap searched os.databases by creator only, and
 * every PIM app shares its creator with its data DB ('date' /
 * 'DatebookDB', 'memo' / 'MemoDB', ...). When the data DB came first
 * in the list -- the order a phone with persisted databases loads in
 * -- the About box showed the data DB's name as its title
 * ("DatebookDB") and an empty body (a data DB has no 'tver'). The
 * trap now prefers the application database (type 'appl') with the
 * creator. This test forces the phone's ordering and checks the box.
 */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { virtualRun } = require('./vclock.js');
const { launchApp } = require('../prcloader.js');
const PEN = 0xFF0000;
const D = __dirname + '/../bundleApp/';
let fails = 0;
function check(name, cond, extra) { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : '')); if (!cond) fails++; }

function boot(file, systemBytes) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.evtRateLimit = false;
  launchApp(cpu, palm, fs.readFileSync(D + file), { systemBytes });
  const vrun0 = virtualRun(cpu, palm);
  const vrun = (n) => { try { vrun0(n); } catch (e) { s.fault = e; } };
  const s = { cpu, palm, fault: null,
    run: vrun,
    tap(x, y, s2 = 200000) { cpu.mem[PEN] = 1; cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y); this.run(s2); cpu.mem[PEN] = 0; this.run(s2); },
    menuGo(itemText) {
      const bar = palm._currentMenu();
      let pdIdx = -1, j = -1;
      bar.bar.pulldowns.forEach((pd, i) => { const k = pd.items.findIndex(it => it.text.replace(/\x85$/,'') === itemText); if (k >= 0) { pdIdx = i; j = k; } });
      palm.pressMenuButton(); this.run(200000);
      const ui = palm.menuUI, t = ui.titleXs[pdIdx];
      // §4-397 (ToDo 282): the new Memo2 has a single pulldown
      // (Options), which the menu button opens already; tapping its
      // title again would close the menu. Only tap the title when a
      // different pulldown is the open one.
      if (ui.open !== pdIdx) this.tap(t.x + (t.w >> 1), 5);
      this.tap(ui.pull.x + 12, ui.pull.y + 1 + j * 11 + 5);
      this.run(300000);
    },
  };
  s.run(25000000);
  return s;
}
const systemBytes = fs.readFileSync(D + 'System.prc');

function aboutCase(file, dataDbName, aboutItem, wantTitle) {
  const s = boot(file, systemBytes);
  // Force the phone's ordering: the data DB ahead of the app DB.
  const i = s.palm.databases.findIndex(d => d.name === dataDbName);
  check(wantTitle + ': data DB present and movable to front', i > 0, 'idx=' + i);
  if (i > 0) { const [db] = s.palm.databases.splice(i, 1); s.palm.databases.unshift(db); }
  s.menuGo(aboutItem);
  const a = s.palm.alert;
  check(wantTitle + ': About alert is up', !!a && a.id === -2, a ? 'id=' + a.id : 'no alert');
  if (a) {
    check(wantTitle + ': title is the app name, not the data DB', a.title === wantTitle, JSON.stringify(a.title));
    check(wantTitle + ': body shows the version', JSON.stringify(a.lines) === JSON.stringify(['\x83o\x81[\x83W\x83\x87\x83\x93' + ' 1.0']), JSON.stringify(a.lines));
    check(wantTitle + ': OK button present', a.buttons.length === 1 && a.buttons[0].label === 'OK', JSON.stringify(a.buttons));
    const b = a.buttons[0];
    s.tap(b.x + (b.w >> 1), b.y + (b.h >> 1), 300000); s.run(300000);
    check(wantTitle + ': OK dismisses the box', !s.palm.alert);
  }
  check(wantTitle + ': no errors', s.palm.errorLog.length === 0 && !s.fault, JSON.stringify(s.palm.errorLog));
}

// §4-87: the replacement apps name their menu items after themselves
// ("About DateB2" / "About Memo2"). §4-425 (ToDo 322, user
// instruction 「表示はすべてDate2,ToDo2等」): AbtShowAbout titles
// the box with the tAIN display name ("Date2" / "Memo2"), while the
// database names stay Datebook/MemoPad; the §4-49 invariant
// (title = app name, body = the app's own version string, one OK
// button) is unchanged. At v120 (§4-122, ToDo 70) the bundled
// Datebook2 was swapped for the user's rebuild, whose About item
// read "About DateBook2" (its tver was "3.5"). §4-397 (ToDo 282):
// the bundled PIM set was swapped again for the user's 2026-12-19
// uploads; the Date2 About item now reads "About Date2" and all
// four apps' tver is "1.0" (measured from the .prc resources).
aboutCase('Datebook.prc', 'DatebookDB', 'About Date2', 'Date2');
aboutCase('MemoPad.prc', 'MemoDB', 'About Memo2', 'Memo2');

console.log(fails === 0 ? 'ABOUT DIALOG ALL PASS' : ('ABOUT DIALOG FAILURES: ' + fails));
process.exit(fails === 0 ? 0 : 1);
