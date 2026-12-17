# H1 v13 revision 12: summary (PREPARED / NOT LOCKED)

OPEN-R11-1: the fixed Not-LOCK-targets list is removed (§15) and JSON `not_targets` is an empty list. The §15 rule now also says: only files named by the user with full name and path in a separate, explicit LOCK approval can be targets; earlier target or exclusion decisions do not replace a new approval; no file is automatically a target or excluded.
OPEN-R11-2: rows V13-Q3, V13-R1, V13-S1 are kept and marked SUPERSEDED (V13-T1 is the valid rule, extended by V13-U1); their wording is unchanged.

Modified: `H1_PROTOCOL_V13_REV12_DRAFT.md` (title, status, companion line, intro, §0.1 rows Q3, R1, S1 marker prefix and new rows U1, U2, §0.3, §15); `h1_protocol_constants_v13_rev12_draft.json` (`revision`, `lock_targets`, `open_items_v13`). §1–§14 unchanged.
Unchanged: 52 test IDs, COUNT 35 / PERFORMANCE 17, 37 numeric constants, EV-1, windows, forbidden periods, cooldown and overlap rules, record names and paths, Rev 3 to 11 decisions.
OPEN: none. Nothing committed or staged; no new revision started.
