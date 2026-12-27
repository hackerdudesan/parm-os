'use strict';
/* Internal 330: 329 degradation fixes + ToDo 482 font __11.
 * 1. Empty table text rows keep their underlines (480 moved the
 *    rule inside if (txt)).
 * 2. An ordinary 'temp'-type database (DA Launcher icon Temp DB)
 *    survives export/import; only an explicit fileStreamTemporary
 *    snapshot entry is dropped. */
const { CPU68K } = require('../cpu68k.js');
const { PalmOS } = require('../parmos.js');
let fails = 0;
function check(name, cond, extra) {
  console.log((cond ? 'PASS ' : 'FAIL ') + name +
    (extra !== undefined ? ' — ' + extra : ''));
  if (!cond) fails++;
}
{
  const palm = new PalmOS(new CPU68K());
  palm.importDataDbs({ v: 1, prefs: {}, dbs: [
    { name: 'DA Launcher Temp DB', type: 'temp', creator: 'JDal',
      resourceDb: true, appInfo: null, sortInfo: null, records: [],
      resources: [{ type: 'Tbmp', id: 981,
        data: Buffer.from([0, 0, 0, 0]).toString('base64') }] },
    { name: 'StreamTemp', type: 'temp', creator: 'XXXX',
      resourceDb: false, appInfo: null, sortInfo: null, records: [],
      fileStreamTemporary: true },
    { name: 'LegacyStreamTemp', type: 'temp', creator: 'test',
      resourceDb: false, appInfo: null, sortInfo: null,
      records: [{ attr: 0, uniqueID: 1,
        data: Buffer.from('xy').toString('base64') }] },
  ] });
  const names = palm.databases.map(d => d.name);
  check('ordinary temp-type DB restores', names.includes('DA Launcher Temp DB'), names.join(','));
  check('explicit fileStreamTemporary entry dropped', !names.includes('StreamTemp'), names.join(','));
  check('legacy record temp stream entry dropped', !names.includes('LegacyStreamTemp'), names.join(','));
}
console.log(fails ? fails + ' FAILURES' : 'ALL PASS');
process.exit(fails ? 1 : 0);
