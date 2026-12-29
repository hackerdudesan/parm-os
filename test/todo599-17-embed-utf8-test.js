'use strict';
/* ToDo 599-17: the embedded-payload meta JSON is UTF-8 and carries
 * the ja/de language packs in embed-all builds. splitPayload used
 * to decode it byte-per-char (latin1), garbling every Japanese
 * host string on the user's phone. Extract splitPayload from
 * template.html and feed it a UTF-8 meta + body. */
const fs = require('fs');
const path = require('path');
let fails = 0;
function check(name, ok, extra) {
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (!ok) fails++;
}
const tpl = fs.readFileSync(path.join(__dirname, '..', 'template.html'), 'utf8');
const start = tpl.indexOf('function splitPayload');
const end = tpl.indexOf('\n  }', start);
check('splitPayload found in template.html', start >= 0 && end > start);
const src = tpl.slice(start, end + 4);
const parmT = (id) => id;
const splitPayload = eval('(' + src.replace(/^function splitPayload/, 'function') + ')');
const meta = { embedAll: { locales: [{ locale: 'jaJP', pack: { strings: {
  'host.langSelect.note': '言語を選んでください',
  'host.remoteApps.close': '閉じる',
} } }, { locale: 'deDE', pack: { strings: {
  'host.langSelect.note': 'Wählen Sie Ihre Sprache',
} } }] } };
const metaBytes = Buffer.from(JSON.stringify(meta) + '\n', 'utf8');
const body = Buffer.from([0x00, 0x01, 0x02, 0xff]);
const out = splitPayload(new Uint8Array(Buffer.concat([metaBytes, body])));
check('Japanese pack string survives UTF-8 meta decode',
  out.meta.embedAll.locales[0].pack.strings['host.langSelect.note'] === '言語を選んでください',
  out.meta.embedAll.locales[0].pack.strings['host.langSelect.note']);
check('Japanese close label survives',
  out.meta.embedAll.locales[0].pack.strings['host.remoteApps.close'] === '閉じる');
check('German umlaut survives',
  out.meta.embedAll.locales[1].pack.strings['host.langSelect.note'] === 'Wählen Sie Ihre Sprache');
check('body bytes untouched', Buffer.from(out.body).equals(body));
console.log(fails ? fails + ' FAILURES' : 'ALL PASS');
process.exit(fails ? 1 : 0);
