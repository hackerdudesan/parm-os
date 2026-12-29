#!/bin/bash
# Regression runner with per-test progress logging.
#
# User instruction 2026-11-28: a regression run must be observable
# WHILE it runs, not only as a final tally. Every run appends to
# ~/workspace/palm-emu/test-progress.log:
#   START <ISO time> total=<number of test files>
#   <i>/<total> PASS|FAIL|SKIP <test file> ng=<cumulative failures> sec=<seconds the test took>
#   DONE <ISO time> pass=<n> ng=<n> skip=<n> fail=<failed files> elapsed=<total seconds>s
# SKIP (added 2026-12-06, ToDo 97): a test that needs a third-party app
# fixture exits 77 via test/fixture-guard.js when the fixture is absent;
# that is not a failure and does not increment ng.
#   SWEEP START <ISO time>
#   SWEEP DONE <ISO time> <sweep summary line> sec=<seconds the sweep took>
# Per-test timing added 2026-11-29 (user: add the measuring feature only).
# Use this runner for every regression + sweep from now on.
#
# Parallel execution (ToDo 176, 2026-12-09): REG_JOBS tests run
# concurrently (default 4, the VM's vCPU count; REG_JOBS=1 restores
# the old serial behaviour). The progress-log format is unchanged:
# <i> is the completion count, lines are appended as tests finish
# (order therefore differs from file order under parallelism), and
# ng= is the cumulative failure count at that point. Bottlenecks
# considered: (a) shared screenshot names under test/shots/ -- the
# 10 tests writing there use disjoint file names, verified, so no
# locking is needed; (b) per-test logs go to per-test /tmp files;
# (c) page-level tests (*-page-test.js) are load-sensitive and
# flake under CPU contention, so they run in a separate phase at
# most REG_PAGE_JOBS (default 2) at a time, after the main phase;
# (d) the sweep stays serial after both phases (it is one process).
# ToDo 192: a few tests are individually heavy (76-86s solo on the
# dev VM: amida-flow (the integrated Amida drive), note-save) or
# load-flaky (launcher, storage-wipe-page); at 4-way parallelism
# they exceed the fixed 180s per-test timeout or flake, while solo
# they ALL PASS. They run in a serial heavy phase
# (REG_HEAVY_JOBS, default 1) between the main and page phases.
#
# Failure-log preservation (ToDo 254, 2026-12-17): per-test logs
# used to live only in /tmp, so a VM restart erased the failing
# assertion (internal 273's storage-export-page-test NG could
# not be identified). Every FAIL now copies its per-test log to
# $REG_FAIL_LOG_DIR (default: the goal's hidden_files/
# regression-failures/, outside /tmp and outside the repo),
# named <run-stamp>-<test>.log, and the progress line carries
# log=<path>. A failing sweep log is preserved the same way.
# REG_SKIP_SWEEP=1 skips the sweep for partial (REG_FILES) runs.
set -u
cd "$(dirname "$0")/.."
LOG="${REG_LOG:-$HOME/workspace/palm-emu/test-progress.log}"
iso() { date -Is; }

# Per-test timeout (user instruction 2026-11-29: cut off tests at a
# fixed time). Basis: the longest healthy test measured in
# test-progress.log is ~106s (memo-restore-page-test.js), so 180s
# leaves ample headroom while bounding a hung test to 3 minutes.
# The sweep measured ~185s, so it gets its own 600s cap.
TEST_TIMEOUT=180
SWEEP_TIMEOUT=600
# Per-test timeout overrides (2026-12-12, user order): the
# integrated Date2 test runs 20 suites sequentially (~480s solo)
# and gets a 600s cap; every other test stays at 180s.
TIMEOUT_OVERRIDES=" memo2-test.js:300 "
JOBS="${REG_JOBS:-4}"
PAGE_JOBS="${REG_PAGE_JOBS:-2}"
HEAVY_JOBS="${REG_HEAVY_JOBS:-1}"
# todo273-274 (monkey appStop shards) joins the heavy phase: solo
# it passes in ~101s, but at 4-way parallelism it exceeded the
# 180s cap in the Dudes degrade rerun 2026-12-25. Serial heavy
# execution avoids the contention without extending the timeout
# (timeout values are user-approved; not changed here).
# todo279-err-jump joins the heavy phase (internal 391 Dudes
# degrade): its child monkey replay (4,300 inputs, 170s child
# timeout) timed out at 4-way parallelism; solo it passes in
# ~66s. Same pattern as todo273-274 above.
HEAVY_TESTS=" amida-flow-test.js date2-test.js address2-test.js note-save-test.js launcher-flow-test.js storage-wipe-page-test.js memo2-test.js prefs-test.js todo273-274-monkey-appstop-test.js todo279-err-jump-test.js "

