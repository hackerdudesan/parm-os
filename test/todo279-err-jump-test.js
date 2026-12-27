'use strict';
/*
 * ToDo 279 (user instruction 2026-12-18: investigate the FourInALine
 * suspected hangs -- 14 in the internal-288 focus-30 1,000,000-input
 * monkey run, 14/4,368 visits).
 *
 * Cause: Parm's ErrSetJump ($A085) / ErrLongJump ($A086) were stubs
 * returning 0. They are setjmp/longjmp (ErrorBase.h SDK 3.5:
 *   Int16 ErrSetJump(ErrJumpBuf buf)   sysTrapErrSetJump  0xA085
 *   void  ErrLongJump(ErrJumpBuf buf, Int16 result)
 *                                      sysTrapErrLongJump 0xA086
 *   void  ErrThrow(Int32 err)          sysTrapErrThrow    0xA087
 * with ErrJumpBuf = long*[12] holding D3-D7, PC, A2-A7, and the
 * ErrTry/ErrCatch macros built on them). FourInALine's computer-move
 * search aborts itself with ErrLongJump(buf, -1) (traced in the
 * monkey shard replay: ErrSetJump(buf=0x2001ee), then ErrLongJump
 * from one PC with result -1, over and over). The stub returned, so
 * the search never unwound and the app burned every input budget
 * without returning to EvtGetEvent -- the suspected-hang streak.
 *
 * Fix: real setjmp/longjmp semantics in the trap handlers, plus
 * ErrThrow storing the error in the head ErrExceptionType and
 * long-jumping to it. The shard replay below (chunk01 shard0,
 * seed 0xda280100, hang atInput 4290 in the original run) pins it.
 */
const FOCUS = [
  'BlackOut.prc', 'Fives.prc', 'Fours.prc', 'MiserMind.prc',
  'NiceNine.prc', '3lttt.prc', 'Dekses.prc', 'TopHitori.prc',
  'ClockSolitaire.prc', 'Dotty.prc', 'FourInALine.prc',
  'KnightShift.prc', 'MonteCarlo.prc', 'PalmHanafuda.prc',
  'ShenzhenSolitaire.prc', 'Theole.prc', 'Yacht.prc', 'Gobble.prc',
  'LazerBall.prc', 'MobileSnake.prc', 'SFCave.prc', 'CFBPong.prc',
  'PalmSimon.prc', 'RobotFindsKitten.prc', 'Cells.prc',
  'DigiPet.prc', 'TakTik.prc', 'FnCConverter.prc', 'QuizWiz.prc',
  'Metronome.prc',
];
require('./fixture-guard').need(...FOCUS.map(f => 'testapp/' + f));
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const BASE = path.join(__dirname, '..');
const { CPU68K } = require(path.join(BASE, 'cpu68k.js'));
const { PalmOS } = require(path.join(BASE, 'parmos.js'));
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}

