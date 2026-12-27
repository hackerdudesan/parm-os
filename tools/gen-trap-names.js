'use strict';
/* gen-trap-names.js — generate the TRAP_NAMES_EXTRA entries for
 * parmos.js from the official CoreTraps.h headers (ToDo 421).
 * Usage: node tools/gen-trap-names.js <sdk-3.5 CoreTraps.h> <sdk-5r4 CoreTraps.h>
 * 3.5 names win; 5r4 fills gaps. Output goes to stdout; paste the
 * block into parmos.js, replacing TRAP_NAMES_ALL. */
const fs = require('fs');
const names = new Map();
for (const file of process.argv.slice(2).reverse()) {
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^#define\s+sysTrap(\w+)\s+(0x[0-9A-Fa-f]+)/);
    if (m) names.set(parseInt(m[2], 16) - 0xA000, m[1]);
  }
}
const max = Math.max(...names.keys());
const joined = Array.from({ length: max + 1 }, (_, i) => names.get(i) || '').join('|');
console.log('const TRAP_NAMES_ALL = (');
for (let i = 0; i < joined.length; i += 100)
  console.log(`  '${joined.slice(i, i + 100)}'${i + 100 < joined.length ? ' +' : ''}`);
console.log(").split('|');");