# User decision 2026-12-12: napalm-racing-test.js may be skipped
# (heavy game rendering, ~92s even after virtual-clock work).
EXCLUDED_TESTS=" napalm-racing-test.js "
if [ -n "${REG_FILES:-}" ]; then read -r -a files <<< "$REG_FILES"; else
  files=()
  for f in test/*-test.js; do
    case "$EXCLUDED_TESTS" in *" $(basename "$f") "*) ;; *) files+=("$f") ;; esac
  done
fi
total=${#files[@]}
RUN_STAMP="$(date +%Y%m%d-%H%M%S)"
FAIL_LOG_DIR="${REG_FAIL_LOG_DIR:-$HOME/workspace/goals/neiro-os-3-5-palm-emulator/hidden_files/regression-failures}"
echo "START $(iso) total=$total" >> "$LOG"
pass=0; ng=0; skips=0; fails=""
done_count=0
run_start=$(date +%s)
RESULT_DIR="$(mktemp -d /tmp/reg-results.XXXXXX)"
trap 'rm -rf "$RESULT_DIR"' EXIT

# Run one test; record "rc sec" in a per-test result file. The
# parent shell tallies and logs as results land, so the progress
# log updates live exactly as in the serial runner.
run_one() {
  local f="$1" t0 rc limit="$TEST_TIMEOUT" ov
  for ov in $TIMEOUT_OVERRIDES; do
    if [ "${ov%%:*}" = "$(basename "$f")" ]; then limit="${ov##*:}"; fi
  done
  t0=$(date +%s)
  timeout "$limit" node "$f" > "/tmp/reg-$(basename "$f").log" 2>&1
  rc=$?
  echo "$rc $(( $(date +%s) - t0 ))" > "$RESULT_DIR/$(basename "$f").result"
}

tally() {
  local f="$1" rc sec res note=""
  read -r rc sec < "$RESULT_DIR/$(basename "$f").result"
  if [ "$rc" -eq 0 ]; then
    pass=$((pass + 1)); res=PASS
  elif [ "$rc" -eq 77 ]; then
    skips=$((skips + 1)); res=SKIP
  else
    ng=$((ng + 1)); res=FAIL; fails="$fails $(basename "$f")"
    if [ "$rc" -eq 124 ]; then note=" timeout"; fi
    # Preserve the failing log outside /tmp (ToDo 254) so a VM
    # restart cannot erase which assertion failed.
    if mkdir -p "$FAIL_LOG_DIR" 2>/dev/null && \
       cp "/tmp/reg-$(basename "$f").log" \
          "$FAIL_LOG_DIR/$RUN_STAMP-$(basename "$f").log" 2>/dev/null; then
      note="$note log=$FAIL_LOG_DIR/$RUN_STAMP-$(basename "$f").log"
    fi
  fi
  done_count=$((done_count + 1))
  echo "$done_count/$total $res $(basename "$f") ng=$ng sec=$sec$note" >> "$LOG"
}

run_phase() {
  local jobs="$1"; shift
  local -a queue=("$@") running=()
  local f pid
  while [ "${#queue[@]}" -gt 0 ] || [ "${#running[@]}" -gt 0 ]; do
    while [ "${#queue[@]}" -gt 0 ] && [ "${#running[@]}" -lt "$jobs" ]; do
      f="${queue[0]}"; queue=("${queue[@]:1}")
      run_one "$f" &
      running+=("$!:$f")
    done
    # Poll for finished workers (short sleep; result files are
    # the completion signal, so tally order is finish order).
    local -a still=()
    for entry in "${running[@]}"; do
      pid="${entry%%:*}"; f="${entry#*:}"
      if [ -f "$RESULT_DIR/$(basename "$f").result" ]; then
        wait "$pid" 2>/dev/null
        tally "$f"
      else
        still+=("$entry")
      fi
    done
    running=("${still[@]}")
    if [ "${#running[@]}" -gt 0 ]; then sleep 0.2; fi
  done
}

main_files=(); heavy_files=(); page_files=()
for f in "${files[@]}"; do
  case "$HEAVY_TESTS" in
    *" $(basename "$f") "*) heavy_files+=("$f") ;;
    *)
      case "$f" in
        *-page-test.js) page_files+=("$f") ;;
        *) main_files+=("$f") ;;
      esac
      ;;
  esac
done
run_phase "$JOBS" "${main_files[@]}"
run_phase "$HEAVY_JOBS" "${heavy_files[@]}"
run_phase "$PAGE_JOBS" "${page_files[@]}"

echo "DONE $(iso) pass=$pass ng=$ng skip=$skips fail=${fails:-none} elapsed=$(( $(date +%s) - run_start ))s" >> "$LOG"

if [ -n "${REG_SKIP_SWEEP:-}" ]; then
  summary="skipped (REG_SKIP_SWEEP)"
  echo "SWEEP SKIP $(iso)" >> "$LOG"
else
  echo "SWEEP START $(iso)" >> "$LOG"
  t0=$(date +%s)
  timeout "$SWEEP_TIMEOUT" node test/apps52-sweep.js > /tmp/reg-sweep.log 2>&1
  src=$?
  summary=$(grep -E '^== non-HW' /tmp/reg-sweep.log | tail -1)
  if [ "$src" -eq 124 ]; then summary="${summary:+$summary }timeout after ${SWEEP_TIMEOUT}s"; fi
  if [ "$src" -ne 0 ] && mkdir -p "$FAIL_LOG_DIR" 2>/dev/null && \
     cp /tmp/reg-sweep.log "$FAIL_LOG_DIR/$RUN_STAMP-sweep.log" 2>/dev/null; then
    summary="${summary:+$summary }log=$FAIL_LOG_DIR/$RUN_STAMP-sweep.log"
  fi
  echo "SWEEP DONE $(iso) ${summary:-no summary line} sec=$(( $(date +%s) - t0 ))" >> "$LOG"
fi

echo "regression: pass=$pass ng=$ng skip=$skips fail=${fails:-none}"
echo "sweep: ${summary:-no summary line}"
