"""İşlem maliyeti: komisyon, spread, beklenen kayma, funding. Oranlar hesaptan okunamıyorsa protokoldeki VARSAYIMLAR kullanılır ve `assumed=True` döner."""
from __future__ import annotations

from dataclasses import dataclass

from .protocol import PROTOCOL_V1, ScalpProtocol

MARKET, LIMIT = "MARKET", "LIMIT"


@dataclass(frozen=True)
class CostEstimate:
    round_trip_frac: float            # fiyatın oranı: gidiş-dönüş toplam maliyet (komisyon+spread+kayma+funding)
    entry_slippage_bps: float
    exit_slippage_bps: float
    fee_frac: float
    spread_frac: float
    slippage_frac: float
    funding_frac: float
    depth_known: bool
    assumed_fees: bool


def expected_slippage_bps(order_notional: float, depth_notional: float | None, spread_bps: float, protocol: ScalpProtocol = PROTOCOL_V1) -> tuple[float, bool]:
    """Beklenen TEK YÖN kayma (bp) ve derinliğin bilinip bilinmediği. Spread yarısı ayrıca `spread_frac`ta sayılır; burada yalnız piyasa etkisi + taban."""
    base = protocol.base_slippage_bps
    if depth_notional is None or depth_notional <= 0:
        return base, False
    share = min(order_notional / depth_notional, 2.0)
    return base + protocol.impact_bps_at_full_depth * share, True


def estimate_cost(*, entry_kind: str, spread_bps: float, order_notional: float, depth_notional: float | None,
                  funding_rate: float = 0.0, funding_events: int = 0, taker_bps: float | None = None, maker_bps: float | None = None,
                  protocol: ScalpProtocol = PROTOCOL_V1) -> CostEstimate:
    p = protocol
    taker = p.taker_bps if taker_bps is None else taker_bps
    maker = p.maker_bps if maker_bps is None else maker_bps
    slip_bps, depth_known = expected_slippage_bps(order_notional, depth_notional, spread_bps, p)
    entry_slip = 0.0 if entry_kind == LIMIT else slip_bps          # limit dolumunda kayma yok (ama dolmama riski var; simülatör modeller)
    exit_slip = slip_bps * p.stop_slippage_multiple                # koruyucu çıkış (stop) kötü anda çalışır
    entry_fee = maker if entry_kind == LIMIT else taker
    fee_frac = (entry_fee + taker) / 10_000.0                      # çıkış stop/TP-market = taker
    spread_frac = (spread_bps if entry_kind != LIMIT else spread_bps / 2.0) / 10_000.0      # market: giriş+çıkışta yarım spread; limit: yalnız çıkışta
    slippage_frac = (entry_slip + exit_slip) / 10_000.0
    funding_frac = abs(funding_rate) * max(0, funding_events)      # yön bilinmeden en kötü durum: işaret yok sayılır, ceza olarak eklenir
    total = fee_frac + spread_frac + slippage_frac + funding_frac
    return CostEstimate(total, entry_slip, exit_slip, fee_frac, spread_frac, slippage_frac, funding_frac, depth_known, taker_bps is None or maker_bps is None)
