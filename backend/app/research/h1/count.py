"""H1 COUNT aşaması (protokol §9): olayları ve ret nedenlerini SAYAR; çıkış, P&L, net/brüt R, kazanç oranı, PF, MFE/MAE, kontrol, spread dağılım istatistiği YOKTUR.
Girdi bellekteki sentetik/yüklenmiş seri nesneleridir; bu modül dosya açmaz, ağa bağlanmaz, emir vermez. Gerçek veri yükleyici ayrı onay konusudur."""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Mapping, Sequence

from .bars import Bar1m, Series5m
from .constants import AGE_FOOTNOTE, FUNDING_REASONS, FUNDING_UNKNOWN_THRESHOLD_DEN, FUNDING_UNKNOWN_THRESHOLD_NUM, PROTOCOL_ID, REJECTION_LABELS
from .events import CANCELLED, EXPIRED, LATE, NO_DATA, TRIGGERED, EventRecord, RunResult, event_day, run_events
from .funding import interval_stats, normalize_rows
from .gates import GateOutcome, evaluate_gates
from .history import HistoryInfo, gaps_over_24h
from .spread import MinuteSpread
from .windows import Phase, assert_not_never_read, assert_readable, ensure_phase_open

UTC = timezone.utc


class InvalidRun(Exception):
    """Değişmez ihlali (INV-F1…F5, kimlik tekrarı, yasaklı okuma): sonuçlar atılır (protokol §6, §14)."""


@dataclass
class SymbolInput:
    symbol: str
    bars_1m: Mapping[int, Bar1m]
    history: HistoryInfo
    funding_rows: Sequence[Sequence[float]]            # (calc_time_ms, oran, aralık_saat)
    funding_file_present: bool = True
    spread_minutes: dict[int, MinuteSpread] | None = None   # yalnız DEV


@dataclass
class CountOutput:
    report: dict
    apop_identities: list[str] | None                  # yalnız DEV
    candidate_identities: list[str] | None             # yalnız DEV
    debug: dict = field(default_factory=dict)          # bellek içi (rapora girmez): olay akışı ve kapı sonuçları


# Örnek kriterleri (§13): (id, alan, eşik, yön)
CRITERIA = {
    "DEV": (("D1", "candidates", 1500, ">="), ("D2", "candidate_days", 120, ">="), ("D3", "symbols_ge30", 8, ">="), ("D4", "max_share_pct", 25, "<=")),
    "VAL": (("V1", "candidates", 3000, ">="), ("V2", "candidate_days", 250, ">="), ("V3", "max_share_pct", 20, "<=")),
    "FINAL": (("F1", "candidates", 5400, ">="), ("F2", "candidate_days", 100, ">="), ("F3", "max_share_pct", 15, "<=")),
}


_day = event_day      # v13 §5.3 "Event day": entry_ms'in UTC tarihi (tek tanım, events.event_day)


def _month(ms: int) -> str:
    return datetime.fromtimestamp(ms / 1000, UTC).strftime("%Y-%m")


def _cell(num: int, den: int):
    """Oran hücresi: payda 0 → 'n/a' (asla %0 değil)."""
    return "n/a" if den == 0 else {"num": num, "den": den, "pct": round(100.0 * num / den, 6)}


def funding_status(checked: int, no_data: int) -> str:
    """Pencere funding durumu (§6): payda 0 → NO_FUNDING_SAMPLE; oran > %10 → FUNDING_UNKNOWN_HIGH (tam sayı karşılaştırması); aksi OK (tam %10 dahil)."""
    if checked == 0:
        return "NO_FUNDING_SAMPLE"
    if no_data * FUNDING_UNKNOWN_THRESHOLD_DEN > checked * FUNDING_UNKNOWN_THRESHOLD_NUM:
        return "FUNDING_UNKNOWN_HIGH"
    return "OK"


