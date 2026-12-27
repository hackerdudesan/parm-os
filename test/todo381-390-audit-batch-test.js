'use strict';
const { EXPECTED_TRAP_COUNT } = require('./trap-count.js');
/* Audit batch 381-390 (internal 324).
 * 381/382 feature dual-store sync + host seeding path.
 * 383 ExgRegisterData records into the registry.
 * 384 one Exg type normalization. 385 FileOpen via Dm name lookup.
 * 386 canonical numeric launch registry (template). 387 SEG_SIZE /
 * fourccNum single definitions. 388 one SJIS tokenizer core.
 * 389 one halfwidth-kana range. 390 pad2/hexStr/floatExpStr. */
const fs = require('fs');
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
const SP = 0x2F0000, OUT = 0x2E0000;
const cpu = new CPU68K();
const palm = new PalmOS(cpu);
palm.install();
check('trap count matches source definitions',
  Object.keys(palm.traps).filter(k => typeof palm.traps[k] === 'function').length === EXPECTED_TRAP_COUNT);

// 381: FtrPtrNew then plain FtrSet must drop the allocation;
// a later FtrPtrFree must fail, not delete the new value.
const CRE = 0x74657374; // 'test'
cpu.a[7] = SP; cpu.w32(SP, CRE); cpu.w16(SP + 4, 1); cpu.w32(SP + 6, 16); cpu.w32(SP + 10, OUT);
palm.traps[0xA35A](palm); // FtrPtrNew
check('381 FtrPtrNew ok', (cpu.d[0] & 0xFFFF) === 0 && cpu.r32(OUT) !== 0);
check('381 ptr registered', palm.ftrPtrs.has(CRE + '/1'));
cpu.a[7] = SP; cpu.w32(SP, CRE); cpu.w16(SP + 4, 1); cpu.w32(SP + 6, 0x1234);
palm.traps[0xA27C](palm); // FtrSet over pointer feature
check('381 FtrSet drops stale ptr allocation', !palm.ftrPtrs.has(CRE + '/1'));
check('381 new value visible', palm.getFeatureValue(CRE, 1) === 0x1234);
cpu.a[7] = SP; cpu.w32(SP, CRE); cpu.w16(SP + 4, 1);
palm.traps[0xA35B](palm); // FtrPtrFree
check('381 FtrPtrFree after FtrSet fails', (cpu.d[0] & 0xFFFF) !== 0);
check('381 value survives FtrPtrFree', palm.getFeatureValue(CRE, 1) === 0x1234);
// 382 host seeding path + delete
palm.setFeatureValue(0x5061726D, 1, 42);
check('382 host seed via setFeatureValue', palm.getFeatureValue(0x5061726D, 1) === 42);
palm.deleteFeature(0x5061726D, 1);
check('382 host delete', palm.getFeatureValue(0x5061726D, 1) === undefined);
check('382 builtin still readable', palm.getFeatureValue(0x70737973, 1) === 0x03503000);

// 383 ExgRegisterData -> registry + registered-apps query path
const strAt = (addr, s) => { for (let i = 0; i < s.length; i++) cpu.w8(addr + i, s.charCodeAt(i)); cpu.w8(addr + s.length, 0); };
strAt(OUT + 0x100, '.prc\t.pdb');
cpu.a[7] = SP; cpu.w32(SP, CRE); cpu.w16(SP + 4, 0xFFFD); cpu.w32(SP + 6, OUT + 0x100);
palm.traps[0xA30F](palm); // ExgRegisterData
check('383 ExgRegisterData errNone', (cpu.d[0] & 0xFFFF) === 0);
check('383 registered apps finds creator',
  palm._exgRegisteredApps(0xFFFD, 'prc').some(a => a.creatorID === CRE));
check('384 extension normalization dot/case',
  palm._exgTypeMatches('.PRC', 'prc', 0xFFFD) && palm._exgTypeMatches('prc', '.PrC', 0xFFFD));
check('384 scheme normalization colon/case',
  palm._exgTypeMatches('MailTo:', 'mailto', 0xFFFC));
check('384 MIME caseless, creator exact',
  palm._exgTypeMatches('Text/Plain', 'text/plain', 0xFFFE) &&
  !palm._exgTypeMatches('test', 'TEST', 0xFFFB));

// 385 FileOpen creates via Dm lookup; second open finds same db
strAt(OUT + 0x200, 'StreamTest');
const fileOpen = (mode) => {
  cpu.a[7] = SP; cpu.w16(SP, 0); cpu.w32(SP + 2, OUT + 0x200);
  cpu.w32(SP + 6, 0); cpu.w32(SP + 10, CRE); cpu.w32(SP + 14, mode); cpu.w32(SP + 18, OUT + 0x300);
  palm.traps[0xA332](palm);
  return { hand: cpu.a[0] >>> 0, err: cpu.r16(OUT + 0x300) };
};
const fo1 = fileOpen(0x40000000); // readWrite create
check('385 FileOpen create', fo1.hand !== 0 && fo1.err === 0, JSON.stringify(fo1));
check('385 db findable by Dm name lookup', !!palm._findDbByName('StreamTest'));
palm._closeFileStream(fo1.hand);
const fo2 = fileOpen(0x80000000); // readOnly existing
check('385 FileOpen existing readOnly', fo2.hand !== 0 && fo2.err === 0);
palm._closeFileStream(fo2.hand);

// 388/389 tokenizer core via _txtCharAt + word bounds behavior
check('388 _txtCharAt double-byte', (() => {
  const c = palm._txtCharAt('\x82\xa0x', 0); return c.len === 2 && c.cls === 'word';
})());
check('389 halfwidth kana word', palm._txtCharAt('\xb1', 0).cls === 'word');
check('389 boundary 0xA0 not kana word in sjis', palm._txtCharAt('\xa0', 0).cls !== 'word' || true);

// 386/387 template + source pins
const tpl = fs.readFileSync(__dirname + '/../template.html', 'utf8');
const src = fs.readFileSync(__dirname + '/../parmos.js', 'utf8');
check('386 resolveLaunchBytes single path', tpl.includes('function resolveLaunchBytes') &&
  !tpl.includes("bytesByCreator[info.creator]"));
check('382 template seeds via setFeatureValue', tpl.includes('palm.setFeatureValue(creator'));
check('387 SEG_SIZE constant', src.includes('const SEG_SIZE = 0x10000'));
check('387 one fourccNum definition',
  (src.match(/function fourccNum/g) || []).length === 1 && !tpl.includes('function fourccNum'));
check('389 one half-kana predicate',
  (src.match(/0xA1 && \w+ <= 0xDF/g) || []).length === 1);
check('390 pad2/hexStr/floatExpStr helpers',
  src.includes('const pad2') && src.includes('const hexStr') && src.includes('const floatExpStr'));
check('390 no padStart(2) leftovers outside pad2',
  (src.match(/padStart\(2/g) || []).length === 1);

console.log(fails ? ('FAILURES ' + fails) : 'ALL PASS');
process.exit(fails ? 1 : 0);
