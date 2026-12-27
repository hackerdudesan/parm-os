'use strict';
/*
 * ToDo 281 (2026-12-19): date2-test の SelectTime 系 NG 2件の修正。
 *
 * (1) 時刻リスト先頭位置 (hourTop) の期待値ずれ。
 *     製品は Parm の現在時刻 (設定タイムゾーン込み、工場出荷
 *     デフォルト UTC+09:00) の時で hourTop = clamp(now.h-9,0,12)
 *     を決めるが、selectday-time-render.suite.js の期待値は UTC
 *     時刻で計算していたため、2026-12-18 22時台 (JST) に
 *     expected 4 (UTC 13時) / actual 12 (JST 22時) で失敗した。
 *     ここでは壁時計を固定し、タイムゾーン込みの期待値を
 *     決定的に固定する (スイート側も同じ固定に直す)。
 *
 * (2) 終了 24:00 の扱い。
 *     日本時間22時台に Date2 が新規予定を開くと、開始23:00・
 *     終了24:00 を SelectTime へ渡す (実測: Datebook の引数は
 *     startOfDay=8, endOfDay=18, startOfDisplay=現在時)。
 *     Parm は24時を不正値として終了既定 8:00 へ置換し、
 *     23:00-8:00 になっていた。
 *     公式仕様: `Boolean SelectTime(TimeType *startTimeP,
 *     TimeType *endTimeP, Boolean untimed, const Char *titleP,
 *     Int16 startOfDay, Int16 endOfDay, Int16 startOfDisplay)`
 *     (Palm OS SDK Reference, Date and Time Selector)。
 *     TimeType は {UInt8 hours, UInt8 minutes} で、全体 0xFFFF
 *     が noTime (SDK 3.5 DateTime.h)。24:00 の扱いは公式文書に
 *     定義がないため、参照エミュレータ (CloudpilotEmu, Palm Vx,
 *     OS 3.5 ROM) で直接測定した:
 *       - 開始23:00・終了24:00 (endOfDay=23 でも 20 でも):
 *         表示は 11:00 pm - 11:55 pm、OK 書き戻しは
 *         開始 0x1700 / 終了 0x1737 (23:55)。
 *       - 開始24:01・終了25:15: 表示 12:01 pm - 11:55 pm、
 *         書き戻し開始 0x1801 (そのまま保持) / 終了 0x1737。
 *       - 開始30:75・終了31:90: 表示 6:75 pm - 11:55 pm
 *         (開始は範囲外でもそのまま保持して表示する)。
 *     つまり終了時刻が24時以降なら 23:55 に丸め、開始時刻は
 *     範囲外でも保持するのが実機相当の一般経路である。
 *     0:00 への正規化でも、既定 8:00 への置換でもない。
 *     終了23:59 は表示 11:59 pm のまま保持される (OK書き戻しは
 *     参照で 23:56 だった。分の丸め規則は未確定のため、ここでは
 *     作業値の保持だけを固定し、書き戻し分は残件とする)。
 *     同種確認で分かった実機相当の一般経路もあわせて直す:
 *       - All Day は startOfDay:00 - endOfDay:00 を設定して
 *         その場で確定・終了する (参照測定: startOfDay=8,
 *         endOfDay=20 -> 書き戻し 0x0800/0x1400。Datebook
 *         (endOfDay=18) では朝の新規予定で All Day を押すと
 *         ダイアログが閉じ、8:00 と 6:00 (18:00) の予定になる)。
 *         Parm 従来は 8:00-23:55 を設定して開いたままだった。
 *       - hourTop は引数 startOfDisplay 由来である。Datebook は
 *         現在時を渡し、参照では朝8時台 top=8、13時台 top=4、
 *         14時台 top=5、22時台 top=12、直接プローブでも
 *         startOfDisplay=4 -> top=4、12 -> top=12、0 -> top=0。
 *         つまり startOfDisplay<=12 ならそのまま、>12 なら
 *         clamp(startOfDisplay-9,0,12)。Parm 従来の現在時
 *         アンカー clamp(now.h-9,0,12) は午後〜夜は一致するが
 *         朝 (8時台 top=0) が実機と違っていた。
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
const PEN = 0xFF0000;
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const fmtT = (t) => t.h + ':' + String(t.m).padStart(2, '0');

// Open SelectTime directly, as the trap handler would, with the
// given start/end TimeType words. Returns {cpu, palm, scratch}.
function open(startWord, endWord, opts) {
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const scratch = 0x200000;
  cpu.w16(scratch, startWord);
  cpu.w16(scratch + 2, endWord);
  cpu.w8(PEN, 0); // pen up
  palm._showSelectTime(Object.assign({
    startP: scratch, endP: scratch + 2, untimed: false,
    title: 'Set Time', startOfDay: 8,
  }, opts || {}));
  return { cpu, palm, scratch };
}
// Tap OK through the poller, then run the trap's fast path so the
// working times are written back to startP/endP.
function tapOk(cpu, palm) {
  const setPen = (down, x, y) => {
    cpu.w8(PEN, down ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
  };
  palm.selTime.phase = 'waitDown';
  setPen(true, 25, 146); palm._pollSelectTime();
  setPen(false, 25, 146); palm._pollSelectTime();
  palm.traps[0xA3C6](palm);
}
function tapAllDay(palm, cpu) {
  const setPen = (down, x, y) => {
    cpu.w8(PEN, down ? 1 : 0); cpu.w16(PEN + 2, x); cpu.w16(PEN + 4, y);
  };
  palm.selTime.phase = 'waitDown';
  setPen(true, 37, 103); palm._pollSelectTime();
  setPen(false, 37, 103); palm._pollSelectTime();
}

// ---- (2) 終了24:00 は 23:55 に丸める (Date2 22時台の新規予定) ----
{
  const { cpu, palm, scratch } = open(0x1700, 0x1800); // 23:00-24:00
  check('23:00-24:00 opens as 23:00-23:55',
    palm.selTime.start.h === 23 && palm.selTime.start.m === 0 &&
    palm.selTime.end.h === 23 && palm.selTime.end.m === 55,
    fmtT(palm.selTime.start) + '-' + fmtT(palm.selTime.end));
  tapOk(cpu, palm);
  check('OK writes back start 0x1700 / end 0x1737 (23:55)',
    cpu.r16(scratch) === 0x1700 && cpu.r16(scratch + 2) === 0x1737,
    'start=0x' + cpu.r16(scratch).toString(16) +
    ' end=0x' + cpu.r16(scratch + 2).toString(16));
}
// 終了が24時より先でも同じ丸め (参照測定: 25:15 -> 23:55)
{
  const { palm } = open(0x1801, 0x190f); // 24:01-25:15
  check('24:01-25:15 opens as 24:01-23:55 (start kept as-is)',
    palm.selTime.start.h === 24 && palm.selTime.start.m === 1 &&
    palm.selTime.end.h === 23 && palm.selTime.end.m === 55,
    fmtT(palm.selTime.start) + '-' + fmtT(palm.selTime.end));
}
// 開始24:00 も保持する (参照表示 12:00 pm)。既定7:00へ置換しない。
{
  const { cpu, palm, scratch } = open(0x1800, 0x181e); // 24:00-24:30
  check('24:00 start is kept, end 24:30 caps to 23:55',
    palm.selTime.start.h === 24 && palm.selTime.start.m === 0 &&
    palm.selTime.end.h === 23 && palm.selTime.end.m === 55,
    fmtT(palm.selTime.start) + '-' + fmtT(palm.selTime.end));
  tapOk(cpu, palm);
  check('OK writes back start 0x1800 unchanged',
    cpu.r16(scratch) === 0x1800 && cpu.r16(scratch + 2) === 0x1737,
    'start=0x' + cpu.r16(scratch).toString(16) +
    ' end=0x' + cpu.r16(scratch + 2).toString(16));
}
// 範囲外の開始分も保持する (参照表示 6:75 pm)
{
  const { palm } = open(0x1e4b, 0x1f5a); // 30:75-31:90
  check('30:75 start is kept as-is, end caps to 23:55',
    palm.selTime.start.h === 30 && palm.selTime.start.m === 75 &&
    palm.selTime.end.h === 23 && palm.selTime.end.m === 55,
    fmtT(palm.selTime.start) + '-' + fmtT(palm.selTime.end));
}
// 通常の時刻は従来どおり
{
  const { cpu, palm, scratch } = open(0x0900, 0x0a00); // 9:00-10:00
  check('9:00-10:00 opens unchanged',
    palm.selTime.start.h === 9 && palm.selTime.end.h === 10 &&
    palm.selTime.end.m === 0,
    fmtT(palm.selTime.start) + '-' + fmtT(palm.selTime.end));
  tapOk(cpu, palm);
  check('OK writes back 0x0900/0x0a00 unchanged',
    cpu.r16(scratch) === 0x0900 && cpu.r16(scratch + 2) === 0x0a00);
}
// noTime (0xFFFF) の既存フォールバックは変えない
{
  const { palm } = open(0xffff, 0xffff, { untimed: true });
  check('noTime/noTime keeps the 7:00/8:00 working defaults',
    palm.selTime.start.h === 7 && palm.selTime.start.m === 0 &&
    palm.selTime.end.h === 8 && palm.selTime.end.m === 0,
    fmtT(palm.selTime.start) + '-' + fmtT(palm.selTime.end));
}
// 終了23:59 は作業値のまま保持 (参照表示 11:59 pm)
{
  const { palm } = open(0x1700, 0x173b); // 23:00-23:59
  check('23:00-23:59 opens unchanged',
    palm.selTime.end.h === 23 && palm.selTime.end.m === 59,
    fmtT(palm.selTime.start) + '-' + fmtT(palm.selTime.end));
}
// 終了24:55 も 23:55 に丸める (参照測定 case7)
{
  const { palm } = open(0x1700, 0x1837); // 23:00-24:55
  check('23:00-24:55 opens as 23:00-23:55',
    palm.selTime.end.h === 23 && palm.selTime.end.m === 55,
    fmtT(palm.selTime.start) + '-' + fmtT(palm.selTime.end));
}
// All Day は startOfDay:00-endOfDay:00 で即時確定する
{
  const { cpu, palm, scratch } = open(0x0900, 0x0a00, { endOfDay: 18 });
  tapAllDay(palm, cpu);
  check('All Day sets 8:00-18:00 and resolves at once',
    palm.selTime.start.h === 8 && palm.selTime.start.m === 0 &&
    palm.selTime.end.h === 18 && palm.selTime.end.m === 0 &&
    !!palm.selTime.result && palm.selTime.result.ok === true,
    fmtT(palm.selTime.start) + '-' + fmtT(palm.selTime.end));
  palm.traps[0xA3C6](palm);
  check('All Day writes back 0x0800/0x1200',
    cpu.r16(scratch) === 0x0800 && cpu.r16(scratch + 2) === 0x1200,
    'start=0x' + cpu.r16(scratch).toString(16) +
    ' end=0x' + cpu.r16(scratch + 2).toString(16));
}

// ---- (1) hourTop はタイムゾーン込みの現在時で決まる ----
// 壁時計を固定する (実経過時間は進めるオフセット方式)。
// 工場出荷デフォルトは UTC+09:00 (prefTimeZone -540、ToDo 272)。
{
  const realNow = Date.now;
  const pin = (utcMs) => {
    const start = realNow();
    Date.now = () => utcMs + (realNow() - start);
  };
  try {
    // 2026-12-18 13:30 UTC = 22:30 JST -> top 12。
    // UTC時刻で計算すると clamp(13-9)=4 になり、これが元のNG。
    pin(Date.UTC(2026, 11, 18, 13, 30, 0));
    let r = open(0x1700, 0x1800, { untimed: true });
    check('factory timezone is UTC+09:00 (west -540)',
      r.palm._tzMinutesWest() === -540, 'west=' + r.palm._tzMinutesWest());
    check('hourTop at 22:30 JST is 12 (not 4 from the UTC hour)',
      r.palm.selTime.hourTop === 12, 'top=' + r.palm.selTime.hourTop);
    // 2026-12-18 05:30 UTC = 14:30 JST -> clamp(14-9)=5
    pin(Date.UTC(2026, 11, 18, 5, 30, 0));
    r = open(0x0f00, 0x1000, { untimed: true });
    check('hourTop at 14:30 JST is 5',
      r.palm.selTime.hourTop === 5, 'top=' + r.palm.selTime.hourTop);
    // 2026-12-17 23:30 UTC = 2026-12-18 08:30 JST。
    // startOfDisplay 未指定 (直接呼び出し) のフォールバックは
    // 従来の現在時アンカー clamp(8-9)=0 のまま。
    pin(Date.UTC(2026, 11, 17, 23, 30, 0));
    r = open(0x0900, 0x0a00, { untimed: true });
    check('hourTop fallback at 08:30 JST is 0 (no startOfDisplay)',
      r.palm.selTime.hourTop === 0, 'top=' + r.palm.selTime.hourTop);
    // Datebook は startOfDisplay に現在時を渡す。参照測定:
    // 朝8時台 top=8、13時台 top=4、14時台 top=5、22時台 top=12。
    for (const [sodisp, top] of [[8, 8], [13, 4], [14, 5], [22, 12],
                                 [4, 4], [12, 12], [0, 0], [23, 12]]) {
      r = open(0x0900, 0x0a00, { untimed: true, startOfDisplay: sodisp });
      check('hourTop for startOfDisplay=' + sodisp + ' is ' + top,
        r.palm.selTime.hourTop === top, 'top=' + r.palm.selTime.hourTop);
    }
  } finally {
    Date.now = realNow;
  }
}

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAILURES');
process.exit(fails === 0 ? 0 : 1);
