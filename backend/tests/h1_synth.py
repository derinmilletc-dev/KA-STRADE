"""H1 COUNT testleri için SENTETİK veri üreticisi. Gerçek piyasa verisi YOKTUR; sonuçlar kâr/avantaj kanıtı değildir, mantık testleridir.
5m mumlar tutarlı OHLC ile kurulur (yüksek ≥ max(a,k), düşük ≤ min(a,k)); 1m mumlar bunlardan üretilir."""
from __future__ import annotations

from app.research.h1.constants import BAR_5M_MS
from app.research.h1.history import HistoryInfo
from app.research.h1.windows import Phase

T0 = 1_683_000_000_000 - (1_683_000_000_000 % BAR_5M_MS)          # 2023-05-02 UTC civarı, 5m sınırına hizalı
BASE_Q = 70_000.0
BIG_Q = 300_000.0


def lcg(seed):
    st = seed
    while True:
        st = (st * 1103515245 + 12345) % (2 ** 31)
        yield st / 2 ** 31 * 2 - 1


class Synth:
    """Fiyat ≈ 100, gerçek aralık ≈ 0.4, hacim ≈ 70k olan sakin taban + elle yerleştirilen olaylar."""

    def __init__(self, n_bars=1700, t0=T0, price=100.0, seed=7, qscale=1.0):
        self.t0, self.n, self.qscale = t0, n_bars, qscale
        self._rnd = lcg(seed)
        self.bars: list[list[float]] = []
        p = price
        for _ in range(n_bars):
            o = p
            c = o + next(self._rnd) * 0.05
            self.bars.append([o, max(o, c) + 0.2, min(o, c) - 0.2, c, BASE_Q * qscale * (1 + 0.05 * next(self._rnd))])
            p = c

    # --- zaman
    def open_ms(self, i):
        return self.t0 + i * BAR_5M_MS

    def close_ms(self, i):
        return self.open_ms(i) + BAR_5M_MS

    # --- düşük seviye
    def set5(self, i, o, h, l, c, q=None):
        assert h >= max(o, c) - 1e-12 and l <= min(o, c) + 1e-12, "tutarsız 5m mum"
        self.bars[i] = [o, h, l, c, (BASE_Q * self.qscale) if q is None else q]

    def rechain(self, frm):
        """frm'den sonraki sakin tabanı bir önceki kapanıştan devam ettirir (aralıklar/hacimler korunur)."""
        for k in range(frm, self.n):
            shift = self.bars[k - 1][3] - self.bars[k][0]
            b = self.bars[k]
            self.bars[k] = [b[0] + shift, b[1] + shift, b[2] + shift, b[3] + shift, b[4]]

    # --- olay kurucular
    def burst(self, i_end, up=True, step=0.55, last_step=0.2, q=BIG_Q):
        """i_end'de biten 6 mumluk burst. Son mum küçük (kapanış konumu ≈ 0.88). E = son mumun yükseği (yukarı) / düşüğü (aşağı)."""
        px = self.bars[i_end - 6][3]
        sgn = 1 if up else -1
        for k in range(i_end - 5, i_end + 1):
            st = last_step if k == i_end else step
            o, c = px, px + sgn * st
            if up:
                self.set5(k, o, c + 0.03, o - 0.03, c, q * self.qscale)
            else:
                self.set5(k, o, o + 0.03, c - 0.03, c, q * self.qscale)
            px = c
        self.rechain(i_end + 1)

    def fade(self, i_trig, up=True, by=0.05):
        """i_trig mumu, önceki mumun düşüğünün (yukarı burst) / yükseğinin (aşağı burst) `by` ötesinde kapanır; yeni uç yapmaz."""
        prev = self.bars[i_trig - 1]
        o = prev[3]
        if up:
            c = prev[2] - by
            self.set5(i_trig, o, o, c - 0.02, c)
        else:
            c = prev[1] + by
            self.set5(i_trig, o, c + 0.02, o, c)
        self.rechain(i_trig + 1)

    def quiet(self, i, around):
        """Tetiksiz, yeni uç yapmayan, önceki mumun aşağısında/yukarısında kapanmayan sakin mum."""
        self.set5(i, around, around + 0.01, around - 0.01, around)
        self.rechain(i + 1)

    def to_1m(self, drop_5m=(), drop_1m_ms=()):
        out = {}
        for i, (o, h, l, c, q) in enumerate(self.bars):
            if i in drop_5m:
                continue
            t = self.open_ms(i)
            pts = [o, h, l, c] if c >= o else [o, l, h, c]
            vals = [(o, max(o, pts[1]), min(o, pts[1]), pts[1]),
                    (pts[1], max(pts[1], pts[2]), min(pts[1], pts[2]), pts[2]),
                    (pts[2], pts[2], pts[2], pts[2]),
                    (pts[2], max(pts[2], pts[3]), min(pts[2], pts[3]), pts[3]),
                    (pts[3], pts[3], pts[3], pts[3])]
            for k, (a, hi, lo, cl) in enumerate(vals):
                ts = t + k * 60_000
                if ts in drop_1m_ms:
                    continue
                out[ts] = (a, hi, lo, cl, q / 5)
        return out


def history_ok(symbol="SYMUSDT", first_bar_ms=0):
    return HistoryInfo(symbol, "KNOWN_FROM_ARCHIVE", first_bar_ms, "2022-01", True, 12)


def make_phase(s: Synth, first_decision_bar: int, last_bar: int | None = None, mode="ASSUMED", name="DEV") -> Phase:
    """Sentetik zaman çizelgesi için karar penceresi: first_decision_bar'ın KAPANIŞINDAN last_bar'ın kapanışına kadar (son kapanış hariç)."""
    last = s.n - 1 if last_bar is None else last_bar
    return Phase(name, s.close_ms(first_decision_bar), s.close_ms(last), s.t0, s.close_ms(last) + BAR_5M_MS, mode)


def funding_rows(entry_ms, interval_h=8, next_in_min=300, n=6):
    """Takvimi BİLİNEN funding satırları: sonraki uzlaşma = entry + next_in_min dk. (calc_time_ms, oran, aralık_saat)."""
    iv = interval_h * 3_600_000
    last = entry_ms + next_in_min * 60_000 - iv
    assert last <= entry_ms
    return [(last - k * iv, 0.0001, interval_h) for k in range(n - 1, -1, -1)]


def make_input(s: "Synth", symbol="SYMUSDT", history=None, funding_entry_ms=None, funding_next_in_min=300, funding_file=True, spread=None, drop_5m=(), drop_1m_ms=()):
    from app.research.h1.count import SymbolInput
    rows = funding_rows(funding_entry_ms, next_in_min=funding_next_in_min) if funding_entry_ms is not None else []
    return SymbolInput(symbol, s.to_1m(drop_5m=drop_5m, drop_1m_ms=drop_1m_ms), history or history_ok(symbol), rows, funding_file, spread)
