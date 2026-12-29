'use strict';
/*
 * Normal-exit classification for the multi-app monkey driver.
 *
 * Some apps deliberately refuse to run and exit after showing a
 * notice: an expired shareware trial, an unsupported device, a
 * missing data file/database, or an unavailable shared library.
 * Those are the app's own normal termination (user instruction
 * 2026-12-11: classify them as normal exits), not an abnormal
 * exit worth investigating. The classification is by the notice
 * text the app displayed during the visit, never by app name,
 * so any app showing the same kind of notice is classified the
 * same way.
 *
 * classifyNormalExit(text) -> reason string or null.
 * Reasons: 'trial-expired', 'unsupported-device', 'missing-data',
 * 'library-unavailable', 'license-declined', 'unsupported-language'.
 */
const RULES = [
  // ToDo 599-37: a localized build refusing a device without its
  // language feature set (Cool Curling Japanese version on a
  // non-Japanese locale: "Language Error / This device is not
  // implemented the Japanese feature set. Please install Cool
  // Curling English version." -> exit 3074). App-side refusal,
  // measured in the 599-36 six-locale monkey run: 50-53 per
  // non-Japanese locale, 0 in jaJP.
  ['unsupported-language',
    /language error|feature set\.?\s*please install|please install .* (?:english|japanese) version/i],
  // A missing data library the app asks the user to install is
  // missing data, checked before the generic library rule.
  ['missing-data',
    /could not open the library|please install the file/i],
  ['library-unavailable',
    /error loading|could not load\b[^.]*\blibrary\b|requires this library|library not open|library is not present/i],
  ['missing-data',
    /is not found|could not be found|file not found|database not found|data is missing|missing data|no data file|please run .* once first|\b\w+DB not exist\b/i],
  // ToDo 629: Japanese missing-data notices (HyperDia trial:
  // "データベースがインストールされていません。" then exit 1,
  // 107 in the internal 395 monkey). The notice text arrives
  // as Shift_JIS bytes read as latin1, so classifyNormalExit
  // decodes it before matching.
  ['missing-data',
    /データベースがインストー\s*ルされていません|データが\s*(ありません|見つかりません)|ファイルが\s*(ありません|見つかりません)/],
  ['unsupported-device',
    /un[sz]up+orted|not supported|requires? a .*device|high resolution .*device|wrong display type|requires colou?r/i],
  ['trial-expired',
    /application expired|has expired|trial (?:period )?(?:has )?(?:expired|ended|over)|shareware reminder|please register|must register|unregistered shareware/i],
];

// ToDo 316: a delayed appStop (the stop request was queued
// while the app blocked, so the exit lands during a later
// ordinary input) is a normal exit only when the exit code is
// 0 or the displayed notice classifies as the app's own normal
// refusal (e.g. licence No -> exit 1). The old rule normalised
// every delayed exit, which masked ListPro's garbage exit
// codes 151/63 (nested FrmDoDialog handler resumed out of
// order) as 'delayed-app-stop'. Any other non-zero code is an
// abnormal exit even when a stop was pending.
function classifyDelayedStop(text, exitCode) {
  if (!exitCode) return 'delayed-app-stop';
  return classifyNormalExit(text, exitCode) ? 'delayed-app-stop' : null;
}

function classifyNormalExit(text, exitCode) {
  if (!text) return null;
  let s = String(text);
  // ToDo 629: Japanese notices reach here as Shift_JIS bytes
  // in a latin1 string; decode a copy for the Japanese rules.
  if (/[\x80-\xFF]/.test(s)) {
    try {
      const bytes = Uint8Array.from(s, c => c.charCodeAt(0) & 0xFF);
      s += '\n' + new TextDecoder('shift_jis').decode(bytes);
    } catch (e) { /* keep the raw text */ }
  }
  // ToDo 303: declining a licence agreement is the app's normal
  // refusal exit (ListPro No -> exit code 1). Require the licence
  // context, a No choice, exit code 1, and no error alert, so the
  // Yes path's later Code 513 exit is not normalised by the
  // licence text drawn earlier in the same visit.
  if (exitCode === 1 && /license agreement/i.test(s) &&
      /(^|\n)\s*No\s*(\n|$)/.test(s) &&
      !/error occurred|code 513/i.test(s)) return 'license-declined';
  // ToDo 629: Greeting's agreement screen ("Agreement / THIS
  // SOFTWARE ... PROVIDED \"AS IS\" ... I Accept / I Do Not
  // Accept", exit 1 on decline; 44 in internal 395). Same
  // licence-declined shape with its own wording.
  if (exitCode === 1 && /(^|\n)\s*Agreement\s*(\n|$)/.test(s) &&
      /I Do Not Accept/.test(s) &&
      !/error occurred/i.test(s)) return 'license-declined';
  for (const [reason, re] of RULES) {
    if (re.test(s)) return reason;
  }
  return null;
}

module.exports = { classifyNormalExit, classifyDelayedStop };
