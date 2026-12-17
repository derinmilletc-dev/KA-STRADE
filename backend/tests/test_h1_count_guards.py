"""H1 COUNT: funding takvimi/nedenleri, listeleme yaşı, spread dakika kuralı, pencere ve yasaklı tarih korumaları, kilit/sabit doğrulaması,
ağ/emir yokluğu. Yalnız SENTETİK veri; piyasa verisi okunmaz, ağ ve Binance kullanılmaz."""
import ast
import json
import random
import re
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

import pytest

from app.research.c20 import sim as c20sim
from app.research.h1 import constants as K
from app.research.h1 import count as C
from app.research.h1 import windows as W
from app.research.h1.funding import as_c20_view, funding_gate, interval_stats, normalize_rows, unknown_reason
from app.research.h1.history import HistoryInfo, age_gate, classify_history, gaps_over_24h
from app.research.h1.spread import MinuteSpread, entry_spread_bp, reduce_ticks_to_minute
from h1_synth import Synth, funding_rows, history_ok, make_input, make_phase

H = 3_600_000
FEAS = Path(__file__).resolve().parents[1] / "studies" / "feasibility"
PKG = Path(__file__).resolve().parents[1] / "app" / "research" / "h1"


def ms(y, m, d, hh=0, mm=0):
    return int(datetime(y, m, d, hh, mm, tzinfo=timezone.utc).timestamp() * 1000)


# ------------------------------------------------------------------ funding (§6)
def rows8(last_settle, n=4, iv_h=8):
    return [(last_settle - k * iv_h * H, 0.0001, iv_h) for k in range(n - 1, -1, -1)]


def test_funding_reasons_are_exhaustive_and_each_reproducible():
    at = 10 * 8 * H
    good = normalize_rows(rows8(at - 3 * H))
    assert unknown_reason(good, True, at) is None
    assert unknown_reason(good, False, at) == "NO_FILE"
    assert unknown_reason(normalize_rows(rows8(at - 3 * H, n=1)), True, at) == "FEWER_THAN_2_ROWS"
    assert unknown_reason(normalize_rows(rows8(at - 3 * H, iv_h=3)), True, at) == "INTERVAL_NOT_IN_1_2_4_8"
    mixed = rows8(at - 3 * H)[:-1] + [(at - 3 * H, 0.0001, 4)]
    assert unknown_reason(normalize_rows(mixed), True, at) == "INTERVAL_INCONSISTENT"
    gap = [(at - 3 * H - 16 * H, 0.0001, 8), (at - 3 * H, 0.0001, 8)]                      # eksik kayıt: fark 16s ≠ 8s
    assert unknown_reason(normalize_rows(gap), True, at) == "ROW_GAP"
    assert unknown_reason(normalize_rows(rows8(at - 8 * H)), True, at) == "STALE"          # son uzlaşmadan bu yana tam bir aralık geçti
    assert set(K.FUNDING_REASONS) == {"NO_FILE", "FEWER_THAN_2_ROWS", "INTERVAL_NOT_IN_1_2_4_8", "INTERVAL_INCONSISTENT", "ROW_GAP", "STALE"}


def test_funding_reason_exists_exactly_when_c20_calendar_is_unknown():
    """Neden etiketi C20 `funding_schedule_at` ile birebir örtüşür (kapı sonucunu değiştirmez): rastgele sentetik satırlarla."""
    rnd = random.Random(5)
    for _ in range(400):
        iv = rnd.choice([1, 2, 3, 4, 8])
        n = rnd.randint(0, 5)
        t0 = rnd.randint(50, 200) * H
        rows = []
        t = t0
        for _k in range(n):
            rows.append((t + rnd.choice([0, 1]), 0.0001, rnd.choice([iv, iv, iv, 4])))   # +1 ms ofset ve ara sıra farklı aralık
            t += iv * H * rnd.choice([1, 1, 1, 2])
        at = (rows[-1][0] if rows else t0) + rnd.randint(-2 * H, 10 * H)
        norm = normalize_rows(rows)
        known = c20sim.funding_schedule_at(as_c20_view(norm), at) is not None
        reason = unknown_reason(norm, True, at)
        assert known == (reason is None), (rows, at, reason)