def sample_criteria(phase_name: str, n_cand: int, candidate_days: int, symbols_ge30: int, max_symbol_n: int) -> dict:
    """D1–D4 / V1–V3 / F1–F3 (§13), YALNIZ aday işlemler üzerinde. En büyük sembol payı tam sayı karşılaştırmasıyla (≤ eşik dahil); n_cand = 0 → geçmez."""
    metrics = dict(candidates=n_cand, candidate_days=candidate_days, symbols_ge30=symbols_ge30)
    out = {}
    for cid, field_name, thr, op in CRITERIA[phase_name]:
        if field_name == "max_share_pct":
            ok = n_cand > 0 and max_symbol_n * 100 <= thr * n_cand
            val = _cell(max_symbol_n, n_cand)
        else:
            val = metrics[field_name]
            ok = val >= thr
        out[cid] = dict(value=val, threshold=thr, op=op, pass_=bool(ok))
    return out


def decide_result(phase_name: str, criteria: dict, f_status: str) -> str:
    """COUNT sonucu (§9): COUNT_PASS | COUNT_PASS_FUNDING_FLAG | INSUFFICIENT_SAMPLE_<phase>. NO_FUNDING_SAMPLE ile geçiş imkânsızdır (INVALID_RUN)."""
    all_pass = all(v["pass_"] for v in criteria.values())
    if all_pass and f_status == "NO_FUNDING_SAMPLE":
        raise InvalidRun("NO_FUNDING_SAMPLE ile COUNT_PASS mümkün değil")
    if not all_pass:
        return f"INSUFFICIENT_SAMPLE_{phase_name}"
    return "COUNT_PASS_FUNDING_FLAG" if f_status == "FUNDING_UNKNOWN_HIGH" else "COUNT_PASS"


def funding_invariants(checked: int, no_data: int, window: int, passed: int, n_cand: int) -> dict[str, bool]:
    """INV-F1…F5 (§6). INV-F4 (oran yalnız payda > 0 iken yazılır) biçim kuralıdır: `_cell` payda 0'da 'n/a' verir; burada payda 0 iken aday 0 olmalıdır."""
    return {
        "INV-F1": checked == no_data + window + passed and min(checked, no_data, window, passed) >= 0,
        "INV-F2": n_cand == passed,
        "INV-F3": checked != 0 or n_cand == 0,
        "INV-F4": _cell(no_data, checked) == "n/a" if checked == 0 else isinstance(_cell(no_data, checked), dict),
        "INV-F5": n_cand <= checked,
    }


def verify_identity_reproduction(recorded: Sequence[str], rederived: Sequence[str]) -> None:
    """EV-1/EV-2 (§7): COUNT'un kaydettiği kimlik listesi, yeniden türetilenle TAM aynı olmalıdır; eksik/fazla/değişmiş kimlik → InvalidRun."""
    if list(recorded) != list(rederived) or sorted(recorded) != list(recorded):
        raise InvalidRun("kimlik listeleri birebir aynı değil")


def sha256_text(lines: Sequence[str]) -> str:
    return hashlib.sha256(("\n".join(lines) + "\n").encode("utf-8")).hexdigest()


