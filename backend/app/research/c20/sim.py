"""C20 scalping simülatörü. Canlı çekirdekle (`farmer_engine.scalp`) AYNI sinyal/kapı/çıkış fonksiyonlarını kullanır.

Modelleme kararları (ön kayıtta sabit; sonuca bakılarak değiştirilmez):
- Karar anı = 5m mum kapanışı. Giriş: 1m mumun AÇILIŞI (`entry_delay_bars` 0 veya 1 dk sonra), son KAPANMIŞ 1m mumla zamanlama kontrolü.
- Aynı 1m mumda hem stop hem hedef değerse STOP sayılır (ambiguous++). Yönetim (başa baş, bayat, zaman) mum KAPANIŞINDA karar verir, bir sonraki mumdan geçerlidir.
- Spread arşivde yok: `spread_bps` SABİT VARSAYIM (duyarlılık raporlanır). Derinlik bilinmiyor: taban kayma. Bu sınırlar raporda yazılır.
- LIMIT girişte kısmi dolum modeli: dolum = min(1, katılım x mum quote hacmi / emir tutarı); %25 altı iptal; fiyat limitin ALTINA (strict) inmeden dolmaz.
- Kontroller: rastgele giriş (aynı sembol, aynı UTC saati, sabit tohum) ve ters yön; ikisi de sinyal ve zamanlamayı atlar, kapılar+plan+çıkış aynıdır.
"""
from __future__ import annotations

import bisect
from datetime import datetime, timezone
import hashlib
import math
import random
from dataclasses import dataclass, field, replace
from typing import Any, Iterable

from app.farmer_engine.scalp import costs, exits, gates, signal, timing
from app.farmer_engine.scalp.features import Frame, contiguous, make_frame, wilder_atr
from app.farmer_engine.scalp.protocol import PROTOCOL_V1, ScalpProtocol

LONG, SHORT = "LONG", "SHORT"
EVENT, RANDOM, REVERSE = "EVENT", "RANDOM", "REVERSE"
HOUR_MS = 3_600_000
FUNDING_HOURS = (1, 2, 4, 8)                 # Binance'te görülen funding aralıkları (saat); başka değer = güvenilir belirlenemedi = bilinmiyor
DAY_MS = 86_400_000
# EK-1 (c20-scalp-onkayit-addendum-1.md) varsayımsal STRES senaryoları: (kimlik, tick_frac, min_notional). Tarihsel Binance kuralı DEĞİL; ana karar testine girmez.
STRESS_SCENARIOS = (("S1_TICK_0.01PCT", 0.0001, 0.0), ("S2_TICK_0.05PCT", 0.0005, 0.0), ("S3_MINNOTIONAL_5", 0.0, 5.0), ("S4_MINNOTIONAL_100", 0.0, 100.0),
                    ("S5_TICK_0.01PCT_MINNOTIONAL_5", 0.0001, 5.0), ("S6_TICK_0.01PCT_MINNOTIONAL_100", 0.0001, 100.0),
                    ("S7_TICK_0.05PCT_MINNOTIONAL_5", 0.0005, 5.0), ("S8_TICK_0.05PCT_MINNOTIONAL_100", 0.0005, 100.0))


@dataclass(frozen=True)
class SimConfig:
    entry_kind: str = costs.MARKET
    entry_delay_bars: int = 0                 # 0 veya 1 (1m)
    spread_bps: float = 2.0                   # VARSAYIM
    extra_slippage_bps: float = 0.0           # duyarlılık (ör. 5)
    margin_usdt: float = 50.0
    leverage: float = 5.0
    max_loss_usdt: float = 1.5
    limit_timeout_bars: int = 2
    tick_frac: float = 0.0                    # EK-1 STRES SENARYOSU: tick = tick_frac x giriş referans fiyatı; 0 = yuvarlama YOK (ana test)
    min_notional: float = 0.0                 # EK-1 STRES SENARYOSU: miktar x dolum fiyatı bunun altındaysa MIN_NOTIONAL reti; 0 = filtre YOK (ana test)
    participation: float = 0.10
    min_fill_fraction: float = 0.25

    def __post_init__(self) -> None:
        if not 0 <= self.entry_delay_bars <= 1:
            raise ValueError("entry_delay_bars 0 veya 1")
        if self.leverage > 5:
            raise ValueError("kaldıraç tavanı 5x")          # canlı sınır korunur


@dataclass(frozen=True)
class SymbolData:
    symbol: str
    f5: Frame
    ctx: signal.Context15
    f1: Frame
    tick: float
    step: float
    funding: tuple[tuple[int, float, int], ...] = ()     # (uzlaşma_ms, oran, aralık_ms) artan; aralık_ms=0: aralık bilinmiyor


