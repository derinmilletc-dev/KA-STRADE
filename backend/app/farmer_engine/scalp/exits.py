"""Dinamik çıkış planı: ATR + piyasa yapısı + gerçek maliyet. Tüm hesaplar fiyat mesafesidir; emir/ağ yok.

Hedef ve stop sabit 1 ATR DEĞİLDİR: stop yapıdan (son N mumun ucu) türetilip [stop_min_atr, stop_max_atr] ile sınırlanır; hedef maliyet
sonrası net ödül/risk (net_rr >= min_net_rr) koşulunu KURULUŞTAN sağlayacak kadar uzaktır, ulaşılamayacak kadar uzaksa (max_tp_atr) giriş REDDEDİLİR.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Sequence

from .protocol import PROTOCOL_V1, ScalpProtocol
from .signal import LONG, OK


@dataclass(frozen=True)
class ExitPlan:
    side: str
    entry: float
    stop: float
    take_profit: float
    stop_distance: float
    tp_distance: float
    cost_distance: float            # gidiş-dönüş maliyetin fiyat karşılığı
    net_rr: float                   # (tp - maliyet) / (stop + maliyet)
    be_trigger: float               # bu fiyata ulaşınca stop başa baş seviyesine çekilir
    be_stop: float
    structure_capped: bool
    max_hold_seconds: int
    stale_after_seconds: int


@dataclass(frozen=True)
class PlanRejection:
    reason: str


def round_down(value: float, tick: float) -> float:
    return math.floor(value / tick + 1e-9) * tick


def round_up(value: float, tick: float) -> float:
    return math.ceil(value / tick - 1e-9) * tick


def plan_exit(*, side: str, entry: float, atr: float, recent_highs: Sequence[float], recent_lows: Sequence[float], cost_frac: float,
              tick: float, protocol: ScalpProtocol = PROTOCOL_V1) -> ExitPlan | PlanRejection:
    """`entry` = GERÇEK dolum fiyatı. `recent_*` = sinyal anına kadarki son `structure_lookback_bars` kapanmış mumun high/low değerleri."""
    p = protocol
    if not (entry > 0 and atr > 0 and tick > 0 and cost_frac >= 0) or not recent_highs or not recent_lows:
        return PlanRejection("PLAN_BAD_INPUT")
    s = 1 if side == LONG else -1
    cost = entry * cost_frac
    # --- stop: yapı (+ tampon), [min, max] ATR ile sınırlı
    structure = (entry - min(recent_lows) if s > 0 else max(recent_highs) - entry) + p.structure_buffer_atr * atr
    lo, hi = p.stop_min_atr * atr, p.stop_max_atr * atr
    stop_distance = min(max(structure, lo), hi)
    capped = structure > hi or structure < lo
    stop = round_down(entry - stop_distance, tick) if s > 0 else round_up(entry + stop_distance, tick)
    stop_distance = abs(entry - stop)
    # --- hedef: ATR hedefi ile "maliyet sonrası ödül" koşulundan büyük olanı
    tp_distance = max(p.tp_atr * atr, p.min_reward_r * stop_distance + cost, p.min_net_rr * (stop_distance + cost) + cost)
    if tp_distance > p.max_tp_atr * atr:
        return PlanRejection("TARGET_TOO_FAR")
    take_profit = round_up(entry + tp_distance, tick) if s > 0 else round_down(entry - tp_distance, tick)
    tp_distance = abs(take_profit - entry)
    net_rr = (tp_distance - cost) / (stop_distance + cost)
    if net_rr < p.min_net_rr - 1e-6:                      # ondalık yuvarlama gürültüsüne tolerans
        return PlanRejection("NET_RR_TOO_LOW")
    be_trigger = entry + s * p.be_trigger_fraction * tp_distance
    be_stop = entry + s * cost * p.be_buffer_cost_multiple
    be_stop = round_up(be_stop, tick) if s > 0 else round_down(be_stop, tick)
    return ExitPlan(side, entry, stop, take_profit, stop_distance, tp_distance, cost, net_rr, be_trigger, be_stop, capped,
                    p.max_hold_seconds, p.stale_after_seconds)


def size_position(*, max_loss_usdt: float, margin_usdt: float, leverage: float, entry: float, stop_distance: float, cost_distance: float,
                  step: float) -> float:
    """Miktar = izin verilen kayıp / (stop mesafesi + maliyet), marjin x kaldıraç notional tavanı ile sınırlı. Kaldıraç ARTIRILMAZ."""
    if min(max_loss_usdt, margin_usdt, leverage, entry, stop_distance, step) <= 0 or cost_distance < 0:
        return 0.0
    by_risk = max_loss_usdt / (stop_distance + cost_distance)
    by_margin = margin_usdt * leverage / entry
    qty = min(by_risk, by_margin)
    return math.floor(qty / step + 1e-9) * step


@dataclass(frozen=True)
class PositionState:
    side: str
    entry: float
    stop: float
    take_profit: float
    opened_ms: int
    best_price: float                 # lehte görülen en iyi fiyat
    be_done: bool = False


@dataclass(frozen=True)
class ManageAction:
    kind: str                         # HOLD | MOVE_STOP | CLOSE_TIME | CLOSE_STALE
    new_stop: float | None = None
    reason: str = OK


def manage(plan: ExitPlan, state: PositionState, now_ms: int, price: float, atr: float, tick: float, protocol: ScalpProtocol = PROTOCOL_V1) -> ManageAction:
    """Tek adımlık yönetim kararı. Stop yalnız lehe (daha korumalı) hareket eder; bu fonksiyon pozisyonu korumasız bırakmayı ASLA önermez:
    yeni stop, eskisinin yerine borsada KURULDUKTAN SONRA eskisi iptal edilir (motor katmanı sorumluluğu, Stage 5)."""
    p = protocol
    s = 1 if state.side == LONG else -1
    held = (now_ms - state.opened_ms) / 1000.0
    if held >= plan.max_hold_seconds:
        return ManageAction("CLOSE_TIME", reason="MAX_HOLD")
    progress = s * (state.best_price - state.entry) / plan.tp_distance if plan.tp_distance > 0 else 0.0
    if held >= plan.stale_after_seconds and progress < p.stale_min_progress:
        return ManageAction("CLOSE_STALE", reason="NO_PROGRESS")
    candidate = state.stop
    if not state.be_done and s * (state.best_price - plan.be_trigger) >= 0:
        candidate = plan.be_stop
    if p.trail_enabled and s * (state.best_price - plan.be_trigger) >= 0 and atr > 0:
        trail = state.best_price - s * p.trail_atr * atr
        trail = round_down(trail, tick) if s > 0 else round_up(trail, tick)
        if s * (trail - candidate) > 0:
            candidate = trail
    if s * (candidate - state.stop) > 0 and s * (price - candidate) > 0:       # yalnız lehe ve fiyatın doğru tarafında
        return ManageAction("MOVE_STOP", new_stop=candidate, reason="BREAK_EVEN" if candidate == plan.be_stop else "TRAIL")
    return ManageAction("HOLD")
