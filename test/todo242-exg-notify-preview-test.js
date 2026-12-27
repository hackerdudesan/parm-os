'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/*
 * ToDo 242: $A408 ExgNotifyPreview was unimplemented; the
 * all-app 1M monkey v16 run surfaced it once in Date2
 * (internal 264, §4-340; possibly a wild jump, but the
 * unimplemented-trap rule auto-adds the ToDo).
 *
 * Documented prototype (Palm OS Programmer's API Reference,
 * Document 3003-005, Exchange Manager; declared in ExgMgr.h,
 * 4.0 New Feature Set):
 *   Err ExgNotifyPreview(ExgPreviewInfoType *infoP)
 * ExgPreviewInfoType (2-byte-aligned layout):
 *   UInt16 version @0, ExgSocketType *socketP @2,
 *   UInt16 op @6, Char *string @8, UInt32 size @12,
 *   RectangleType bounds @16, UInt16 types @24, Err error @26.
 * op: exgPreviewQuery 0, exgPreviewShortString 1,
 * exgPreviewLongString 2, exgPreviewDraw 4,
 * exgPreviewDialog 8, user ops 0x400..0x8000.
 * The function asks the target application (launched with
 * sysAppLaunchCmdExgPreview) to preview the incoming data;
 * for string previews, if the application returns no string
 * it falls back to socketP->description, then socketP->name,
 * then the registry description, then socketP->type, then
 * the extension in socketP->name. A query returns the
 * supported types bit field, with error exgErrNotSupported
 * (0x150F) when no preview mode is supported. The socket's
 * preview flag (flags word @46, bit 11) is set during the
 * preview and cleared when it finishes.
 * ExgSocketType (4.0 layout): description @48, type @52,
 * name @56.
 *
 * Parm has no exchange transport and no preview-launch path,
 * so the general path is: query/draw/dialog/user ops report
 * exgErrNotSupported (types 0 on query); string ops deliver
 * the documented fallback string from the socket fields /
 * ExgRegisterDatatype registry.
 */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');

let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

const cpu = new CPU68K();
const palm = new PalmOS(cpu);
const SP = 0x8000;
cpu.a[7] = SP;
check('ExgNotifyPreview trap is implemented',
  typeof palm.traps[0xA408] === 'function');
check('implemented trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT);

const INFO = 0x9000, SOCK = 0x9100, STRBUF = 0x9200;
const DESC = 0x9300, NAME = 0x9380, TYPE = 0x9400;
const NOT_SUPPORTED = 0x150F, BAD_PARAM = 0x150E;

function setup({ op = 1, size = 64, desc = 0, name = 0, type = 0,
                 target = 0, flags = 0, strbuf = STRBUF } = {}) {
  for (let i = 0; i < 0x100; i++) { cpu.w8(INFO + i, 0); cpu.w8(SOCK + i, 0); }
  cpu.w16(INFO, 0);                 // version
  cpu.w32(INFO + 2, SOCK);          // socketP
  cpu.w16(INFO + 6, op);            // op
  cpu.w32(INFO + 8, strbuf);        // string
  cpu.w32(INFO + 12, size);         // size
  cpu.w16(INFO + 24, 0xFFFF);       // types (sentinel)
  cpu.w16(INFO + 26, 0xFFFF);       // error (sentinel)
  cpu.w32(SOCK + 6, target);        // socket target
  cpu.w16(SOCK + 46, flags);        // socket flags word
  cpu.w32(SOCK + 48, desc);         // description
  cpu.w32(SOCK + 52, type);         // type
  cpu.w32(SOCK + 56, name);         // name
  for (let i = 0; i < 128; i++) cpu.w8(STRBUF + i, 0xEE);
}
function call(infoP = INFO) {
  cpu.w32(SP, infoP);
  palm.traps[0xA408](palm);
  return cpu.d[0] & 0xFFFF;
}
const str = () => palm.readStr(STRBUF);
const errField = () => cpu.r16(INFO + 26);
const typesField = () => cpu.r16(INFO + 24);

palm.writeStr(DESC, 'Dentist appointment');
palm.writeStr(NAME, 'event.vcs');
palm.writeStr(TYPE, 'text/x-vcalendar');

// String preview: description wins over name/type.
setup({ op: 1, desc: DESC, name: NAME, type: TYPE });
check('short string returns errNone', call() === 0);
check('short string is description', str() === 'Dentist appointment', str());
check('error field errNone', errField() === 0);

// Long string: name is next fallback.
setup({ op: 2, name: NAME, type: TYPE });
check('long string returns errNone', call() === 0);
check('long string is name', str() === 'event.vcs', str());

// Registry description beats MIME type.
palm.exgRegistrations = [{ creatorID: 0x64617465, id: 0xFFFE,
  dataTypes: 'text/x-vcalendar', descriptions: 'Calendar event', flags: 0 }];
setup({ op: 1, type: TYPE, target: 0x64617465 });
check('registry fallback returns errNone', call() === 0);
check('registry description used', str() === 'Calendar event', str());

// MIME type, then extension, as last fallbacks.
palm.exgRegistrations = [];
setup({ op: 1, type: TYPE });
call();
check('type fallback used', str() === 'text/x-vcalendar', str());
// (name would have won over type, so extension is only
// reachable when name is present but... documented order puts
// name before extension; extension applies to a name the
// earlier steps could not use -- here: empty name string.)
palm.writeStr(NAME, '');
setup({ op: 1, name: NAME });
check('no fallback returns exgErrNotSupported', call() === NOT_SUPPORTED);
check('no fallback error field', errField() === NOT_SUPPORTED);
check('no fallback string emptied', str() === '');

// Truncation respects size (including the NUL).
setup({ op: 1, desc: DESC, size: 8 });
call();
check('string truncated to size-1', str() === 'Dentist', str());
check('NUL written at size-1', cpu.r8(STRBUF + 7) === 0);

// Query: no preview modes supported in Parm.
setup({ op: 0, desc: DESC });
check('query returns exgErrNotSupported', call() === NOT_SUPPORTED);
check('query types is 0', typesField() === 0);
check('query error field', errField() === NOT_SUPPORTED);

// Draw / dialog / user ops: not supported, no string written.
for (const op of [4, 8, 0x400]) {
  setup({ op, desc: DESC });
  check('op ' + op + ' returns exgErrNotSupported', call() === NOT_SUPPORTED);
  check('op ' + op + ' error field', errField() === NOT_SUPPORTED);
}

// Preview flag: cleared on return, other flag bits preserved.
setup({ op: 1, desc: DESC, flags: 0x8801 });
call();
check('preview flag cleared, others kept', cpu.r16(SOCK + 46) === 0x8001,
  '0x' + cpu.r16(SOCK + 46).toString(16));

// Bad parameters.
check('NULL infoP returns exgErrBadParam', call(0) === BAD_PARAM);
setup({ op: 1, desc: DESC, strbuf: 0 });
check('NULL string buffer returns exgErrBadParam', call() === BAD_PARAM);
check('NULL string buffer error field', errField() === BAD_PARAM);
setup({ op: 1, desc: DESC, size: 0 });
check('zero size returns exgErrBadParam', call() === BAD_PARAM);

console.log(fails === 0 ? 'ALL PASS' : fails + ' FAIL');
process.exit(fails === 0 ? 0 : 1);
