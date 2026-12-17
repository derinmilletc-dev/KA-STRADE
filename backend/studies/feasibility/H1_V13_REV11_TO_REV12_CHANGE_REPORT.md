# H1 v13: revision 11 → revision 12 change report (2026-12-17)

Status: **PREPARED. NOT LOCKED.** Documentation only. No code, test, data, COUNT, PERFORMANCE, backtest, hash, LOCK, archive operation, record creation, commit or stage. v12 LOCKED and the v13 revision 2 to 11 files are unchanged. Revision 12 is in separate files: `H1_PROTOCOL_V13_REV12_DRAFT.md`, `h1_protocol_constants_v13_rev12_draft.json`, this report, `H1_V13_REV12_SUMMARY.md`.

## 1. Decisions applied

| Item | Decision | Applied as | Where |
|---|---|---|---|
| OPEN-R11-1 | remove the fixed not_targets list | the "Not LOCK targets" line is removed from §15; JSON `lock_targets.not_targets` is an empty list (kept on purpose). The §15 rule gets two clauses: only files for which the user gives the full file name and path in the separate, explicit LOCK approval can be targets, and earlier target or exclusion decisions do not replace a new approval (clause 6); no file is automatically a target or an excluded file, and the text keeps no exclusion list (clause 7). Old file names stay only in the §0.1 history rows | §15, §0.1 (V13-U1), JSON |
| OPEN-R11-2 | mark history rows | rows V13-Q3, V13-R1 and V13-S1 are kept; each carries the prefix "SUPERSEDED (V13-T1 is the valid LOCK targeting rule, extended by V13-U1)" in its Item cell. Every original cell is unchanged | §0.1 (V13-U2) |

Other edits for consistency: title, status line, companion line, intro sentence; §0.3 (no open item; closing statements); the rule heading names OPEN-R11-1; JSON `revision` = 12, `open_items_v13` empty, two added `rule` entries, `not_targets_note`. Row V13-T1 itself is unchanged.

## 2. Not changed
§1–§14 byte-identical to Revision 11 (EV-1, windows, forbidden periods, cooldown, overlap, all 49 test lines); 52 test IDs and COUNT 35 / PERFORMANCE 17; the 37 numeric v12 constants; `lock_files` (empty list); `lock_records_after_lock_only`; record names, paths and no-overwrite statements; §0.1 rows other than the three marked ones; decisions of revisions 3 to 11; v12 LOCKED files and records.

## 3. OPEN
None found. The targeting rule now names no revision as a target or an excluded file in §15 or in the JSON.

## 4. Not done
No LOCK, no hash of any v13 file, no archive copy, lock record, side file or hash-history entry, no commit, no stage, no code or test run, no data read, no COUNT, PERFORMANCE, backtest or simulation, no production or live area. No new revision was started.