def serialize_report(report: dict) -> bytes:
    """Kanonik JSON (sıralı anahtarlar, sabit ayraçlar): rapor hash'i buradan hesaplanır."""
    return json.dumps(report, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def report_sha256(report: dict) -> str:
    return hashlib.sha256(serialize_report(report)).hexdigest()


def _assert_inputs_readable(phase: Phase, inp: SymbolInput) -> None:
    if inp.bars_1m:
        lo, hi = min(inp.bars_1m), max(inp.bars_1m)
        assert_readable(phase, lo)
        assert_readable(phase, hi)
    for row in inp.funding_rows:
        assert_not_never_read(int(row[0]))


def run_count(phase: Phase, inputs: Sequence[SymbolInput], expected_symbols: Sequence[str], a_spread_bp: float | None = None,
              a_spread_freeze_sha256: str | None = None, lock_hashes: Mapping[str, str] | None = None) -> CountOutput:
    ensure_phase_open(phase, a_spread_bp)
    if phase.spread_mode == "ASSUMED" and not a_spread_freeze_sha256:
        raise InvalidRun("A_spread dondurma kaydının SHA-256'sı yok")
    expected = set(expected_symbols)
    names = [i.symbol for i in inputs]
    if len(set(names)) != len(names) or not set(names) <= expected:
        raise InvalidRun("sembol listesi dışı veya yinelenen girdi")
    inputs = sorted(inputs, key=lambda i: i.symbol)

    totals = dict(bursts=0, triggered=0, blocked_by_cooldown=0, expired=0, cancelled=0, late=0, pending_ended_no_data=0, unresolved_at_window_end=0)
    rejections = {k: 0 for k in REJECTION_LABELS}
    cand_sym: dict[str, int] = {}
    cand_day: dict[str, int] = {}
    cand_month: dict[str, int] = {}
    trig_days: set[str] = set()
    funding_cnt = dict(checked=0, no_data=0, window=0, passed=0)
    f_sym: dict[str, dict] = {}
    f_month: dict[str, dict] = {}
    f_reason = {r: 0 for r in FUNDING_REASONS}
    history_rows, interval_rows, hist_rej = [], {}, {}
    apop: list[str] = []
    cands: list[str] = []
    triggered_ids: list[str] = []
    debug_events: dict[str, list] = {}
    n_cand = 0

    for inp in inputs:
        _assert_inputs_readable(phase, inp)
        sr = Series5m(inp.bars_1m)
        res: RunResult = run_events(inp.symbol, sr, phase)
        norm = normalize_rows(inp.funding_rows)
        totals["bursts"] += len(res.events)
        totals["blocked_by_cooldown"] += res.blocked_by_cooldown
        totals["unresolved_at_window_end"] += res.unresolved_at_window_end
        sym_trig = sym_age = sym_unk = 0
        fs = f_sym.setdefault(inp.symbol, dict(checked=0, no_data=0, window=0, passed=0))
        outcomes: list[tuple[EventRecord, GateOutcome | None]] = []
        for ev in res.events:
            if ev.outcome == CANCELLED:
                totals["cancelled"] += 1
            elif ev.outcome == EXPIRED:
                totals["expired"] += 1
            elif ev.outcome == LATE:
                totals["late"] += 1
            elif ev.outcome == NO_DATA:
                totals["pending_ended_no_data"] += 1
            if ev.outcome != TRIGGERED:
                outcomes.append((ev, None))
                continue
            totals["triggered"] += 1
            sym_trig += 1
            triggered_ids.append(ev.identity)
            trig_days.add(_day(ev.entry_ms))
            g = evaluate_gates(ev, sr, phase, inp.history, norm, inp.funding_file_present, inp.spread_minutes, a_spread_bp)
            outcomes.append((ev, g))
            mo = _month(ev.entry_ms)
            fm = f_month.setdefault(mo, dict(checked=0, no_data=0, window=0, passed=0))
            if g.label is not None:
                rejections[g.label] += 1
            if g.label == "AGE_LT_30":
                sym_age += 1
            if g.label == "HISTORY_UNKNOWN":
                sym_unk += 1
            if phase.spread_mode == "MEASURED" and g.passed_g1_g4:
                apop.append(ev.identity)
            if g.passed_g1_g7:
                for d in (funding_cnt, fs, fm):
                    d["checked"] += 1
                if g.label == "NO_FUNDING_DATA":
                    for d in (funding_cnt, fs, fm):
                        d["no_data"] += 1
                    f_reason[g.funding_reason] += 1
                elif g.label == "FUNDING_WINDOW":
                    for d in (funding_cnt, fs, fm):
                        d["window"] += 1
                else:
                    for d in (funding_cnt, fs, fm):
                        d["passed"] += 1
            if g.label is None:
                n_cand += 1
                cands.append(ev.identity)
                cand_sym[inp.symbol] = cand_sym.get(inp.symbol, 0) + 1
                cand_day[_day(ev.entry_ms)] = cand_day.get(_day(ev.entry_ms), 0) + 1
                cand_month[mo] = cand_month.get(mo, 0) + 1
        debug_events[inp.symbol] = outcomes
        h = inp.history
        history_rows.append(dict(symbol=inp.symbol, earliest_file_month=h.earliest_file_month, first_bar_ms=h.first_bar_ms if h.status == "KNOWN_FROM_ARCHIVE" else "UNKNOWN",
                                 first_bar_in_file_month=h.first_bar_in_file_month, archive_months_present=h.archive_months_present,
                                 gaps_over_24h_in_1m_series=gaps_over_24h(inp.bars_1m), status=h.status,
                                 flag="ARCHIVE_FIRST_MONTH" if h.archive_first_month_flag else None))
        hist_rej[inp.symbol] = dict(AGE_LT_30=sym_age, HISTORY_UNKNOWN=sym_unk, triggered_events=sym_trig,
                                    AGE_LT_30_share_of_triggered=_cell(sym_age, sym_trig), HISTORY_UNKNOWN_share_of_triggered=_cell(sym_unk, sym_trig))
        interval_rows[inp.symbol] = interval_stats(norm, phase.read_from_ms, phase.end_excl_ms)

    ids = triggered_ids
    if len(set(ids)) != len(ids):
        raise InvalidRun("olay kimliği yinelendi (symbol|entry_ms|side tekil olmalı)")

    # --- funding sayıları ve değişmezler (INV-F1…F5), her COUNT'ta rapor yazılmadan önce
    c = funding_cnt
    inv = funding_invariants(c["checked"], c["no_data"], c["window"], c["passed"], n_cand)
    if not all(inv.values()):
        raise InvalidRun(f"funding değişmezi ihlali: {inv}")
    f_status = funding_status(c["checked"], c["no_data"])
    max_n = max(cand_sym.values()) if cand_sym else 0
    criteria = sample_criteria(phase.name, n_cand, len(cand_day), sum(1 for v in cand_sym.values() if v >= 30), max_n)
    result = decide_result(phase.name, criteria, f_status)

    def fcells(d):
        return dict(N_funding_checked=d["checked"], N_NO_FUNDING_DATA=d["no_data"], N_FUNDING_WINDOW=d["window"], N_funding_passed=d["passed"],
                    unknown_ratio=_cell(d["no_data"], d["checked"]))

    report = dict(
        protocol_id=PROTOCOL_ID, stage="COUNT", phase=phase.name, spread_mode=phase.spread_mode,
        lock_hashes=dict(sorted((lock_hashes or {}).items())),
        a_spread_freeze_sha256=a_spread_freeze_sha256,
        window=dict(start_ms=phase.start_ms, end_excl_ms=phase.end_excl_ms, read_from_ms=phase.read_from_ms, read_to_ms=phase.read_to_ms),
        symbols=dict(expected=len(expected), provided=len(inputs), missing=sorted(expected - set(names))),
        events={**totals},
        rejections_by_reason=rejections,
        candidates=n_cand,
        candidates_by_symbol=dict(sorted(cand_sym.items())), candidates_by_day=dict(sorted(cand_day.items())), candidates_by_month=dict(sorted(cand_month.items())),
        distinct_candidate_days=len(cand_day), distinct_triggered_days=len(trig_days),
        funding=dict(
            status=f_status, window=fcells(c), invariants=inv,
            candidates=n_cand,
            by_symbol={k: fcells(v) for k, v in sorted(f_sym.items())},
            by_month={k: fcells(v) for k, v in sorted(f_month.items())},
            by_reason={r: dict(count=f_reason[r], share_of_checked=_cell(f_reason[r], c["checked"])) for r in FUNDING_REASONS},
            interval_stats=dict(sorted(interval_rows.items())),
        ),
        history_status=sorted(history_rows, key=lambda r: r["symbol"]),
        history_rejections=dict(sorted(hist_rej.items())),
        footnotes=[AGE_FOOTNOTE],
        sample_criteria=criteria,
        result=result,
    )
    apop_sorted = cands_sorted = None
    if phase.spread_mode == "MEASURED":
        apop_sorted, cands_sorted = sorted(apop), sorted(cands)
        report["dev"] = dict(n_apop=len(apop_sorted), no_spread=rejections["NO_SPREAD"],
                             apop_identities_sha256=sha256_text(apop_sorted), candidate_identities_sha256=sha256_text(cands_sorted))
    return CountOutput(report, apop_sorted, cands_sorted, dict(events=debug_events, triggered_identities=sorted(triggered_ids)))