def test_funding_gate_boundary_settlement_exactly_at_hold_end_is_inside():
    entry = 100 * H
    inside = normalize_rows(funding_rows(entry, next_in_min=60))                      # sonraki uzlaşma = entry + 60 dk → pencerede
    assert funding_gate(inside, True, entry, entry)[0] == "FUNDING_WINDOW"
    after = normalize_rows([(r[0] + 1000, r[1], r[2]) for r in funding_rows(entry, next_in_min=60)])   # 1 sn sonra → pencere dışı
    assert funding_gate(after, True, entry, entry)[0] == "PASS"
    assert funding_gate(normalize_rows(funding_rows(entry, next_in_min=1)), True, entry, entry)[0] == "FUNDING_WINDOW"
    assert funding_gate(normalize_rows(funding_rows(entry, next_in_min=300)), True, entry, entry) == ("PASS", None)
    assert funding_gate((), False, entry, entry) == ("NO_FUNDING_DATA", "NO_FILE")


def test_funding_uses_only_rows_up_to_decision_and_1ms_offset_and_all_intervals():
    entry = 100 * H
    base = funding_rows(entry, next_in_min=300)
    future = (entry + 1, 0.0001, 8)
    assert funding_gate(normalize_rows(base[:1] + [future]), True, entry, entry)[0] == "NO_FUNDING_DATA"      # gelecek kayıt takvimi kurmaz
    off = [(r[0] + 1, r[1], r[2]) for r in base]                                                                # arşivdeki +1 ms
    assert funding_gate(normalize_rows(off), True, entry, entry)[0] == "PASS"
    for iv in (1, 2, 4, 8):
        last = entry - 10 * 60_000
        rows = [(last - k * iv * H, 0.0001, iv) for k in range(3, -1, -1)]
        expected = "FUNDING_WINDOW" if iv * 60 - 10 <= 60 else "PASS"        # sonraki uzlaşma = entry + (iv·60 − 10) dk
        assert funding_gate(normalize_rows(rows), True, entry, entry)[0] == expected, iv
        assert unknown_reason(normalize_rows(rows), True, entry) is None
    # aralık değişimi: değişimden hemen sonra takvim bilinmez (iki ardışık kayıt aynı aralık olana kadar)
    changed = rows8(entry - 4 * H)[:-1] + [(entry - 4 * H, 0.0001, 4)]
    assert unknown_reason(normalize_rows(changed), True, entry) == "INTERVAL_INCONSISTENT"


def test_funding_interval_statistics_descriptive():
    rows = normalize_rows(rows8(10 * 8 * H, n=3) + [(10 * 8 * H + 4 * H, 0.0001, 4)])
    st = interval_stats(rows, 0, 10 ** 12)
    assert st["rows"] == 4 and st["interval_changes"] == 1 and st["rows_by_interval_hours"] == {"4": 1, "8": 3}


# ------------------------------------------------------------------ listeleme yaşı (§4.1)
def test_history_classification_never_assumes_old():
    m0, m1 = ms(2023, 1, 1), ms(2023, 2, 1)
    assert classify_history(True, True, True, m0 + 60_000, m0, m1) == ("KNOWN_FROM_ARCHIVE", m0 + 60_000)
    assert classify_history(False, True, True, m0, m0, m1) == ("UNKNOWN_NO_FILE", None)
    assert classify_history(True, True, False, m0, m0, m1) == ("UNKNOWN_CHECKSUM", None)
    assert classify_history(True, True, None, m0, m0, m1) == ("UNKNOWN_CHECKSUM", None)           # doğrulanamayan 'geçti' sayılmaz
    assert classify_history(True, False, True, None, m0, m1) == ("UNKNOWN_UNREADABLE", None)
    assert classify_history(True, True, True, None, m0, m1) == ("UNKNOWN_UNREADABLE", None)       # boş ilk satır
    assert classify_history(True, True, True, m1, m0, m1)[0] == "UNKNOWN_BAD_TIMESTAMP"            # dosyanın ayı dışında (üst sınır hariç)
    assert classify_history(True, True, True, m0 - 1, m0, m1)[0] == "UNKNOWN_BAD_TIMESTAMP"


