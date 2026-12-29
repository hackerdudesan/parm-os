'use strict';
// ToDo 599-3: Japanese mode now shows Japanese OS strings; expectations
// below are the exact Shift_JIS byte strings for that display.
/* Audit batch ToDos 361-370 + 467 (internal 322).
 *
 * 361 clipboard/field editing unified through _fldEditReplace
 *     (maxChars, Undo snapshot, editable check, fldChanged /
 *     height notifications, caret visibility on every route:
 *     key input, system edit menu, FldCopy/Cut/Paste/Undo/
 *     Insert/Delete traps, Phone Lookup paste) and clipboard
 *     ownership (ClipboardCheckIfOwnedByForm was always false).
 * 362 Phone Lookup composite sort keys, lower_bound to the next
 *     candidate (no toLowerCase SJIS destruction), and the
 *     TxtWordBounds class rule shared with word extraction.
 * 363 alert / TxtParamString substitution is single-pass: an
 *     inserted "^2" or "$&" stays literal.
 * 364 newline entry normalization: field insert/paste CR/CRLF
 *     -> LF, alert/help paragraphs accept CR, labels accept
 *     CR/LF/CRLF. WinDrawChars is untouched.
 * 365 date/time Prefs follow: SelectDay week start, SelectTime
 *     24h, and the timeFormat byte is the SDK TimeFormatType
 *     enum (factory 1 = tfColonAMPM) with saved-image migration
 *     from Parm's old private numbering.
 * 366 CategoryCreateList honors showUneditables /
 *     numUneditableCategories / currentCategory; CategorySetName
 *     on an empty slot assigns a fresh uniqueID; one label
 *     reader.
 * 367 slider draw/pen inverse pair with grab offset and signed
 *     values; FrmHelp scrollbar shares the geometry and keeps
 *     the grab offset.
 * 368 repeater arms from _ctlHandleEvent penDown (synthetic pen
 *     and FrmDoDialog paths repeat), double-arm guard, form
 *     mismatch disarms.
 * 369 database chunks materialize at their actual length
 *     (logical req), not padded to 4 (or 1).
 * 370 Dm database info round-trips: version (0 stays 0),
 *     crDate/modDate/bckUpDate/modNum and sortInfo through
 *     parser -> registration -> snapshot -> image export.
 * 467 UIColorGetTableEntryIndex/RGB resolve at the screen
 *     depth (was hardcoded 8bpp): at depth 1 the fill and
 *     foreground both came back as nonzero "black" indices, so
 *     AsciiChart's table text painted in its background color.
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const { parseDbImage } = require('../prcloader.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const SP = 0x2F0000;
let ptrSeq = 0x2E0000;
function makeOs(depth) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  palm.install();
  palm._setScreenMode(depth || 8, (depth || 8) > 1);
  palm.drawTarget = palm._screenTarget();
  const form = {
    id: 1000, ptr: ptrSeq += 0x1000,
    bounds: { x: 0, y: 0, w: 160, h: 160 },
    objects: [], drawn: true, modal: false,
  };
  palm.forms.set('batch-' + form.ptr, form);
  palm.formsByPtr.set(form.ptr, form);
  palm.activeForm = form;
  if (!palm.objByPtr) palm.objByPtr = new Map();
  const call = (trap, setup) => {
    cpu.a[7] = SP;
    for (let i = 0; i < 256; i++) cpu.w8(SP + i, 0);
    if (setup) setup();
    palm.traps[trap](palm);
    return cpu.d[0];
  };
  const addObj = (o) => {
    o.ptr = ptrSeq += 0x100;
    o.form = form;
    if (o.attr === undefined) o.attr = 0x8000;
    if (o.hidden === undefined) o.hidden = false;
    form.objects.push(o);
    palm.objByPtr.set(o.ptr, o);
    return o;
  };
  const writeStr = (addr, s) => {
    for (let i = 0; i < s.length; i++) cpu.w8(addr + i, s.charCodeAt(i) & 0xFF);
    cpu.w8(addr + s.length, 0);
    return addr;
  };
  return { cpu, palm, form, call, addObj, writeStr };
}
function makeField(ctx, text, opts) {
  const o = ctx.addObj(Object.assign({
    type: 0, id: 1001, bounds: { x: 5, y: 20, w: 140, h: 33 },
    attr: 0xE440, font: 0, maxChars: 0, fieldText: text,
    selFirst: 0, selLast: 0, insPt: 0,
  }, opts || {}));
  return o;
}

// ---- 361/364: field editing routes ----
{
  const ctx = makeOs();
  const { palm, form, call, writeStr } = ctx;
  const fld = makeField(ctx, 'Hello world', { maxChars: 8 });
  fld.selFirst = 6; fld.selLast = 11; fld.insPt = 11;
  // FldInsert replaces the selection and respects maxChars.
  writeStr(0x2D0000, 'there!!');
  call(0xA15D, () => {
    ctx.cpu.w32(SP, fld.ptr); ctx.cpu.w32(SP + 4, 0x2D0000);
    ctx.cpu.w16(SP + 8, 7);
  });
  check('361: FldInsert replaces selection, maxChars truncates',
    palm._fldText(fld) === 'Hello th', palm._fldText(fld));
  check('361: FldInsert posts fldChanged',
    palm.eventQueue.some(e => e[1] === 17 && ((e[8] << 8) | e[9]) === 1001));
  // FldUndo restores, bypassing maxChars.
  call(0xA15F, () => ctx.cpu.w32(SP, fld.ptr));
  check('361: FldUndo restores pre-insert text',
    palm._fldText(fld) === 'Hello world', palm._fldText(fld));
  // FldDelete with a reversed range deletes the ordered span.
  call(0xA15E, () => {
    ctx.cpu.w32(SP, fld.ptr); ctx.cpu.w16(SP + 4, 11); ctx.cpu.w16(SP + 6, 5);
  });
  check('361: FldDelete reversed range ordered',
    palm._fldText(fld) === 'Hello', palm._fldText(fld));
  // Paste normalizes CR/CRLF to LF (364) and snapshots Undo.
  palm._clipboardPutText(form, 'a\r\nb\rc');
  fld.insPt = 5; fld.selFirst = fld.selLast = 5; fld.maxChars = 0;
  call(0xA13C, () => ctx.cpu.w32(SP, fld.ptr));
  check('364: FldPaste CR/CRLF -> LF',
    palm._fldText(fld) === 'Helloa\nb\nc', JSON.stringify(palm._fldText(fld)));
  // Copy, then ClipboardCheckIfItemExist(format) answers (420).
  fld.selFirst = 0; fld.selLast = 5;
  call(0xA133, () => ctx.cpu.w32(SP, fld.ptr));
  const hasText = call(0xA10B, () => ctx.cpu.w16(SP, 0));
  check('420: ClipboardCheckIfItemExist text true', (hasText & 0xFF) !== 0);
  const hasInk = call(0xA10B, () => ctx.cpu.w16(SP, 0x0100));
  check('420: ClipboardCheckIfItemExist ink false', (hasInk & 0xFF) === 0);
  // Cut requires editable; copy does not.
  fld.attr &= ~0x2000; // clear editable (attr bit per _fldAttr)
  const before = palm._fldText(fld);
  call(0xA134, () => ctx.cpu.w32(SP, fld.ptr));
  check('361: FldCut on non-editable field is a no-op',
    palm._fldText(fld) === before, palm._fldText(fld));
}

// ---- 362: Phone Lookup keys / word bounds ----
{
  const { palm } = makeOs();
  const entries = [
    { display: 'Smith, Ann', phone: '1', sortKey: 'Smith\x01Ann\x01' },
    { display: 'Smith, Bob', phone: '2', sortKey: 'Smith\x01Bob\x01' },
    { display: 'Tanaka', phone: '3', sortKey: 'Tanaka\x01\x01' },
  ];
  const hit = { object: { bounds: { x: 0, y: 0, w: 100, h: 11 } },
    form: palm.activeForm };
  palm._showPhoneLookup(hit, 'Smith', [0, 5], entries);
  check('362: bare surname lower-bounds to first same-surname entry',
    palm.phoneLookup.sel === 0, 'sel=' + palm.phoneLookup.sel);
  palm._showPhoneLookup(hit, 'Smyth', [0, 5], entries);
  check('362: no prefix match goes to next candidate, not entry 0',
    palm.phoneLookup.sel === 2, 'sel=' + palm.phoneLookup.sel);
  palm.phoneLookup = null;
  const wb = palm._txtWordBounds('foo bar-baz', 5, 11);
  check('362: TxtWordBounds word class span',
    wb.start === 4 && wb.end === 7 && wb.isWord, JSON.stringify(wb));
  const wb2 = palm._txtWordBounds('foo bar', 3, 7);
  check('362: TxtWordBounds space class span',
    wb2.start === 3 && wb2.end === 4 && !wb2.isWord, JSON.stringify(wb2));
}

// ---- 363: single-pass substitution ----
{
  const { palm } = makeOs();
  check('363: inserted ^2 stays literal',
    palm._paramString('^1 ^2', ['^2', 'X'], 1) === '^2 X');
  check('363: $& stays literal',
    palm._paramString('^1', ['$&$\''], 1) === '$&$\'');
  check('363: TxtParamString base 0',
    palm._paramString('^0-^3', ['a', 'b', 'c', 'd'], 0) === 'a-d');
  check('364: alert CR paragraph split',
    palm._wrapText('one\rtwo\r\nthree', 150).length >= 3);
  check('364: label lines accept CR/LF/CRLF',
    palm._labelLines('a\rb\nc\r\nd').join('|') === 'a|b|c|d');
}

// ---- 365: time format enum / migration / SelectDay / SelectTime ----
{
  const { palm, call } = makeOs();
  // 599-19: AM/PM suffix is 2-byte in every language (SDK
  // timeStrLength budget); Japanese mode shows PM, not 午後.
  const cases = [[0, '1:00'], [1, '1:00 PM'], [2, '13:00'], [3, '1.00'],
    [4, '1.00 PM'], [5, '13.00'], [6, '1 PM'], [7, '13'], [8, '13,00']];
  for (const [fmt, want] of cases)
    check('365: TimeToAscii fmt ' + fmt + ' = ' + want,
      palm._timeToAscii(13, 0, fmt) === want, palm._timeToAscii(13, 0, fmt));
  check('365: factory timeFormat byte is tfColonAMPM (1)',
    palm.sysPrefsBytes()[6] === 1, 'b6=' + palm.sysPrefsBytes()[6]);
  // Saved-image migration: old private values 0..4 -> SDK.
  const oldMap = [2, 8, 5, 4, 1];
  for (let old = 0; old <= 4; old++) {
    const img = Array.from(palm.sysPrefsBytes());
    img[6] = old; img[20] = 0; // unmarked = old numbering
    palm.setSysPrefsBytes(img);
    check('365: saved old timeFormat ' + old + ' migrates to ' + oldMap[old],
      palm.sysPrefsBytes()[6] === oldMap[old],
      'b6=' + palm.sysPrefsBytes()[6]);
    // A marked image is never remapped twice.
    const img2 = Array.from(palm.sysPrefsBytes());
    palm.setSysPrefsBytes(img2);
    check('365: marked image not remapped (' + old + ')',
      palm.sysPrefsBytes()[6] === oldMap[old]);
  }
  // SelectDay week start follows pref (Monday = 1).
  const img = Array.from(palm.sysPrefsBytes());
  img[5] = 1; palm.setSysPrefsBytes(img);
  check('365: weekStartDay pref Monday', palm._weekStartDay() === 1);
  // 2026-12-01 is a Tuesday: Monday-start puts day 1 in column 1
  // (x=29), Sunday-start in column 2 (x=49).
  palm.selDay = { by: 0, dispYear: 2026, dispMonth: 12,
    sel: { y: 2026, m: 12, d: 1 } };
  check('365: SelectDay grid Monday start',
    palm._selDayLayout().days[0].x === 29,
    'x=' + palm._selDayLayout().days[0].x);
  const imgSun = Array.from(palm.sysPrefsBytes());
  imgSun[5] = 0; palm.setSysPrefsBytes(imgSun);
  check('365: SelectDay grid Sunday start',
    palm._selDayLayout().days[0].x === 49,
    'x=' + palm._selDayLayout().days[0].x);
  palm.selDay = null;
  // TimeToAscii trap with documented format (byte args in the
  // even byte of each slot, string pointer at +6).
  const buf = 0x2D1000;
  call(0xA268, () => {
    const cpu = palm.cpu;
    cpu.w8(SP, 13); cpu.w8(SP + 2, 5); cpu.w8(SP + 4, 1);
    cpu.w32(SP + 6, buf);
  });
  check('365: TimeToAscii trap tfColonAMPM', palm.readStr(buf) === '1:05 PM',
    palm.readStr(buf));
  check('365: _timeFormatPref reads SDK byte',
    typeof palm._timeFormatPref() === 'number');
}

// ---- 366: category list / SetName uniqueID ----
{
  const ctx = makeOs();
  const { palm, call, writeStr } = ctx;
  const db = palm._createDb('CatTestDB', palm._fourcc('test'),
    palm._fourcc('DATA'), false);
  // AppInfo with labels at the category offsets.
  const info = new Uint8Array(276);
  const putLabel = (i, s) => {
    for (let j = 0; j < s.length; j++) info[2 + i * 16 + j] = s.charCodeAt(j);
  };
  putLabel(0, 'Unfiled'); putLabel(1, 'Work'); putLabel(2, 'Home');
  for (let i = 0; i < 16; i++) info[258 + i] = i; // uniqueIDs
  info[274] = 16; // lastUniqueID
  db.appInfoCell = palm._materializeChunk(info).cell;
  const lst = ctx.addObj({ type: 2, id: 1005, items: [],
    bounds: { x: 10, y: 10, w: 80, h: 44 } });
  const ref = 0x1234; palm.openDbs.set(ref, db); // DmOpenRef
  call(0xA2C3, () => {
    ctx.cpu.w32(SP, ref); ctx.cpu.w32(SP + 4, lst.ptr);
    ctx.cpu.w16(SP + 8, 2);          // currentCategory = Home
    ctx.cpu.w8(SP + 10, 0);          // showAll false
    ctx.cpu.w8(SP + 12, 0);          // showUneditables false
    ctx.cpu.w8(SP + 14, 1);          // numUneditable = 1 (Unfiled)
    ctx.cpu.w32(SP + 16, 0);         // editingStrID none
    ctx.cpu.w8(SP + 20, 0);          // resizeList false
  });
  check('366: CreateList excludes uneditable, keeps others',
    lst.items.join(',') === 'Work,Home', lst.items.join(','));
  check('366: CreateList selection = currentCategory index',
    lst.selection === 1, 'sel=' + lst.selection);
  // CategorySetName on an empty slot assigns a fresh uniqueID.
  writeStr(0x2D2000, 'Travel');
  call(0xA301, () => {
    ctx.cpu.w32(SP, ref); ctx.cpu.w16(SP + 4, 3);
    ctx.cpu.w32(SP + 6, 0x2D2000);
  });
  const labels = palm._catLabels(db);
  check('366: CategorySetName writes label', labels[3] === 'Travel');
  const blk = palm.heap.blockForCell(db.appInfoCell);
  check('366: new category uniqueID differs from slot seed',
    ctx.cpu.r8(blk.addr + 258 + 3) !== 3,
    'uid=' + ctx.cpu.r8(blk.addr + 258 + 3));
}

// ---- 367: slider inverse pair / signed / help grab ----
{
  const { palm } = makeOs();
  const o = { bounds: { x: 10, y: 10, w: 107, h: 12 },
    sliderMin: -50, sliderMax: 50, sliderValue: 0, sliderPage: 10 };
  let rt = true;
  for (const v of [-50, -25, 0, 25, 50]) {
    o.sliderValue = v;
    const tx = palm._sliderThumbX(o);
    if (palm._sliderValueAt(o, tx + 3, 3) !== v) rt = false;
  }
  check('367: slider value->thumb->value round-trips (signed range)', rt);
  o.sliderValue = 0;
  const tx0 = palm._sliderThumbX(o);
  check('367: grab offset keeps value (no jump)',
    palm._sliderValueAt(o, tx0 + 6, 6) === 0);
  // Help scrollbar geometry shared + grab offset.
  const pos = palm._scrollThumbPos(0, 100, 20, 50, 25);
  check('367: scroll thumb pos/value inverse',
    palm._scrollValueAt(0, 100, 20, 50, pos) === 25, 'pos=' + pos);
}

// ---- 368: repeater synthetic / double-arm / form mismatch ----
{
  const ctx = makeOs();
  const { palm, form } = ctx;
  const btn = ctx.addObj({ type: 1, style: 5, id: 1007, text: '>',
    bounds: { x: 100, y: 100, w: 20, h: 12 } });
  palm._armRepeaterCtl(form, btn, 110, 106);
  check('368: synthetic penDown arms repeater', !!palm._repeater);
  const first = palm._repeater;
  palm._armRepeaterCtl(form, btn, 111, 106);
  check('368: double-arm keeps cadence object', palm._repeater === first);
  palm.activeForm = { id: 2000, ptr: 0x2B0000, objects: [], drawn: true };
  palm._pumpRepeater();
  check('368: form mismatch disarms', !palm._repeater);
}

// ---- 369: actual-length chunks ----
{
  const { palm } = makeOs();
  const hb = palm._materializeChunk(new Uint8Array([1, 2]));
  const blk = palm.heap.blockForCell(hb.cell);
  check('369: 2-byte chunk logical size is 2, not 4',
    palm.heap.logicalSize(blk) === 2,
    'logical=' + palm.heap.logicalSize(blk));
  const hb0 = palm._materializeChunk(new Uint8Array(0));
  const blk0 = palm.heap.blockForCell(hb0.cell);
  check('369: 0-byte chunk logical size is 0',
    palm.heap.logicalSize(blk0) === 0,
    'logical=' + palm.heap.logicalSize(blk0));
}

// ---- 370: DB info round-trip ----
{
  const ctx = makeOs();
  const { palm, call } = ctx;
  const db = palm._createDb('InfoTestDB', palm._fourcc('test'),
    palm._fourcc('DATA'), false);
  db.sortInfoCell = palm._materializeChunk(new Uint8Array([9, 9, 9])).cell;
  const buf = 0x2D3000;
  const put16 = (off, v) => ctx.cpu.w16(buf + off, v);
  const put32 = (off, v) => ctx.cpu.w32(buf + off, v >>> 0);
  put16(0, 0);            // version 0
  put32(4, 0x11111111);   // crDate
  put32(8, 0x22222222);   // modDate
  put32(12, 0x33333333);  // bckUpDate
  put32(16, 77);          // modNum
  call(0xA047, () => {    // DmSetDatabaseInfo
    ctx.cpu.w16(SP, 0); ctx.cpu.w32(SP + 2, db.localId);
    ctx.cpu.w32(SP + 6, 0);            // nameP
    ctx.cpu.w32(SP + 10, 0);           // attributesP
    ctx.cpu.w32(SP + 14, buf);         // versionP
    ctx.cpu.w32(SP + 18, buf + 4);     // crDateP
    ctx.cpu.w32(SP + 22, buf + 8);     // modDateP
    ctx.cpu.w32(SP + 26, buf + 12);    // bckUpDateP
    ctx.cpu.w32(SP + 30, buf + 16);    // modNumP
    ctx.cpu.w32(SP + 34, 0); ctx.cpu.w32(SP + 38, 0);
    ctx.cpu.w32(SP + 42, 0); ctx.cpu.w32(SP + 46, 0);
  });
  const out = 0x2D4000;
  call(0xA046, () => {    // DmDatabaseInfo
    ctx.cpu.w16(SP, 0); ctx.cpu.w32(SP + 2, db.localId);
    for (let i = 0; i < 11; i++) ctx.cpu.w32(SP + 6 + i * 4, out + i * 40);
  });
  check('370: version 0 round-trips (not forced to 1)',
    ctx.cpu.r16(out + 80) === 0, 'ver=' + ctx.cpu.r16(out + 80));
  check('370: cr/mod/bck dates round-trip',
    ctx.cpu.r32(out + 120) === 0x11111111 &&
    ctx.cpu.r32(out + 160) === 0x22222222 &&
    ctx.cpu.r32(out + 200) === 0x33333333);
  check('370: modNum round-trips', ctx.cpu.r32(out + 240) === 77);
  check('370: sortInfoID reports the real cell',
    ctx.cpu.r32(out + 320) === (db.sortInfoCell >>> 0),
    'sort=' + ctx.cpu.r32(out + 320) + ' cell=' + db.sortInfoCell);
  // Image export header carries the stored fields; parser reads them.
  const img = palm._dbImageBytes(db);
  const parsed = parseDbImage(img);
  check('370: image header dates/modNum survive parse',
    parsed.crDate === 0x11111111 && parsed.modDate === 0x22222222 &&
    parsed.bckUpDate === 0x33333333 && parsed.modNum === 77);
  // Snapshot export/import preserves; old snapshot defaults.
  const snap = palm.exportDataDbs();
  const rec = (snap.dbs || snap).find(d => d.name === 'InfoTestDB');
  check('370: snapshot export carries info fields',
    !!rec && rec.crDate === 0x11111111 && rec.modNum === 77);
}

// ---- 467: UIColor index at screen depth / glyph visibility ----
{
  const RAND1 = [76, 192, 240], RAND2 = [212, 17, 98];
  for (const depth of [1, 2, 4, 8]) {
    const ctx = makeOs(depth);
    const { palm, call } = ctx;
    palm.uiColorTable[1] = RAND1.slice();
    palm.uiColorTable[2] = RAND2.slice();
    const back = call(0xA3A4, () => ctx.cpu.w8(SP, 1)) & 0xFF;
    const text = call(0xA3A4, () => ctx.cpu.w8(SP, 2)) & 0xFF;
    check('467: depth ' + depth + ' UIColor fill != foreground index',
      back !== text, 'back=' + back + ' text=' + text);
    palm.backColor = back; palm.textColor = text; palm.foreColor = text;
    palm._drawTextColor(10, 10, 'A', { mode: 0 });
    const vals = new Set();
    for (let y = 10; y < 21; y++)
      for (let x = 10; x < 15; x++)
        vals.add(palm._getVal(palm._screenTarget(), x, y));
    check('467: depth ' + depth + ' glyph visible on fill', vals.size >= 2,
      [...vals].join(','));
  }
  // Normal (default) table at depth 8 also visible.
  const ctx = makeOs(8);
  const { palm } = ctx;
  palm.backColor = palm._uiIndex(1); palm.textColor = palm._uiIndex(2);
  palm._drawTextColor(10, 10, 'A', { mode: 0 });
  const vals = new Set();
  for (let y = 10; y < 21; y++)
    for (let x = 10; x < 15; x++)
      vals.add(palm._getVal(palm._screenTarget(), x, y));
  check('467: default table glyph visible', vals.size >= 2);
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