def build_symbol_data(symbol: str, rows5: list, rows15: list, rows1: list, tick: float, step: float,
                      funding: Iterable[tuple] = ()) -> SymbolData | None:
    """`funding`: (calc_time_ms, oran, funding_interval_hours) üçlüleri (arşivdeki sütunlar). İki elemanlı (zaman, oran) satırda aralık BİLİNMİYOR sayılır."""
    f5, f15, f1 = make_frame(rows5), make_frame(rows15), make_frame(rows1)
    if f5 is None or f15 is None or f1 is None:
        return None
    # Arşivdeki calc_time bazen uzlaşmadan 1 ms sonradır (…00:00:00.001); saniyeye aşağı yuvarlanır ki 8s ızgarasındaki uzlaşmayla eşleşsin.
    norm = sorted((row[0] - row[0] % 1000, row[1], int(row[2]) * HOUR_MS if len(row) > 2 else 0) for row in funding)
    return SymbolData(symbol, f5, signal.Context15.build(f15), f1, tick, step, tuple(norm))


@dataclass(frozen=True)
class Trade:
    kind: str
    symbol: str
    side: str
    decision_ms: int
    entry_ms: int
    exit_ms: int
    entry: float
    exit: float
    qty: float
    reason: str
    net_usdt: float
    net_r: float
    hold_s: float
    ambiguous: bool
    funding_usdt: float = 0.0


@dataclass(frozen=True)
class Rejected:
    kind: str
    symbol: str
    decision_ms: int
    reason: str


def _base_metrics(f: Frame, i: int) -> dict[str, Any] | None:
    atr = f.atr[i]
    if i < 287 or not math.isfinite(atr) or atr <= 0:
        return None
    return {"atr": atr, "atr_pct": atr / f.c[i], "quote_volume_24h": sum(f.q[i - 287:i + 1]), "close": f.c[i]}


def funding_schedule_at(sd: "SymbolData", at_ms: int) -> tuple[int, int, float] | None:
    """`at_ms` anında BİLİNEN funding takvimi: (son_uzlaşma_ms, aralık_ms, son_oran); aksi halde None (BİLİNMİYOR: tahmin yok, sıfır yok).
    Yalnız `at_ms` veya öncesindeki kayıtlar kullanılır (nedensel). Takvim, sembolün O ANKİ aralığına göre kurulur (1/2/4/8 saat), sabit 8s ızgara DEĞİL:
    sonraki uzlaşma = son_uzlaşma + aralık. Bilinmiyor sayılan durumlar:
      - 2 kayıttan az, aralık sütunu {1,2,4,8} dışında;
      - aralık güvenilir belirlenemedi: son iki kaydın aralık sütunu farklı veya aralarındaki fark aralığa eşit değil (aralık değişimi / eksik kayıt);
      - beklenen kayıt eksik: son uzlaşmadan bu yana en az bir tam aralık geçti ama o uzlaşmanın kaydı yok (veri eski)."""
    k = bisect.bisect_right(sd.funding, at_ms, key=lambda r: r[0]) - 1
    if k < 1:
        return None
    t, rate, iv = sd.funding[k]
    pt, _, piv = sd.funding[k - 1]
    if iv not in tuple(h * HOUR_MS for h in FUNDING_HOURS) or piv != iv or t - pt != iv:
        return None
    if at_ms - t >= iv:
        return None
    return t, iv, rate


def funding_known_rate(sd: "SymbolData", at_ms: int) -> float | None:
    s = funding_schedule_at(sd, at_ms)
    return None if s is None else s[2]


def next_settlement(sd: "SymbolData", at_ms: int) -> int | None:
    """`at_ms` sonrası ilk uzlaşma (kapı bunu 30 dk tutma penceresiyle karşılaştırır); takvim bilinmiyorsa None."""
    s = funding_schedule_at(sd, at_ms)
    return None if s is None else s[0] + s[1]


def hold_settlements(sd: "SymbolData", t_decision_ms: int, entry_ms: int, exit_ms: int) -> list[tuple[int, float]] | None:
    """(giriş, çıkış] içindeki uzlaşmalar [(zaman, oran)]. Kapıyla AYNI takvim: karar anındaki aralıktan beklenen her uzlaşmanın kaydı bulunmalı, yoksa None
    (NO_FUNDING_DATA). Takvim dışı gerçek kayıtlar (aralık değişimi) da (giriş, çıkış] içindeyse nakit akışı olarak EKLENİR."""
    s = funding_schedule_at(sd, t_decision_ms)
    if s is None:
        return None
    actual = {r[0]: r[1] for r in sd.funding if entry_ms < r[0] <= exit_ms}
    t = s[0] + s[1]
    while t <= exit_ms:
        if t > entry_ms and t not in actual:
            return None
        t += s[1]
    return sorted(actual.items())