def test_age_gate_boundaries_and_separate_labels():
    first = 1_000_000_000_000
    info = history_ok(first_bar_ms=first)
    day = 86_400_000
    assert age_gate(info, first + 30 * day, 30) is None                      # tam 30 gün: geçer (≥ 30)
    assert age_gate(info, first + 30 * day - 1, 30) == "AGE_LT_30"
    assert age_gate(info, first - 1, 30) == "AGE_LT_30"
    unk = HistoryInfo("X", "UNKNOWN_UNREADABLE", None, "2023-01", None, 0)
    assert age_gate(unk, first + 999 * day, 30) == "HISTORY_UNKNOWN"        # bilinmeyen ASLA yeterince eski değil
    with pytest.raises(ValueError):
        HistoryInfo("X", "KNOWN_FROM_ARCHIVE", None, None, None, 0)
    with pytest.raises(ValueError):
        HistoryInfo("X", "UNKNOWN_NO_FILE", 5, None, None, 0)
    with pytest.raises(ValueError):
        HistoryInfo("X", "MADE_UP", None, None, None, 0)
    assert set(K.HISTORY_STATUSES) == {"KNOWN_FROM_ARCHIVE", "UNKNOWN_NO_FILE", "UNKNOWN_UNREADABLE", "UNKNOWN_BAD_TIMESTAMP", "UNKNOWN_CHECKSUM"}


def test_history_table_rejection_split_and_footnote_in_report():
    I = 1500
    rows = []
    for name, kind in (("AAAUSDT", "AGE"), ("BBBUSDT", "UNK"), ("CCCUSDT", "FLAG")):
        s = Synth(1700)
        s.burst(I, up=True)
        for k in range(I + 1, I + 9):
            s.quiet(k, s.bars[k - 1][3])
        s.fade(I + 1, up=True)
        e = s.close_ms(I + 1)
        if kind == "AGE":
            h = history_ok(name, e - 5 * 86_400_000)
        elif kind == "UNK":
            h = HistoryInfo(name, "UNKNOWN_NO_FILE", None, None, None, 0)
        else:
            h = HistoryInfo(name, "KNOWN_FROM_ARCHIVE", 0, "2019-12", True, 40, archive_first_month_flag=True)
        rows.append(make_input(s, symbol=name, history=h, funding_entry_ms=e, spread={e - 60_000: MinuteSpread(20, e - 100, 1.0)}))
    out = C.run_count(make_phase(s, 1460, mode="MEASURED"), rows, [r.symbol for r in rows])
    rep = out.report
    assert rep["rejections_by_reason"]["AGE_LT_30"] == 1 and rep["rejections_by_reason"]["HISTORY_UNKNOWN"] == 1      # ayrı etiketler, toplanmaz
    tab = {r["symbol"]: r for r in rep["history_status"]}
    assert tab["BBBUSDT"]["first_bar_ms"] == "UNKNOWN" and tab["BBBUSDT"]["status"] == "UNKNOWN_NO_FILE"
    assert tab["CCCUSDT"]["flag"] == "ARCHIVE_FIRST_MONTH" and rep["candidates"] == 1                                    # bayrak yalnız bilgi: kapı sonucu değişmez
    assert set(tab["AAAUSDT"]) == {"symbol", "earliest_file_month", "first_bar_ms", "first_bar_in_file_month", "archive_months_present",
                                   "gaps_over_24h_in_1m_series", "status", "flag"}
    assert rep["history_rejections"]["AAAUSDT"]["AGE_LT_30"] == 1 and rep["history_rejections"]["BBBUSDT"]["HISTORY_UNKNOWN"] == 1
    assert rep["footnotes"] == [K.AGE_FOOTNOTE]


def test_gaps_over_24h_counts_observed_facts_only():
    t1 = 60_000
    bars = {0: 1, t1: 1, t1 + 86_400_001: 1, t1 + 86_400_001 + 86_400_000: 1}     # ilk boşluk > 24 sa, ikincisi tam 24 sa (> değil)
    assert gaps_over_24h(bars) == 1
    assert gaps_over_24h({0: 1, 60_000: 1}) == 0


