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
 * 'library-unavailable', 'license-declined'.
 */
const RULES = [
  // A missing data library the app asks the user to install is
  // missing data, checked before the generic library rule.
  ['missing-data',
    /could not open the library|please install the file/i],
  ['library-unavailable',
    /error loading|could not load\b[^.]*\blibrary\b|requires this library|library not open|library is not present/i],
  ['missing-data',
    /is not found|could not be found|file not found|database not found|data is missing|missing data|no data file|please run .* once first|\b\w+DB not exist\b/i],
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
  const s = String(text);
  // ToDo 303: declining a licence agreement is the app's normal
  // refusal exit (ListPro No -> exit code 1). Require the licence
  // context, a No choice, exit code 1, and no error alert, so the
  // Yes path's later Code 513 exit is not normalised by the
  // licence text drawn earlier in the same visit.
  if (exitCode === 1 && /license agreement/i.test(s) &&
      /(^|\n)\s*No\s*(\n|$)/.test(s) &&
      !/error occurred|code 513/i.test(s)) return 'license-declined';
  for (const [reason, re] of RULES) {
    if (re.test(s)) return reason;
  }
  return null;
}

module.exports = { classifyNormalExit, classifyDelayedStop };