def funding_cost_usdt(sd: "SymbolData", sign: int, qty: float, fill: float, entry_ms: int, exit_ms: int) -> float:
    """Funding NAKİT AKIŞI, işaretli maliyet (USDT; + = pozisyon öder, − = pozisyon alır). Binance: oran > 0 iken LONG öder SHORT alır;
    oran < 0 iken SHORT öder LONG alır. Ödeme = pozisyon tutarı x oran; (entry_ms, exit_ms] içindeki HER gerçek uzlaşma için bir kez: sign x oran x qty x fill
    (sign +1 long, −1 short). Uzlaşmadaki mark yerine giriş fiyatı kullanılır (yaklaşım, belgede yazılı). Net K/Z'den TEK kez çıkarılır."""
    return sum(sign * rate * qty * fill for t, rate, _ in sd.funding if entry_ms < t <= exit_ms)


def execute(sd: SymbolData, i: int, side: str, kind: str, metrics: dict[str, Any], cfg: SimConfig, p: ScalpProtocol,
            apply_timing: bool, idx1: dict[int, int] | None = None) -> Trade | Rejected:
    f5, f1 = sd.f5, sd.f1
    decision_ms = f5.t[i] + p.bar_ms
    rej = lambda why: Rejected(kind, sd.symbol, decision_ms, why)
    idx1 = idx1 if idx1 is not None else {t: k for k, t in enumerate(f1.t)}
    T = decision_ms + cfg.entry_delay_bars * 60_000
    k_last, k_entry = idx1.get(T - 60_000), idx1.get(T)
    if k_last is None or k_entry is None:
        return rej("NO_1M_DATA")
    s = 1 if side == LONG else -1
    atr = metrics["atr"]
    if apply_timing:
        last = timing.Bar1m(f1.o[k_last], f1.h[k_last], f1.l[k_last], f1.c[k_last])
        why = timing.evaluate_timing(side, f5.c[i], atr, decision_ms, T, f1.o[k_entry], last, p)
        if why != signal.OK:
            return rej(why)
    est_notional = cfg.margin_usdt * cfg.leverage
    next_fund = next_settlement(sd, T)                                   # None = takvim bilinmiyor → kapı NO_FUNDING_DATA ile reddeder
    g = gates.check_entry_gates(signal_metrics=metrics, entry_kind=cfg.entry_kind, order_notional=est_notional, spread_bps=cfg.spread_bps,
                                depth_notional=None, funding_rate=funding_known_rate(sd, T), next_funding_ms=next_fund, now_ms=T, protocol=p)
    if not g.ok:
        return rej(g.reason)
    cost = g.cost
    slip = cost.entry_slippage_bps + cfg.extra_slippage_bps
    exit_slip = cost.exit_slippage_bps + cfg.extra_slippage_bps          # koruyucu stop (kötü an)
    base_slip = costs.expected_slippage_bps(est_notional, None, cfg.spread_bps, p)[0] + cfg.extra_slippage_bps   # TP / zaman çıkışı (normal piyasa emri)
    half = cfg.spread_bps / 2.0
    # ---- giriş dolumu
    ref = f1.o[k_entry]
    frac = 1.0
    start_k = k_entry
    tick = cfg.tick_frac * ref if cfg.tick_frac > 0 else sd.tick           # ana testte sd.tick (yuvarlama kapalı); ek-1 stres senaryosunda fiyatın oranı
    if cfg.entry_kind == costs.LIMIT:
        limit = ref * (1 - s * half / 10_000.0)                      # kendi tarafında bekleyen emir (alışta bid)
        fill = None
        for k in range(k_entry, min(k_entry + cfg.limit_timeout_bars, len(f1))):
            if f1.t[k] != f1.t[k_entry] + (k - k_entry) * 60_000:
                break
            through = f1.l[k] < limit if s > 0 else f1.h[k] > limit
            if through:
                frac = min(1.0, cfg.participation * f1.q[k] / est_notional)
                fill, start_k = limit, k
                break
        if fill is None or frac < cfg.min_fill_fraction:
            return rej("LIMIT_NOT_FILLED")
    else:
        fill = ref * (1 + s * (slip + half) / 10_000.0)
    lo, hi = max(0, i - p.structure_lookback_bars + 1), i + 1
    plan = exits.plan_exit(side=side, entry=fill, atr=atr, recent_highs=f5.h[lo:hi], recent_lows=f5.l[lo:hi], cost_frac=cost.round_trip_frac,
                           tick=tick, protocol=p)
    if isinstance(plan, exits.PlanRejection):
        return rej(plan.reason)
    qty = exits.size_position(max_loss_usdt=cfg.max_loss_usdt, margin_usdt=cfg.margin_usdt, leverage=cfg.leverage, entry=fill,
                              stop_distance=plan.stop_distance, cost_distance=plan.cost_distance, step=sd.step) * frac
    qty = math.floor(qty / sd.step + 1e-9) * sd.step
    if qty <= 0:
        return rej("QTY_ZERO")
    if cfg.min_notional > 0 and qty * fill < cfg.min_notional:
        return rej("MIN_NOTIONAL")                                       # ek-1 stres senaryosu (varsayımsal eşik, tarihsel kural DEĞİL)
    entry_ms = f1.t[start_k]
    entry_fee = qty * fill * (p.maker_bps if cfg.entry_kind == costs.LIMIT else p.taker_bps) / 10_000.0
    # ---- çıkış döngüsü (1m)
    state = exits.PositionState(side, fill, plan.stop, plan.take_profit, entry_ms, fill)
    ambiguous, exit_price, reason, exit_ms = False, None, None, entry_ms
    last_k = min(start_k + p.max_hold_seconds // 60 + 2, len(f1) - 1)
    for k in range(start_k, last_k + 1):
        if f1.t[k] != entry_ms + (k - start_k) * 60_000:
            return rej("NO_1M_DATA_DURING_HOLD")                      # boşluklu mum: dolduruma yok, işlem sayılmaz
        hi_k, lo_k = f1.h[k], f1.l[k]
        stop_hit = lo_k <= state.stop if s > 0 else hi_k >= state.stop
        tp_hit = hi_k >= state.take_profit if s > 0 else lo_k <= state.take_profit
        close_ms = f1.t[k] + 60_000
        if stop_hit:
            ambiguous = tp_hit
            exit_price = state.stop * (1 - s * (exit_slip + half) / 10_000.0)
            reason, exit_ms = ("STOP" if not state.be_done else "BE_STOP"), close_ms
            break
        if tp_hit:
            exit_price = state.take_profit * (1 - s * (base_slip + half) / 10_000.0)
            reason, exit_ms = "TP", close_ms
            break
        best = max(state.best_price, hi_k) if s > 0 else min(state.best_price, lo_k)
        state = replace(state, best_price=best)
        act = exits.manage(plan, state, close_ms, f1.c[k], atr, tick, p)
        if act.kind == "MOVE_STOP":
            state = replace(state, stop=act.new_stop, be_done=True)
        elif act.kind in ("CLOSE_TIME", "CLOSE_STALE"):
            exit_price = f1.c[k] * (1 - s * (base_slip + half) / 10_000.0)
            reason, exit_ms = act.kind, close_ms
            break
    if exit_price is None:
        return rej("DATA_END")
    gross = s * (exit_price - fill) * qty
    fees = entry_fee + qty * exit_price * p.taker_bps / 10_000.0
    if hold_settlements(sd, T, entry_ms, exit_ms) is None:             # tutma süresince beklenen her uzlaşmada kayıt BİLİNMELİ; yoksa işlem sayılmaz
        return rej("NO_FUNDING_DATA")
    fund_cost = funding_cost_usdt(sd, s, qty, fill, entry_ms, exit_ms)
    net = gross - fees - fund_cost
    r_unit = qty * plan.stop_distance
    return Trade(kind, sd.symbol, side, decision_ms, entry_ms, exit_ms, fill, exit_price, qty, reason, net, net / r_unit, (exit_ms - entry_ms) / 1000.0,
                 ambiguous, fund_cost)


def run_events(sd: SymbolData, cfg: SimConfig, start_ms: int, end_ms: int, p: ScalpProtocol = PROTOCOL_V1,
               stage_counts: dict[str, int] | None = None) -> tuple[list[Trade], list[Rejected], list[int]]:
    """Sinyalli işlemler (EVENT). Karar anı [start_ms, end_ms) içinde olan 5m kapanışları. Dönüş: işlemler, retler, sinyal indeksleri."""
    trades, rejects, signals = [], [], []
    dedupe = signal.SignalDedupe(p)
    idx1 = {t: k for k, t in enumerate(sd.f1.t)}
    for i in range(len(sd.f5)):
        decision = sd.f5.t[i] + p.bar_ms
        if decision < start_ms or decision >= end_ms:
            continue
        sig = signal.evaluate_signal(sd.f5, i, sd.ctx, p)
        if not sig.ok:
            if stage_counts is not None:                                  # yalnız sayım: sinyal aşamasında ilk başarısız kapı
                stage_counts[sig.reason] = stage_counts.get(sig.reason, 0) + 1
            continue
        signals.append(i)
        why = dedupe.allow(sd.symbol, sig.direction, sig.decision_ms)
        if why != signal.OK:
            rejects.append(Rejected(EVENT, sd.symbol, sig.decision_ms, why))
            continue
        dedupe.record_signal(sd.symbol, sig.direction, sig.decision_ms)
        out = execute(sd, i, sig.direction, EVENT, sig.metrics, cfg, p, True, idx1)
        if isinstance(out, Trade):
            dedupe.record_entry(sd.symbol, out.entry_ms)
            trades.append(out)
        else:
            rejects.append(out)
    return trades, rejects, signals


def _history_ok(f: Frame, i: int, p: ScalpProtocol) -> bool:
    """Sinyalin istediği gap-free geçmiş: karar mumu + `history_back` (1.446) önceki mum = 1.447 mum. Sinyal ile AYNI fonksiyon."""
    back = signal.history_back(p)
    return i >= back and contiguous(f, i - back, i, p.bar_ms)


def control_rank(seed: int, symbol: str, split: str, event_decision_ms: int, candidate_decision_ms: int) -> str:
    """Aday sırası anahtarı: SHA-256("c20-random-v1|seed|sembol|split|olay_karar_ms|aday_karar_ms") onaltılık özeti. Python sürümünden BAĞIMSIZDIR."""
    text = f"c20-random-v1|{seed}|{symbol}|{split}|{event_decision_ms}|{candidate_decision_ms}"
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def run_controls(sd: SymbolData, event_trades: list[Trade], cfg: SimConfig, seed: int, window: tuple[int, int], split: str,
                 p: ScalpProtocol = PROTOCOL_V1) -> tuple[list[Trade], list[Trade], dict[str, int]]:
    """Rastgele giriş ve ters yön kontrolleri (ön kayıt bölüm 9).
    RASTGELE: her EVENT için, AYNI sembolde, AYNI UTC saatinde (karar anının günün saati), AYNI yönde, SİNYALSİZ bir karar mumu;
      havuz YALNIZ değerlendirilen pencere `window` (karar anı [başlangıç, bitiş)) içindedir; gap-free sinyal geçmişi şart;
      her olayın ±12 mumu (1 saat) havuzdan çıkar; seçilen rastgele anlar arasında en az `signal_cooldown_bars` mum olur (çakışma yok);
      aynı kapılar, plan, boyut, maliyet ve çıkış kuralı (`execute`). 1m zamanlama ve sinyal dedupe uygulanmaz (olay tarafı daha ağır filtrelenir).
      Sıra: her olay için adaylar `control_rank(seed, sembol, split, olay_karar_ms, aday_karar_ms)` (SHA-256) anahtarına göre artan sıralanır; olaylar karar
      zamanına göre sıralı işlenir; kapıdan geçen ilk aday alınır (rastgele sayı üreteci YOK); bir olay için hiç aday geçmezse o olay EŞLEŞMEZ (rapor edilir, uydurulmaz).
    TERS: aynı karar anı, zıt yön, aynı kurallar."""
    idx1 = {t: k for k, t in enumerate(sd.f1.t)}
    t5 = {t: k for k, t in enumerate(sd.f5.t)}
    start, end = window
    events = sorted(event_trades, key=lambda tr: tr.decision_ms)
    event_i = {t5[tr.decision_ms - p.bar_ms] for tr in events if (tr.decision_ms - p.bar_ms) in t5}
    excluded = {j for e in event_i for j in range(e - 12, e + 13)}
    pools: dict[int, list[int]] = {}
    for i in range(len(sd.f5)):
        decision = sd.f5.t[i] + p.bar_ms
        if decision < start or decision >= end or i in excluded or not _history_ok(sd.f5, i, p):
            continue
        pools.setdefault((decision // 3_600_000) % 24, []).append(i)
    randoms, reverses, chosen = [], [], []
    for tr in events:
        i = t5.get(tr.decision_ms - p.bar_ms)
        if i is None:
            continue
        m = _base_metrics(sd.f5, i)
        if m is not None:
            out = execute(sd, i, SHORT if tr.side == LONG else LONG, REVERSE, m, cfg, p, False, idx1)
            if isinstance(out, Trade):
                reverses.append(out)
        pool = sorted(pools.get((tr.decision_ms // 3_600_000) % 24, []),
                      key=lambda j: control_rank(seed, sd.symbol, split, tr.decision_ms, sd.f5.t[j] + p.bar_ms))
        for j in pool:
            if any(abs(j - c) < p.signal_cooldown_bars for c in chosen):
                continue
            mj = _base_metrics(sd.f5, j)
            if mj is None:
                continue
            out = execute(sd, j, tr.side, RANDOM, mj, cfg, p, False, idx1)
            if isinstance(out, Trade):
                randoms.append(out)
                chosen.append(j)
                break
    report = {"events": len(events), "random_matched": len(randoms), "random_unmatched": len(events) - len(randoms),
              "reverse_matched": len(reverses), "reverse_unmatched": len(events) - len(reverses)}
    return randoms, reverses, report


def _weekday(ms: int) -> int:
    return (ms // DAY_MS + 3) % 7                                       # 1970-01-01 Perşembe; 0 = Pazartesi (UTC)


def control_balance_report(events: list[Trade], randoms: list[Trade]) -> dict[str, Any]:
    """Olay ↔ rastgele kontrol dağılımları: yön, UTC saat, haftanın günü (UTC), sembol. Her boyut için olay ve rastgele SAYI/PAYI ve toplam
    değişim uzaklığı (TV = ½ Σ|pay farkı|; 0 = aynı dağılım). Yön, saat ve sembol tasarımla eşleşir (TV ≈ 0 beklenir); hafta günü eşleştirilmez, farkı raporlanır."""
    def dist(items: list[Trade], key) -> dict[Any, int]:
        out: dict[Any, int] = {}
        for t in items:
            k = key(t)
            out[k] = out.get(k, 0) + 1
        return out
    dims = {"side": lambda t: t.side, "utc_hour": lambda t: (t.decision_ms // 3_600_000) % 24, "weekday_utc": lambda t: _weekday(t.decision_ms),
            "symbol": lambda t: t.symbol}
    out: dict[str, Any] = {"events": len(events), "randoms": len(randoms)}
    for name, key in dims.items():
        e, r = dist(events, key), dist(randoms, key)
        ne, nr = max(len(events), 1), max(len(randoms), 1)
        tv = 0.5 * sum(abs(e.get(k, 0) / ne - r.get(k, 0) / nr) for k in set(e) | set(r))
        out[name] = {"events": {str(k): e[k] for k in sorted(e)}, "randoms": {str(k): r[k] for k in sorted(r)}, "tv_distance": round(tv, 6)}
    return out


# ------------------------------------------------------------------ istatistik
def summarize(trades: list[Trade]) -> dict[str, Any]:
    n = len(trades)
    if n == 0:
        return {"n": 0}
    rs = [t.net_r for t in trades]
    wins = sum(r for r in rs if r > 0)
    losses = -sum(r for r in rs if r < 0)
    reasons: dict[str, int] = {}
    for t in trades:
        reasons[t.reason] = reasons.get(t.reason, 0) + 1
    by_symbol: dict[str, int] = {}
    for t in trades:
        by_symbol[t.symbol] = by_symbol.get(t.symbol, 0) + 1
    return {"n": n, "mean_r": sum(rs) / n, "pf": (wins / losses) if losses > 0 else math.inf, "win_rate": sum(r > 0 for r in rs) / n,
            "net_usdt": sum(t.net_usdt for t in trades), "avg_hold_s": sum(t.hold_s for t in trades) / n,
            "ambiguous_share": sum(t.ambiguous for t in trades) / n, "reasons": reasons, "max_symbol_share": max(by_symbol.values()) / n}


def day_cluster_bootstrap(trades: list[Trade], iterations: int = 2000, seed: int = 20) -> tuple[float, float]:
    """Gün-küme bootstrap ortalama net R: (alt %2.5, üst %97.5). Boş örnek → (nan, nan)."""
    days: dict[int, list[float]] = {}
    for t in trades:
        days.setdefault(t.entry_ms // DAY_MS, []).append(t.net_r)
    keys = list(days)
    if not keys:
        return math.nan, math.nan
    rnd = random.Random(seed)
    means = []
    for _ in range(iterations):
        pick = [days[rnd.choice(keys)] for _ in keys]
        total = sum(len(g) for g in pick)
        means.append(sum(sum(g) for g in pick) / total)
    means.sort()
    return means[int(0.025 * (len(means) - 1))], means[int(0.975 * (len(means) - 1))]


def walk_forward_folds(trades: list[Trade], start_ms: int, end_ms: int, k: int = 3, embargo_days: int = 2) -> list[dict[str, Any]]:
    """Pencereyi k+1 eşit parçaya böler; kat j, parça j+1'i değerlendirir (model uydurma yok; protokol eşliği için genişleyen yapı korunur).
    Parça başından `embargo_days` içindeki işlemler dışlanır."""
    width = (end_ms - start_ms) // (k + 1)
    out = []
    for j in range(1, k + 1):
        a, b = start_ms + j * width + embargo_days * DAY_MS, start_ms + (j + 1) * width
        part = [t for t in trades if a <= t.entry_ms < b]
        out.append({"fold": j, "start_ms": a, "end_ms": b, **summarize(part)})
    return out


def concentration(trades: list[Trade], top: int = 5) -> dict[str, Any]:
    pnl: dict[str, float] = {}
    for t in trades:
        pnl[t.symbol] = pnl.get(t.symbol, 0.0) + t.net_r
    winners = {s for s, _ in sorted(pnl.items(), key=lambda kv: -kv[1])[:top]}
    rest = [t for t in trades if t.symbol not in winners]
    return {"mean_r_without_top": (sum(t.net_r for t in rest) / len(rest)) if rest else math.nan, "removed": sorted(winners)}


class ValidGuard:
    """VALID penceresi TEK SEFER kullanılır: ikinci çağrı hata verir (ön kayıt: TRAIN'e dönmek/VALID'i tekrarlamak yasak)."""

    def __init__(self) -> None:
        self.used = False

    def use(self) -> None:
        if self.used:
            raise RuntimeError("VALID zaten kullanıldı (tek seferlik)")
        self.used = True


def decide(train: list[Trade], valid: list[Trade], random_c: list[Trade], reverse_c: list[Trade], train_window: tuple[int, int]) -> dict[str, Any]:
    """Ön kayıtlı karar kuralı. ASLA 'kârlı' demez; en iyi sonuç 'EDGE_IN_HISTORICAL_DATA_ONLY' (ileri test gerekir)."""
    s = summarize(train)
    if s["n"] < 300:
        return {"verdict": "INSUFFICIENT_SAMPLE", "train": s}
    lo, _ = day_cluster_bootstrap(train)
    folds = walk_forward_folds(train, *train_window)
    pos = sum(1 for f in folds if f.get("n", 0) >= 10 and f["mean_r"] > 0)
    conc = concentration(train)
    controls = {"random": summarize(random_c), "reverse": summarize(reverse_c)}
    comparable = all(len(c) >= 0.9 * len(train) for c in (random_c, reverse_c))          # kontrol, olay sayısının en az %90'ı kadar eşleşmeli
    beats = comparable and all(c.get("n", 0) > 0 and s["mean_r"] > c["mean_r"] for c in controls.values())
    train_ok = (s["mean_r"] > 0.05 and lo > 0 and s["pf"] >= 1.10 and pos >= 2 and s["max_symbol_share"] <= 0.10
                and conc["mean_r_without_top"] > 0 and beats)
    detail = {"train": s, "boot_lower": lo, "folds": folds, "concentration": conc, "controls": controls, "controls_comparable": comparable, "controls_beaten": beats}
    if not train_ok:
        return {"verdict": "NO_EDGE", "stage": "TRAIN", **detail}
    v = summarize(valid)
    if v["n"] < 100 or not (v["mean_r"] > 0 and v["pf"] >= 1.05):
        return {"verdict": "NO_EDGE", "stage": "VALID", "valid": v, **detail}
    return {"verdict": "EDGE_IN_HISTORICAL_DATA_ONLY", "valid": v, "note": "Canlı onay DEĞİL; mühürlü ileri pencere (2026-11-10 sonrası, en az 90 gün) gerekir.", **detail}


def count_events(sd: SymbolData, cfg: SimConfig, start_ms: int, end_ms: int, p: ScalpProtocol = PROTOCOL_V1) -> dict[str, Any]:
    """SAYIM AŞAMASI (ön kayıt bölüm 8): yalnız adetler. Hiçbir getiri/R/kâr alanı DÖNMEZ; sonuçlara bakmadan örnek yeterliliği ölçülür."""
    trades, rejects, signals = run_events(sd, cfg, start_ms, end_ms, p)
    reasons: dict[str, int] = {}
    for r in rejects:
        reasons[r.reason] = reasons.get(r.reason, 0) + 1
    return {"symbol": sd.symbol, "signals": len(signals), "events": len(trades), "rejected_by_reason": reasons,
            "long": sum(t.side == LONG for t in trades), "short": sum(t.side == SHORT for t in trades)}


def _month(ms: int) -> str:
    return datetime.fromtimestamp(ms / 1000, timezone.utc).strftime("%Y-%m")


def count_report(sd: SymbolData, cfg: SimConfig, start_ms: int, end_ms: int, p: ScalpProtocol = PROTOCOL_V1) -> dict[str, Any]:
    """`count_events` ile AYNI tek `run_events` geçişi; ek olarak yalnız SAYIM kırılımları (ay, yön, ret nedeni, ay x ret nedeni).
    Trade nesnelerinden yalnız `side` ve `decision_ms` okunur; getiri, R, kâr, çıkış nedeni, TP/SL sonucu ne okunur ne döner."""
    stage: dict[str, int] = {}
    trades, rejects, signals = run_events(sd, cfg, start_ms, end_ms, p, stage)
    by_month: dict[str, dict[str, int]] = {}
    for t in trades:
        m = by_month.setdefault(_month(t.decision_ms), {"long": 0, "short": 0})
        m["long" if t.side == LONG else "short"] += 1
    reasons: dict[str, int] = {}
    reasons_month: dict[str, dict[str, int]] = {}
    for r in rejects:
        reasons[r.reason] = reasons.get(r.reason, 0) + 1
        mm = reasons_month.setdefault(_month(r.decision_ms), {})
        mm[r.reason] = mm.get(r.reason, 0) + 1
    return {"symbol": sd.symbol, "signals": len(signals), "events": len(trades), "long": sum(t.side == LONG for t in trades),
            "short": sum(t.side == SHORT for t in trades), "rejected_by_reason": reasons, "events_by_month": by_month, "rejected_by_month_reason": reasons_month,
            "signal_stage_not_signal_by_reason": stage}


def train_criteria(train: list[Trade], random_c: list[Trade], reverse_c: list[Trade], window: tuple[int, int]) -> dict[str, Any]:
    """Kilitli TRAIN karar ölçütleri (ön kayıt bölüm 9), `decide` ile AYNI ifadeler; VALID'e hiç bakmaz. Her ölçüt için değer, eşik ve PASS/FAIL döner.
    `train_pass` = hepsi PASS (ve örnek ≥ 300). Bu ASLA 'kârlı' demez; geçerse sonraki adım yalnızca ayrıca onaylanacak VALID'dir."""
    s = summarize(train)
    if s["n"] < 300:
        return {"verdict": "INSUFFICIENT_SAMPLE", "train": s, "train_pass": False, "criteria": []}
    lo, hi = day_cluster_bootstrap(train)
    folds = walk_forward_folds(train, *window)
    pos = sum(1 for f in folds if f.get("n", 0) >= 10 and f["mean_r"] > 0)
    conc = concentration(train)
    controls = {"random": summarize(random_c), "reverse": summarize(reverse_c)}
    comparable = {k: len(c) >= 0.9 * len(train) for k, c in (("random", random_c), ("reverse", reverse_c))}
    beats = {k: bool(comparable[k] and controls[k].get("n", 0) > 0 and s["mean_r"] > controls[k]["mean_r"]) for k in controls}
    crit = [
        ("N >= 300", s["n"], ">= 300", s["n"] >= 300),
        ("mean net R > +0.05", s["mean_r"], "> 0.05", s["mean_r"] > 0.05),
        ("day-cluster bootstrap lower bound (2.5%) > 0", lo, "> 0", lo > 0),
        ("profit factor >= 1.10", s["pf"], ">= 1.10", s["pf"] >= 1.10),
        ("positive mean in >= 2 of 3 walk-forward folds", pos, ">= 2", pos >= 2),
        ("no symbol above 10% of events", s["max_symbol_share"], "<= 0.10", s["max_symbol_share"] <= 0.10),
        ("mean net R > 0 after removing the 5 best symbols", conc["mean_r_without_top"], "> 0", conc["mean_r_without_top"] > 0),
        ("event mean beats RANDOM control (comparable >= 90%)", controls["random"].get("mean_r"), f"< {s['mean_r']}", beats["random"]),
        ("event mean beats REVERSE control (comparable >= 90%)", controls["reverse"].get("mean_r"), f"< {s['mean_r']}", beats["reverse"]),
    ]
    ok = all(c[3] for c in crit)
    return {"verdict": "TRAIN_CRITERIA_ALL_PASS" if ok else "NO_EDGE", "stage": "TRAIN", "train_pass": ok, "train": s, "boot_lower": lo, "boot_upper": hi, "folds": folds,
            "concentration": conc, "controls": controls, "controls_comparable": comparable, "controls_beaten": beats,
            "criteria": [{"criterion": c[0], "value": c[1], "threshold": c[2], "pass": c[3]} for c in crit]}