# ------------------------------------------------------------------ spread dakika kuralı (§7)
def test_minute_spread_reduction_validity_and_formula():
    m = 1_000_000 * 60_000
    ticks = [(m + 1_000, 99.99, 100.01), (m + 2_000, 100.0, 100.0), (m + 3_000, 100.0, 99.9), (m + 4_000, 0.0, 1.0),
             (m - 1, 99.99, 100.01), (m + 60_000, 99.99, 100.01), (m + 5_000, 99.98, 100.02)]
    r = reduce_ticks_to_minute(m, ticks)
    assert r.n_valid == 2 and r.last_valid_event_ms == m + 5_000                    # kilitli/ters/0 bid ve dakika dışı tikler geçersiz
    assert r.median_bp == pytest.approx((1e4 * 0.02 / 100.0 + 1e4 * 0.04 / 100.0) / 2)
    assert reduce_ticks_to_minute(m, []) == MinuteSpread(0, None, None)


def test_entry_spread_requires_10_ticks_and_fresh_last_tick():
    e = 5_000_000 * 60_000
    tab = {e - 60_000: MinuteSpread(10, e - 10_000, 1.5)}
    assert entry_spread_bp(tab, e) == 1.5
    assert entry_spread_bp({e - 60_000: MinuteSpread(9, e - 1, 1.5)}, e) is None
    assert entry_spread_bp({e - 60_000: MinuteSpread(10, e - 10_001, 1.5)}, e) is None
    assert entry_spread_bp({e - 120_000: MinuteSpread(10, e - 1, 1.5)}, e) is None          # yanlış dakika
    assert entry_spread_bp(None, e) is None


# ------------------------------------------------------------------ pencereler ve yasaklı tarihler (§2)
def test_phase_windows_match_protocol_dates():
    assert (W.DEV.start_ms, W.DEV.end_excl_ms, W.DEV.read_from_ms) == (ms(2023, 5, 16), ms(2024, 3, 31), ms(2023, 5, 1))
    assert (W.VAL.start_ms, W.VAL.end_excl_ms) == (ms(2024, 4, 2), ms(2025, 3, 1))
    assert (W.FINAL.start_ms, W.FINAL.end_excl_ms, W.FINAL.read_from_ms) == (ms(2025, 10, 6), ms(2026, 3, 1), ms(2025, 10, 1))
    assert W.DEV.spread_mode == "MEASURED" and W.VAL.spread_mode == W.FINAL.spread_mode == "ASSUMED"
    assert W.decision_allowed(W.DEV, ms(2023, 5, 16)) and not W.decision_allowed(W.DEV, ms(2023, 5, 16) - 1)
    assert W.decision_allowed(W.DEV, ms(2024, 3, 31) - 1) and not W.decision_allowed(W.DEV, ms(2024, 3, 31))          # gömme günü karar yok
    assert not W.decision_allowed(W.VAL, ms(2024, 4, 1)) and W.decision_allowed(W.VAL, ms(2024, 4, 2))
    assert not W.decision_allowed(W.FINAL, ms(2025, 10, 5)) and W.decision_allowed(W.FINAL, ms(2025, 10, 6))
    assert W.decision_allowed(W.FINAL, ms(2026, 2, 28, 23, 55)) and not W.decision_allowed(W.FINAL, ms(2026, 3, 1))


def test_forbidden_ranges_are_never_readable_in_any_phase():
    forbidden = [ms(2025, 3, 1), ms(2025, 6, 15), ms(2025, 9, 30, 23, 59), ms(2026, 3, 1), ms(2026, 4, 10), ms(2026, 7, 1), ms(2026, 10, 15), ms(2026, 11, 10), ms(2027, 1, 1)]
    for ph in W.PHASES.values():
        for t in forbidden:
            with pytest.raises(W.ForbiddenRead):
                W.assert_readable(ph, t)
    with pytest.raises(W.ForbiddenRead):
        W.assert_readable(W.DEV, ms(2023, 4, 30, 23, 59))               # DEV ısınma başlangıcından önce
    with pytest.raises(W.ForbiddenRead):
        W.assert_readable(W.DEV, ms(2024, 3, 31))                       # DEV gömme günü okunmaz
    W.assert_readable(W.DEV, ms(2023, 5, 1))
    W.assert_readable(W.VAL, ms(2024, 3, 31))
    with pytest.raises(W.ForbiddenRead):
        W.assert_readable(W.FINAL, ms(2025, 9, 30, 23, 59))             # eylül 2025 (C20 TRAIN) hiç okunmaz
    W.assert_readable(W.FINAL, ms(2025, 10, 1))
    W.assert_readable(W.FINAL, ms(2026, 2, 28, 23, 59))


