"""Hesap geneli günlük kâr/zarar defteri (UTC gün başından beri) — tek doğruluk kaynağı: Binance gelir geçmişi.

Manuel, Grid ve KAIS (Original V2) işlemlerinin hepsi aynı Binance hesabında olduğu için gelir geçmişi hepsini birlikte
içerir: gerçekleşen PnL (stop, acil kapanış, hedef, elle kapatma), komisyon ve fonlama. Transferler (para yatırma/çekme,
hesaplar arası) kâr/zarar değildir ve sayılmaz. KAIS'in günlük kayıp kapısı (original_v2_live.daily_guard) zaten bu
kuralla çalışıyordu; bu modül aynı hesabı manuel ve grid kapılarına da verir.

Defter durum sözlüğünde geçici alanda (`_daily_ledger`) tutulur; kalıcı kayda yazılmaz (sanitized_state yalnız izinli
alanları saklar). Çok üyeli modda her üyenin durumu ayrı olduğu için defter de üye başınadır.
"""
from __future__ import annotations

import time
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from typing import Any

KEY = "_daily_ledger"
TRANSFER_TYPES = frozenset({"TRANSFER", "INTERNAL_TRANSFER"})
MAX_REQUESTS = 60           # tek okumada en çok bu kadar Binance isteği (yaklaşık 20 bin satıra yeter); aşarsa kapı kapanır
PAGE_LIMIT = 1000
FRESH_SECONDS = 30.0        # giriş kapıları bu yaşa kadar önbelleği kullanır, daha eskiyse yeniden okur
STALE_OK_SECONDS = 300.0    # okuma başarısızsa bu yaştaki son defter kabul edilir; daha eskiyse kapı kapanır
BUCKETS = ("realized_pnl", "commission", "funding", "other")
_BUCKET_OF = {"REALIZED_PNL": "realized_pnl", "COMMISSION": "commission", "FUNDING_FEE": "funding"}


class LedgerUnavailable(RuntimeError):
    """Günlük gelir geçmişi okunamadı ya da doğrulanamadı."""


def day_start_ms(now: datetime | None = None) -> int:
    current = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    return int(current.replace(hour=0, minute=0, second=0, microsecond=0).timestamp() * 1000)


def _day_of(start_ms: int) -> str:
    return datetime.fromtimestamp(start_ms / 1000, tz=timezone.utc).date().isoformat()


async def fetch(client: Any, now: datetime | None = None, *, since_ms: int | None = None) -> tuple[list[dict[str, Any]], int, int]:
    """Bugünün gelir satırları. Eksik/bozuk/çakışan veri → LedgerUnavailable (tahmin yapılmaz).

    Binance 2026-10-15'ten beri /fapi/v1/income için `page` parametresini DESTEKLEMİYOR (yok sayılıyor): eski sayfalı okuma,
    gün içinde 1000+ satır olunca her sayfada aynı 1000 satırı alıp "sayfa sınırı aşıldı" hatasına düşüyordu. Artık yalnız
    startTime/endTime kullanılır: bir pencere `limit` kadar satır döndürürse kesilmiş olabilir → atılır ve pencere ikiye bölünüp
    yeniden okunur (sıralamadan bağımsız; pencereler çakışmaz). Yalnız `limit`ten az satır dönen pencere eksiksiz sayılır."""
    current = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    start_ms, end_ms = day_start_ms(current), int(current.timestamp() * 1000)
    rows: list[dict[str, Any]] = []
    # since_ms verilirse yalnız [since_ms, şimdi] okunur (artımlı yenileme); dönen start_ms yine gün başıdır.
    low_ms = start_ms if since_ms is None else min(end_ms, max(start_ms, int(since_ms)))
    pending: list[tuple[int, int]] = [(low_ms, end_ms)]
    requests = 0
    while pending:
        low, high = pending.pop()
        requests += 1
        if requests > MAX_REQUESTS:
            raise LedgerUnavailable("Günlük gelir geçmişi istek sınırını aştı; eksik hesap yapılmaz.")
        try:
            batch = await client.signed("GET", "/fapi/v1/income", {"startTime": low, "endTime": high, "limit": PAGE_LIMIT})
        except Exception as exc:  # noqa: BLE001 - istemci hatası sınıfı çağırana göre değişir; hepsi "okunamadı"
            raise LedgerUnavailable("Binance gelir geçmişi okunamadı.") from exc
        if not isinstance(batch, list):
            raise LedgerUnavailable("Binance gelir geçmişi yanıtı geçersiz.")
        if len(batch) < PAGE_LIMIT:
            rows.extend(batch)
            continue
        if low >= high:  # tek milisaniyede 1000+ satır: bölünemez, eksiksiz okunamaz
            raise LedgerUnavailable("Aynı anda 1000'den fazla gelir satırı var; eksik hesap yapılmaz.")
        middle = (low + high) // 2
        pending.append((middle + 1, high))
        pending.append((low, middle))
    return rows, start_ms, end_ms


