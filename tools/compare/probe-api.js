'use strict';
const fs = require('fs');
const path = require('path');
const { RefDriver } = require('./ref-driver.js');
(async () => {
  const d = new RefDriver();
  const rom = fs.readFileSync(path.join(__dirname, '..', '..', 'testapp', 'real', 'platform35_3x_enUS.rom'));
  await d.boot(rom, 'PalmVx');
  const names = new Set();
  let o = d.raw;
  while (o && o !== Object.prototype) { for (const n of Object.getOwnPropertyNames(o)) names.add(n); o = Object.getPrototypeOf(o); }
  console.log([...names].sort().join('\n'));
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