def test_run_count_refuses_bars_or_funding_in_forbidden_ranges():
    s = Synth(1700, t0=ms(2025, 5, 1))                                  # C20 TRAIN ayları: yasak
    inp = make_input(s)
    with pytest.raises(W.ForbiddenRead):
        C.run_count(W.DEV, [inp], ["SYMUSDT"])
    s2 = Synth(1700)
    inp2 = make_input(s2)
    inp2.funding_rows = [(ms(2026, 4, 1), 0.0001, 8)]
    with pytest.raises(W.ForbiddenRead):
        C.run_count(make_phase(s2, 1460, mode="MEASURED"), [inp2], ["SYMUSDT"])


def test_symbol_lists_load_from_verified_file_with_expected_sizes():
    for ph, n in ((W.DEV, 14), (W.VAL, 31), (W.FINAL, 69)):
        lst = W.load_symbol_list(ph)
        assert len(lst) == n and list(lst) == sorted(lst) and len(set(lst)) == n


# ------------------------------------------------------------------ kilit ve sabitler
V12_FILES = ("H1_PROTOCOL_V12_DRAFT.md", "h1_protocol_constants_v12_draft.json", "h1_symbol_lists_draft.json", "h1-protocol-v12.sha256", "h1-v12-lock-record.json",
             "archive/H1_PROTOCOL_V12_LOCKED.md", "archive/h1_protocol_constants_v12_LOCKED.json")
V13_FILES = ("H1_PROTOCOL_V13_REV12_DRAFT.md", "h1_protocol_constants_v13_rev12_draft.json", "h1-protocol-v13.sha256", "h1-v13-lock-record.json", "h1-hash-history.json",
             "archive/H1_PROTOCOL_V13_LOCKED.md", "archive/h1_protocol_constants_v13_locked.json")
V13_MD = "38021e6bf98f73898e23c34b0dd29716089b874b5b7fe4b0b69486d245d7b5d8"          # h1-v13-lock-record.json (2026-12-17 LOCK)
V13_JSON = "bd785bf32cdfd01a54165228efe0cd866d05dcd77ab6d3c3eb43239cad39525d"