def build(rows: list[Any], start_ms: int, end_ms: int, *, fetched_at: float | None = None) -> dict[str, Any]:
    """Satırları doğrular ve özetler. Kural original_v2_live.daily_guard ile aynı: yalnız USDT, tekrar eden ya da gün dışı
    satır yok; transferler hariç her gelir türü kâr/zarardır."""
    seen: set[tuple[str, str]] = set()
    totals = {name: Decimal(0) for name in BUCKETS}
    compact: list[tuple[str, str, int, float]] = []
    for row in rows:
        if (not isinstance(row, dict) or row.get("asset") != "USDT"
                or not {"incomeType", "tranId", "time", "income"}.issubset(row)):
            raise LedgerUnavailable("USDT günlük gelir satırı doğrulanamadı.")
        key = (str(row["incomeType"]), str(row["tranId"]))
        try:
            stamp = int(row["time"])
            amount = Decimal(str(row["income"]))
        except (TypeError, ValueError, InvalidOperation) as exc:
            raise LedgerUnavailable("Günlük gelir satırı geçersiz.") from exc
        if key in seen or not start_ms <= stamp <= end_ms or not amount.is_finite():
            raise LedgerUnavailable("Günlük gelir satırlarında çakışma ya da gün dışı kayıt var.")
        seen.add(key)
        kind = str(row["incomeType"])
        if kind in TRANSFER_TYPES:
            continue
        totals[_BUCKET_OF.get(kind, "other")] += amount
        compact.append((str(row.get("symbol") or "").upper(), kind, stamp, float(amount)))
    summary = {name: round(float(value), 8) for name, value in totals.items()}
    summary["net"] = round(float(sum(totals.values())), 8)
    return {"day": _day_of(start_ms), "start_ms": start_ms, "end_ms": end_ms,
            "fetched_at": time.time() if fetched_at is None else fetched_at, "totals": summary, "rows": compact,
            "source": "BINANCE_INCOME"}


def store(state: dict[str, Any], ledger: dict[str, Any]) -> dict[str, Any]:
    if isinstance(state, dict):
        state[KEY] = ledger
    return ledger


def cached(state: dict[str, Any], *, max_age: float = STALE_OK_SECONDS, now: float | None = None) -> dict[str, Any] | None:
    """Aynı UTC güne ait ve en fazla max_age saniyelik defter; yoksa None. Gün dönünce eski defter kullanılmaz."""
    ledger = state.get(KEY) if isinstance(state, dict) else None
    if not isinstance(ledger, dict):
        return None
    stamp = time.time() if now is None else now
    if ledger.get("day") != _day_of(day_start_ms(datetime.fromtimestamp(stamp, tz=timezone.utc))):
        return None
    if stamp - float(ledger.get("fetched_at") or 0) > max_age:
        return None
    return ledger


# Artımlı okuma: defter 10-30 sn'de bir yenilenir. Her seferinde günün TAMAMINI okumak, çok işlemli günde (1000+ satır)
# dakikada onlarca ağır /income isteğine (ağırlık 30) çıkıp IP ağırlık sınırını dolduruyor, emir/kapatma isteklerini dakika
# sonuna kadar bekletiyordu. Artık son okumanın biraz öncesinden (OVERLAP) bugüne kadar okunur, satırlar tranId ile
# birleştirilir. Geç düşen satırları kaçırmamak için FULL_RESYNC_SECONDS'ta bir ve gün dönünce tam okuma yapılır.
INCREMENTAL_OVERLAP_MS = 5 * 60 * 1000
FULL_RESYNC_SECONDS = 600.0
_RAW: dict[int, dict[str, Any]] = {}


