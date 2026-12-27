'use strict';
/*
 * DatebookDB entry-limit completion rule for PIM monkey drivers
 * (user instruction 2026-12-15: 「この状態になったら、モンキー
 * テストは完了するようにしてください」).
 *
 * The internal-263 Date2 1,000,000-input run showed that once
 * DatebookDB's total entry count (live + deleted/archived) reaches
 * 32,768, Date Book's day-view binary search breaks down (its count
 * is held in an Int16) and it mass-produces "Record not on day" /
 * "Wrong record" app errors. That is a Date Book limit, not a Parm
 * OS defect, so a per-app monkey run is complete at that point
 * instead of continuing into the degraded state.
 *
 * Drivers call checkDatebookDbLimit() after boot and after every
 * input; when it returns true the driver stops feeding inputs and
 * reports the run as completed (clean only if nothing else failed).
 */
const DATEBOOK_DB_ENTRY_LIMIT = 32768;

function datebookDbEntryCount(palm) {
  if (!palm || !Array.isArray(palm.databases)) return null;
  const db = palm.databases.find(d =>
    d && d.name === 'DatebookDB' && !d.resourceDb &&
    Array.isArray(d.records));
  // records[] holds live and deleted/archived entries alike; the
  // limit is on the total, matching DmNumRecords.
  return db ? db.records.length : null;
}

function checkDatebookDbLimit(result, palm, atInput) {
  const entries = datebookDbEntryCount(palm);
  result.datebookDbEntries = entries;
  if (entries !== null && entries >= DATEBOOK_DB_ENTRY_LIMIT &&
      !result.datebookDbLimitReached) {
    result.datebookDbLimitReached = true;
    result.datebookDbLimitReachedAtInput = atInput;
    result.completed = true;
    result.completionReason = 'datebookdb-entry-limit';
    if ('stoppedReason' in result && !result.stoppedReason) {
      result.stoppedReason =
        'DatebookDB total entries reached ' + DATEBOOK_DB_ENTRY_LIMIT +
        '; monkey test complete';
    }
  }
  return !!result.datebookDbLimitReached;
}

function monkeyRunCompleted(result, inputsPlanned) {
  return !!result.datebookDbLimitReached ||
    result.inputsCompleted >= inputsPlanned;
}

module.exports = {
  DATEBOOK_DB_ENTRY_LIMIT,
  datebookDbEntryCount,
  checkDatebookDbLimit,
  monkeyRunCompleted,
};