def _copy_lock_files(dst, names=V12_FILES + V13_FILES):
    for name in names:
        (dst / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copy(FEAS / name, dst / name)


def test_lock_is_verified_and_files_unchanged():
    """verify_lock = v13 (Revizyon 12) + v12 kayıtları; ikisi de değişmemiş olmalı (CT/lock koruması)."""
    out = W.verify_lock()
    assert out["H1_PROTOCOL_V13_REV12_DRAFT.md"] == V13_MD and out["h1_protocol_constants_v13_rev12_draft.json"] == V13_JSON
    assert out["archive/H1_PROTOCOL_V13_LOCKED.md"] == V13_MD and out["archive/h1_protocol_constants_v13_locked.json"] == V13_JSON
    assert out["H1_PROTOCOL_V12_DRAFT.md"] == "087300540b07f69122c6b5dac4fab94def5064888abad7db80ad36f733fe7eb4"
    assert out["h1_protocol_constants_v12_draft.json"] == "2a888fae65093e434900d1e3571f31cd9d6045bdf3dae8f2e1a920790ff92cc0"
    assert W.verify_lock_v12()["H1_PROTOCOL_V12_DRAFT.md"] == out["H1_PROTOCOL_V12_DRAFT.md"]       # v12 doğrulaması tek başına da geçer


@pytest.mark.parametrize("victim", ["H1_PROTOCOL_V13_REV12_DRAFT.md", "h1_protocol_constants_v13_rev12_draft.json", "h1-protocol-v13.sha256", "h1-v13-lock-record.json",
                                    "h1-hash-history.json", "archive/H1_PROTOCOL_V13_LOCKED.md", "archive/h1_protocol_constants_v13_locked.json",
                                    "H1_PROTOCOL_V12_DRAFT.md", "h1_protocol_constants_v12_draft.json", "h1_symbol_lists_draft.json", "h1-protocol-v12.sha256"])
def test_lock_mismatch_stops_without_repair(tmp_path, victim):
    _copy_lock_files(tmp_path)
    W.verify_lock(tmp_path)                                             # kopya sağlam
    p = tmp_path / victim
    if victim.endswith(".sha256"):                                      # yan dosyada bir onaltılık rakamı değiştir
        raw = p.read_text(encoding="utf-8")
        p.write_text(("1" if raw[0] != "1" else "2") + raw[1:], encoding="utf-8")
    elif victim == "h1-v13-lock-record.json":                           # ANLAMSAL bozulma: kayıttaki bir hash'in bir hanesi (boşluk eklemek JSON'u değiştirmez)
        rec = json.loads(p.read_text(encoding="utf-8"))
        name = "H1_PROTOCOL_V13_REV12_DRAFT.md"
        rec["files"][name] = ("1" if rec["files"][name][0] != "1" else "2") + rec["files"][name][1:]
        p.write_text(json.dumps(rec, indent=2), encoding="utf-8")
    elif victim == "h1-hash-history.json":                              # ANLAMSAL bozulma: v13 girdisindeki bir hash'in bir hanesi
        hist = json.loads(p.read_text(encoding="utf-8"))
        entry = [h for h in hist["history"] if h["version"] == "h1-post-burst-fade-v13"][0]
        name = "h1_protocol_constants_v13_rev12_draft.json"
        entry["documents"][name] = ("1" if entry["documents"][name][0] != "1" else "2") + entry["documents"][name][1:]
        p.write_text(json.dumps(hist, indent=2), encoding="utf-8")
    else:                                                               # dosya baytlarına bir bayt eklemek SHA-256'yı değiştirir (JSON olmayan/hash'lenen dosyalar)
        p.write_bytes(p.read_bytes() + b" ")
    tampered = p.read_bytes()
    with pytest.raises(W.LockMismatch):
        W.verify_lock(tmp_path)
    assert p.read_bytes() == tampered                                   # düzeltme/onarım yapılmadı


def test_lock_v13_requires_v13_records_and_v12_alone_is_not_enough(tmp_path):
    """v13 kayıtları eksikse (yalnız v12 var) bağlayıcı doğrulama geçmez; v12 kayıtları ise tek başına doğrulanabilir kalır."""
    _copy_lock_files(tmp_path, V12_FILES)
    assert W.verify_lock_v12(tmp_path)
    with pytest.raises(FileNotFoundError):
        W.verify_lock(tmp_path)


def test_lock_v13_rejects_wrong_status_or_missing_history_entry(tmp_path):
    _copy_lock_files(tmp_path)
    rec = tmp_path / "h1-v13-lock-record.json"
    good = rec.read_bytes()
    data = json.loads(good)
    data["status"] = "PREPARED"
    rec.write_text(json.dumps(data), encoding="utf-8")
    with pytest.raises(W.LockMismatch):
        W.verify_lock(tmp_path)
    rec.write_bytes(good)
    W.verify_lock(tmp_path)
    hist = tmp_path / "h1-hash-history.json"
    h = json.loads(hist.read_text(encoding="utf-8"))
    h["history"] = [e for e in h["history"] if e["version"] != "h1-post-burst-fade-v13"]
    hist.write_text(json.dumps(h), encoding="utf-8")
    with pytest.raises(W.LockMismatch):
        W.verify_lock(tmp_path)


def test_lock_v13_checks_are_read_only_and_leave_every_lock_file_byte_identical(tmp_path):
    _copy_lock_files(tmp_path)
    before = {n: (tmp_path / n).read_bytes() for n in V12_FILES + V13_FILES}
    W.verify_lock(tmp_path)
    assert before == {n: (tmp_path / n).read_bytes() for n in V12_FILES + V13_FILES}


def test_hash_history_keeps_v12_entry_and_adds_v13_entry():
    hist = json.loads((FEAS / "h1-hash-history.json").read_text(encoding="utf-8"))["history"]
    assert [h["version"] for h in hist] == ["h1-post-burst-fade-v12", "h1-post-burst-fade-v13"]
    v12 = json.loads((FEAS / "h1-v12-lock-record.json").read_text(encoding="utf-8"))
    assert hist[0]["documents"] == v12["files"] and hist[0]["status"] == "LOCKED"


def test_constants_equal_locked_json_values():
    j = json.loads((FEAS / "archive" / "h1_protocol_constants_v13_locked.json").read_text(encoding="utf-8"))    # kilitli v13 (sayısal sabitler v12 ile aynı)
    assert j["protocol_id"] == K.PROTOCOL_ID
    pairs = {"atr_period": K.ATR_PERIOD, "atr_warmup_bars": K.ATR_WARMUP_BARS, "burst_window_bars": K.BURST_BARS, "burst_move_atr": K.BURST_MOVE_ATR,
             "burst_volume_multiple": K.BURST_VOLUME_MULT, "volume_baseline_windows": K.VOL_BASELINE_WINDOWS, "volume_window_sum_bars": K.VOL_SUM_BARS,
             "burst_close_location_min": K.CLOSE_LOC_MIN, "trigger_wait_bars_max": K.TRIGGER_WAIT_BARS, "max_retrace_before_entry": K.MAX_RETRACE,
             "stop_min_atr": K.STOP_MIN_ATR, "stop_max_atr": K.STOP_MAX_ATR, "min_net_reward_over_risk": K.MIN_NET_RR, "max_hold_minutes": K.MAX_HOLD_MS // 60_000,
             "min_quote_volume_24h_usdt": K.MIN_QV_24H_USDT, "volume_24h_bars": K.QV_24H_BARS, "min_listing_days": K.MIN_LISTING_DAYS, "taker_bps": K.FEE_BP,
             "slippage_bps": K.SLIP_BP, "stop_slippage_multiple": K.STOP_SLIP_MULT}
    for key, val in pairs.items():
        assert j[key] == val, key
    assert j["funding"]["unknown_ratio_rule"]["threshold"] == K.FUNDING_UNKNOWN_THRESHOLD_NUM / K.FUNDING_UNKNOWN_THRESHOLD_DEN
    assert tuple(j["funding"]["unknown_ratio_rule"]["reasons"]) == K.FUNDING_REASONS
    assert K.COOLDOWN_MS == 60 * 60_000 and j["cooldown"].startswith("60 minutes")
    assert K.BASELINE_FIRST_END_OFFSET == 1445 and K.BASELINE_LAST_END_OFFSET == 6 and K.HISTORY_BARS_BEFORE_I == 1450
    assert K.SPREAD_GATE_BP == 4.0 and K.SPREAD_MIN_TICKS == 10 and K.SPREAD_MAX_AGE_MS == 10_000 and K.STOP_ATR == 0.10 and K.TARGET_FRAC == 0.5
    assert j["bootstrap"]["seed"] == 21 and j["spread_assumed_val_final"]["stop"].startswith("A_spread > 4.0")


# ------------------------------------------------------------------ ağ / emir / yasak işlem yokluğu
def test_package_has_no_network_order_or_process_code():
    banned_imports = {"requests", "httpx", "aiohttp", "urllib", "urllib3", "socket", "http", "ftplib", "websocket", "websockets", "ccxt", "binance", "subprocess", "asyncio"}
    banned_text = ("api.binance", "fapi", "/order", "new_order", "create_order", "apikey", "api_key", "secret", "urlopen", "os.system", "subprocess")
    for path in sorted(PKG.glob("*.py")):
        src = path.read_text(encoding="utf-8")
        tree = ast.parse(src)
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                names = [a.name.split(".")[0] for a in node.names]
            elif isinstance(node, ast.ImportFrom) and node.level == 0:
                names = [(node.module or "").split(".")[0]]
            else:
                continue
            assert not (set(names) & banned_imports), (path.name, names)
        low = src.lower()
        assert not [t for t in banned_text if t in low], path.name
        assert not re.search(r"(?<![A-Za-z_])open\(", src), path.name                 # modül dosya açmaz (kilit dosyaları yalnız Path.read_* ile)
    # içe aktarma ağacı: ağ/borsa/emir modülü yok
    code = ("import sys; sys.path.insert(0, '.'); import app.research.h1.count, app.research.h1.windows;"
            "import re; bad=[m for m in sys.modules if re.search(r'binance|ccxt|requests|httpx|aiohttp|urllib3|websocket|broker|exchange', m, re.I)];"
            "print(bad)")
    res = subprocess.run([sys.executable, "-I", "-c", code], cwd=str(PKG.parents[2]), capture_output=True, text=True, timeout=60)
    assert res.stdout.strip() == "[]", res.stdout + res.stderr


def test_module_reads_no_market_data_files_only_lock_files_use_filesystem():
    fs_users = [p.name for p in PKG.glob("*.py") if any(x in p.read_text(encoding="utf-8") for x in ("read_text", "read_bytes", "Path("))]
    assert fs_users == ["windows.py"]


# ------------------------------------------------------------------ rapor kimliği ve sayım tutarlılığı
def test_report_is_deterministic_hashable_and_events_account_identity_holds():
    from test_h1_count_gates import KINDS, dev_run
    a, _ = dev_run(KINDS)
    b, _ = dev_run(KINDS)
    assert C.serialize_report(a.report) == C.serialize_report(b.report) and C.report_sha256(a.report) == C.report_sha256(b.report)
    json.loads(C.serialize_report(a.report))
    ev = a.report["events"]
    # her burst tam bir sonuca sahiptir
    assert ev["bursts"] == ev["triggered"] + ev["cancelled"] + ev["expired"] + ev["late"] + ev["pending_ended_no_data"] + ev["unresolved_at_window_end"]
    # her TRIGGERED olay ya tam bir ret etiketi alır ya aday olur
    assert ev["triggered"] == sum(a.report["rejections_by_reason"].values()) + a.report["candidates"]
    changed = json.loads(C.serialize_report(a.report))
    changed["candidates"] += 1
    assert C.report_sha256(changed) != C.report_sha256(a.report)
    assert a.report["stage"] == "COUNT" and a.report["protocol_id"] == K.PROTOCOL_ID


# ------------------------------------------------------------------ eşik sınırları (tam eşik geçer / en küçük sapma geçmez)
def test_threshold_boundaries_are_inclusive_where_protocol_says_at_least_or_at_most():
    from app.research.h1.events import baseline_median, close_location_ok
    from app.research.h1.gates import liquidity_ok, net_rr_ok, spread_ok
    assert close_location_ok(0.70) and not close_location_ok(0.6999999)
    assert liquidity_ok(10_000_000.0) and not liquidity_ok(9_999_999.99)
    assert spread_ok(4.0) and not spread_ok(4.0000001)
    assert net_rr_ok(1.2, 1.0) and not net_rr_ok(1.1999999, 1.0)
    assert not net_rr_ok(5.0, 0.0) and not net_rr_ok(5.0, -1.0)


def test_baseline_window_is_exactly_1440_sums_ending_i1445_to_i6():
    from app.research.h1.events import baseline_median
    i = 2000
    sum6 = [1.0] * 3000
    for k in range(i - 1445, i - 5):                                   # bitişler i−1445 … i−6 (dahil)
        sum6[k] = 10.0
    assert len([k for k in range(i - 1445, i - 5)]) == 1440
    assert baseline_median(sum6, i) == 10.0
    sum6[i - 1446] = 999.0                                             # pencere dışı değerler medyanı etkilemez
    sum6[i - 5] = 999.0
    sum6[i] = 999.0
    assert baseline_median(sum6, i) == 10.0
    for k in range(i - 1445, i - 1445 + 721):                          # 721 küçük değer → medyan küçük tarafa geçer
        sum6[k] = 2.0
    assert baseline_median(sum6, i) == 2.0
    # 1440 (çift) eleman: iki orta değerin ortalaması
    vals = [0.0] * 3000
    for n, k in enumerate(range(i - 1445, i - 5)):
        vals[k] = float(n)
    assert baseline_median(vals, i) == (719 + 720) / 2


def test_sum6_is_nan_whenever_the_window_touches_a_missing_bar():
    s = Synth(1700)
    gap = 900
    inp = make_input(s, drop_5m=(gap,))
    from app.research.h1.bars import Series5m
    sr = Series5m(inp.bars_1m)
    nan = lambda x: x != x
    assert not sr.is_present(gap)
    for j in range(gap, gap + 6):
        assert nan(sr.sum6[j]), j                                      # eksik mumu içeren 6 pencere
    assert not nan(sr.sum6[gap - 1]) and not nan(sr.sum6[gap + 6])
    assert sr.sum6[gap + 6] == pytest.approx(sum(sr.q[gap + 1:gap + 7]))