def _row_key(row: Any) -> tuple[str, str] | None:
    if not isinstance(row, dict) or "incomeType" not in row or "tranId" not in row:
        return None
    return (str(row["incomeType"]), str(row["tranId"]))


async def _read_rows(client: Any, state: dict[str, Any]) -> tuple[list[dict[str, Any]], int, int]:
    now = datetime.now(timezone.utc)
    day = _day_of(day_start_ms(now))
    cache = _RAW.get(id(state))
    usable = (cache is not None and cache.get("state") is state and cache.get("day") == day
              and time.monotonic() - float(cache.get("full_at") or 0.0) < FULL_RESYNC_SECONDS)
    if usable:
        new_rows, start_ms, end_ms = await fetch(client, now, since_ms=int(cache["until_ms"]) - INCREMENTAL_OVERLAP_MS)
        merged = dict(cache["rows"])
        for row in new_rows:
            key = _row_key(row)
            if key is None:
                raise LedgerUnavailable("USDT günlük gelir satırı doğrulanamadı.")
            merged[key] = row
        full_at = float(cache["full_at"])
    else:
        rows, start_ms, end_ms = await fetch(client, now)
        merged = {}
        for index, row in enumerate(rows):
            # Tam okumada çakışan satır build() içinde reddedilir; anahtarsız satır da orada reddedilir.
            merged[_row_key(row) or ("__invalid__", str(index))] = row
        if len(merged) != len(rows):
            return rows, start_ms, end_ms  # build çakışmayı reddedecek; önbelleğe alma
        full_at = time.monotonic()
    if len(_RAW) > 1000:
        _RAW.clear()
    _RAW[id(state)] = {"state": state, "day": day, "rows": merged, "until_ms": end_ms, "full_at": full_at}
    return list(merged.values()), start_ms, end_ms


async def refresh(client: Any, state: dict[str, Any], *, max_age: float = FRESH_SECONDS,
                  stale_ok: float = STALE_OK_SECONDS) -> dict[str, Any]:
    """Yeterince taze defter varsa onu, yoksa yeniden okur (artımlı). Okuma başarısızsa stale_ok yaşına kadar son defteri
    döndürür (stale=True), daha eskiyse LedgerUnavailable — çağıran kapı yeni girişi kapatır."""
    fresh = cached(state, max_age=max_age)
    if fresh is not None:
        return fresh
    try:
        rows, start_ms, end_ms = await _read_rows(client, state)
        try:
            return store(state, build(rows, start_ms, end_ms))
        except LedgerUnavailable:
            _RAW.pop(id(state), None)  # bozuk birleşim önbellekte kalmasın; sonraki okuma tam okur
            raise
    except LedgerUnavailable:
        fallback = cached(state, max_age=stale_ok)
        if fallback is not None:
            return {**fallback, "stale": True}
        raise


def window_totals(ledger: dict[str, Any], symbol: str, start_ms: int, end_ms: int | None = None) -> dict[str, float]:
    """Tek coin ve zaman aralığı (ör. bir grid'in yaşam süresi) için özet. Grid çalışırken o coine başka emir girmediği için
    aralıktaki satırlar o grid'e aittir: stop, acil kapanış, hedef, komisyon ve fonlama dahil."""
    symbol = str(symbol or "").upper()
    totals = {name: 0.0 for name in BUCKETS}
    for row_symbol, kind, stamp, amount in ledger.get("rows") or ():
        if row_symbol != symbol or stamp < start_ms or (end_ms is not None and stamp > end_ms):
            continue
        totals[_BUCKET_OF.get(kind, "other")] += amount
    out = {name: round(value, 8) for name, value in totals.items()}
    out["net"] = round(sum(totals.values()), 8)
    return out


def public(ledger: dict[str, Any] | None) -> dict[str, Any] | None:
    """Durum yanıtı için küçük özet (satırlar hariç)."""
    if not isinstance(ledger, dict):
        return None
    return {"day": ledger.get("day"), "fetched_at": ledger.get("fetched_at"), "source": ledger.get("source"),
            "stale": bool(ledger.get("stale")), **(ledger.get("totals") or {})}
