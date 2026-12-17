"""1m → 5m toplama ve nedensel (yalnız kapanmış mum) seriler (protokol §4, §10.2 kapalı-mum kuralı).

- 5m mum yalnız beş 1m mumun HEPSİ varsa vardır; aksi halde YOKTUR (tamamlanmaz, doldurulmaz, enterpole edilmez).
- Tüm türetilmiş diziler (sum6, ATR) yalnız kendi indeksi ve öncesine bakar (önek özyinelemesi): gelecek mumlar değişse bile aynı kalır (CT-6).
- Hiçbir şey okunmaz/indirilmez; girdi bellekteki 1m mum sözlüğüdür: {açılış_ms: (açılış, yüksek, düşük, kapanış, quote_hacmi)}."""
from __future__ import annotations

import math
from typing import Mapping

from .constants import ATR_PERIOD, ATR_WARMUP_BARS, BAR_1M_MS, BAR_5M_MS

Bar1m = tuple[float, float, float, float, float]
NAN = float("nan")


class BadBar(ValueError):
    """Sonlu olmayan / tutarsız mum değeri: veri onarılmaz, çalışma durur (INVALID_RUN)."""


def validate_1m(ts: int, bar: Bar1m) -> None:
    o, h, l, c, q = bar
    if not all(math.isfinite(x) for x in bar) or min(o, h, l, c) <= 0 or h < l or q < 0 or ts % BAR_1M_MS:
        raise BadBar(f"bozuk 1m mum: {ts}")


class Series5m:
    """Bir sembolün 5m serisi. `present[j]`: j. 5m mum (açılış = (n0+j)·300000) tam mı. Kapanış zamanı = açılış + 300000."""

    def __init__(self, bars_1m: Mapping[int, Bar1m]):
        for ts, bar in bars_1m.items():
            validate_1m(ts, bar)
        keys = sorted(bars_1m)
        self.bars_1m = bars_1m
        if not keys:
            self.n0, self.n = 0, 0
            self.present = bytearray()
            self.o = self.h = self.l = self.c = self.q = self.tr = self.atr = self.sum6 = self.run_len = []
            self.miss = [0]
            return
        self.n0 = keys[0] // BAR_5M_MS
        n = keys[-1] // BAR_5M_MS - self.n0 + 1
        self.n = n
        self.present = bytearray(n)
        self.o, self.h, self.l, self.c, self.q = ([0.0] * n for _ in range(5))
        seen: set[int] = set()
        for ts in keys:
            t5 = ts - ts % BAR_5M_MS
            if t5 in seen:
                continue
            seen.add(t5)
            slots = [t5 + k * BAR_1M_MS for k in range(5)]
            if not all(s in bars_1m for s in slots):
                continue
            j = t5 // BAR_5M_MS - self.n0
            self.present[j] = 1
            self.o[j] = bars_1m[slots[0]][0]
            self.c[j] = bars_1m[slots[4]][3]
            self.h[j] = max(bars_1m[s][1] for s in slots)
            self.l[j] = min(bars_1m[s][2] for s in slots)
            qv = 0.0
            for s in slots:                      # sabit sırayla (belirlenimci) toplam
                qv += bars_1m[s][4]
            self.q[j] = qv
        # eksik mum önek sayımı (süreklilik testi O(1))
        self.miss = [0] * (n + 1)
        for j in range(n):
            self.miss[j + 1] = self.miss[j] + (0 if self.present[j] else 1)
        # ATR (protokol §4, v13): mevcut ardışık mumların her KOŞUSU için ayrı. Eksik mum koşuyu bitirir; sonraki mum yeni koşu başlatır.
        # (1) koşunun ilk mumunda TR = H−L, sonrakilerde §5.1 gerçek aralığı; (2) ilk ATR = koşunun ilk 14 TR'sinin aritmetik ortalaması;
        # (3) sonra Wilder özyinelemesi; (4) bir mumun ATR'si, koşu o muma kadar (dahil) 100 tamamlanmış mum içermeden KULLANILAMAZ (NaN);
        # (5) eksik mumdan sonra yeni koşu (1)'den başlar ve 100 mumluk ısınma yeniden uygulanır. Tek fonksiyon: COUNT ve PERFORMANCE aynı hesabı kullanır.
        self.tr = [NAN] * n
        self.atr = [NAN] * n
        self.run_len = [0] * n                 # j'de biten koşunun tamamlanmış mum sayısı (eksik mumda 0)
        run_pos = 0
        value = NAN
        tr_seed = 0.0
        for j in range(n):
            if not self.present[j]:
                run_pos = 0
                continue
            if run_pos == 0:
                trj = self.h[j] - self.l[j]
                tr_seed = 0.0
            else:
                pc = self.c[j - 1]
                trj = max(self.h[j] - self.l[j], abs(self.h[j] - pc), abs(self.l[j] - pc))
            self.tr[j] = trj
            run_pos += 1
            self.run_len[j] = run_pos
            if run_pos <= ATR_PERIOD:
                tr_seed += trj
                if run_pos == ATR_PERIOD:
                    value = tr_seed / ATR_PERIOD
            else:
                value = (value * (ATR_PERIOD - 1) + trj) / ATR_PERIOD
            if run_pos >= ATR_PERIOD and run_pos >= ATR_WARMUP_BARS:   # (4): özyineleme sürer, değer yalnız ısınma bitince açılır
                self.atr[j] = value
        # 6'lı kayan hacim toplamları (j'de biten pencere: j−5..j hepsi var)
        self.sum6 = [NAN] * n
        for j in range(5, n):
            if self.miss[j + 1] - self.miss[j - 5] == 0:
                s = 0.0
                for k in range(j - 5, j + 1):
                    s += self.q[k]
                self.sum6[j] = s

    # --- zaman <-> indeks
    def open_ms(self, j: int) -> int:
        return (self.n0 + j) * BAR_5M_MS

    def close_ms(self, j: int) -> int:
        return self.open_ms(j) + BAR_5M_MS

    def idx_closing_at(self, t_ms: int) -> int:
        """t anında KAPANAN 5m mumun indeksi (t bir 5m sınırı olmalı)."""
        return t_ms // BAR_5M_MS - 1 - self.n0

    def in_range(self, j: int) -> bool:
        return 0 <= j < self.n

    def is_present(self, j: int) -> bool:
        return 0 <= j < self.n and bool(self.present[j])

    def all_present(self, a: int, b: int) -> bool:
        """a..b (dahil) hepsi var mı; aralık seri dışına taşarsa False (olmayan mum = eksik)."""
        if a > b or a < 0 or b >= self.n:
            return False
        return self.miss[b + 1] - self.miss[a] == 0

    def assert_closed(self, j: int, t_ms: int) -> None:
        """Kapalı-mum kuralı (§10.2): 5m mum yalnız open_time + 300000 ≤ t ise okunur (eşitlik kapalı sayılır)."""
        if self.close_ms(j) > t_ms:
            raise LookAheadError(f"kapanmamış 5m mum okundu: j={j}, t={t_ms}")


class LookAheadError(Exception):
    """Karar anından sonra kapanan bir mumun okunmasına teşebbüs (protokol §10.2)."""