// ---------- unit: ErrSetJump saves, ErrLongJump restores ----------
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const BUF = 0x6000, SP = 0x8000, RET = 0x100200;
  for (let i = 3; i <= 7; i++) cpu.d[i] = 0xD000 + i;
  for (let i = 2; i <= 6; i++) cpu.a[i] = 0xA000 + i;
  cpu.a[7] = SP; cpu.pc = RET;
  cpu.w32(SP, BUF); // ErrSetJump(buf)
  palm.traps[0xA085](palm);
  check('ErrSetJump returns 0 first time', (cpu.d[0] | 0) === 0);
  // Clobber the saved registers, then long-jump back with -1.
  for (let i = 3; i <= 7; i++) cpu.d[i] = 0;
  for (let i = 2; i <= 6; i++) cpu.a[i] = 0;
  cpu.a[7] = 0x7000; cpu.pc = 0x100999;
  cpu.w32(0x7000, BUF); cpu.w16(0x7004, 0xFFFF); // ErrLongJump(buf, -1)
  palm.traps[0xA086](palm);
  check('ErrLongJump restores PC', (cpu.pc >>> 0) === RET,
    'pc=0x' + (cpu.pc >>> 0).toString(16));
  check('ErrLongJump restores SP', (cpu.a[7] >>> 0) === SP);
  check('ErrLongJump restores D3-D7/A2-A6',
    [3, 4, 5, 6, 7].every(i => cpu.d[i] === 0xD000 + i) &&
    [2, 3, 4, 5, 6].every(i => cpu.a[i] === 0xA000 + i));
  check('ErrSetJump returns the long-jump result (-1)',
    (cpu.d[0] | 0) === -1, 'd0=' + (cpu.d[0] | 0));
  // longjmp(buf, 0) must make setjmp return 1 (C semantics).
  cpu.a[7] = 0x7000; cpu.w32(0x7000, BUF); cpu.w16(0x7004, 0);
  palm.traps[0xA086](palm);
  check('ErrLongJump(buf, 0) returns 1', (cpu.d[0] | 0) === 1);
  // A zeroed / NULL buf must not jump into the weeds.
  cpu.pc = 0x100300; cpu.a[7] = 0x7000;
  cpu.w32(0x7000, 0); cpu.w16(0x7004, 5);
  palm.traps[0xA086](palm);
  check('ErrLongJump(NULL) is a no-op', (cpu.pc >>> 0) === 0x100300);
}

// ---------- unit: ErrThrow stores err and jumps to the head ----------
{
  const cpu = new CPU68K();
  const palm = new PalmOS(cpu);
  const OBJ = 0x6100, SP = 0x8100, RET = 0x100400;
  // ErrExceptionType { nextP, state[12], err } at OBJ.
  for (let i = 0; i < 56; i++) cpu.w8(OBJ + i, 0);
  cpu.a[7] = SP;
  palm.traps[0xA088](palm); // ErrExceptionList()
  const listP = cpu.d[0] >>> 0;
  check('ErrExceptionList returns a head pointer', listP !== 0);
  cpu.w32(listP, OBJ); // *ErrExceptionList() = &_TryObject
  cpu.a[7] = SP; cpu.pc = RET;
  cpu.w32(SP, OBJ + 4); // ErrSetJump(_TryObject.state)
  palm.traps[0xA085](palm);
  cpu.a[7] = 0x7100; cpu.pc = 0x100999;
  cpu.w32(0x7100, 0x12345678); // ErrThrow(0x12345678)
  palm.traps[0xA087](palm);
  check('ErrThrow jumps back to the ErrSetJump point',
    (cpu.pc >>> 0) === RET && (cpu.a[7] >>> 0) === SP,
    'pc=0x' + (cpu.pc >>> 0).toString(16));
  check('ErrThrow stores the error in the exception object',
    (cpu.r32(OBJ + 52) >>> 0) === 0x12345678);
  check('ErrSetJump returns nonzero after ErrThrow',
    (cpu.d[0] | 0) !== 0, 'd0=' + (cpu.d[0] | 0));
}

// ---------- real shard replay: the FourInALine hang is gone ----------
{
  const out = path.join(os.tmpdir(), 'monkey-errjump-0xda280100.json');
  execFileSync(process.execPath, [
    path.join(BASE, 'test/monkey-multi-app.js'),
    '--inputs', '4300', '--seed', '0xda280100', '--all-apps',
    '--focus-apps=' + FOCUS.join(','), '--out', out,
  ], { cwd: BASE, stdio: 'pipe', timeout: 170000 });
  const d = JSON.parse(fs.readFileSync(out, 'utf8'));
  check('FourInALine shard: no suspected hangs',
    d.suspectedHangs.length === 0, JSON.stringify(d.suspectedHangs));
  check('FourInALine shard: no CPU faults',
    d.cpuFaults.length === 0, JSON.stringify(d.cpuFaults));
}

console.log(fails ? fails + ' FAIL' : 'ALL PASS');
process.exit(fails ? 1 : 0);
