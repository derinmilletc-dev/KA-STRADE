"""Kilitli H1 v13 (Revizyon 12) sabitleri (protokol §4–§9). Değerler kilitli `archive/h1_protocol_constants_v13_locked.json` ile testte karşılaştırılır; burada değiştirilmez.
v13, v12'nin sayısal sabitlerini değiştirmez (protokol §0.2)."""
PROTOCOL_ID = "h1-post-burst-fade-v13-DRAFT"          # kilitli dosyaların içindeki kimlik (başlık DRAFT kalır)
LOCK_PROTOCOL_ID = "h1-post-burst-fade-v13"           # h1-v13-lock-record.json içindeki bağlayıcı kimlik

BAR_1M_MS = 60_000
BAR_5M_MS = 300_000
DAY_MS = 86_400_000

ATR_PERIOD = 14
ATR_WARMUP_BARS = 100
BURST_BARS = 6
BURST_MOVE_ATR = 3.0
BURST_VOLUME_MULT = 3.0
VOL_BASELINE_WINDOWS = 1440
VOL_SUM_BARS = 6
CLOSE_LOC_MIN = 0.70
TRIGGER_WAIT_BARS = 6
MAX_RETRACE = 0.40

# Taban pencereleri: ilk pencere i-1445'te biter (i-1450..i-1445), son pencere i-6'da biter. Gerekli boşluksuz aralık: i-1450 .. i.
BASELINE_FIRST_END_OFFSET = 1445
BASELINE_LAST_END_OFFSET = 6
HISTORY_BARS_BEFORE_I = 1450

STOP_ATR = 0.10
STOP_MIN_ATR = 0.6
STOP_MAX_ATR = 2.0
TARGET_FRAC = 0.5
MIN_NET_RR = 1.2

COOLDOWN_MS = 60 * BAR_1M_MS
MAX_HOLD_MS = 60 * BAR_1M_MS

MIN_QV_24H_USDT = 10_000_000
QV_24H_BARS = 288
MIN_LISTING_DAYS = 30

FEE_BP = 5.0
SLIP_BP = 2.0
STOP_SLIP_MULT = 1.5

SPREAD_GATE_BP = 4.0
SPREAD_MIN_TICKS = 10
SPREAD_MAX_AGE_MS = 10_000
SPREAD_WINDOW_MS = 60_000
A_SPREAD_STOP_BP = 4.0

FUNDING_UNKNOWN_THRESHOLD_NUM = 1      # oran > 10%  <=>  N_NO_FUNDING_DATA * 10 > N_funding_checked (tam sayı karşılaştırması)
FUNDING_UNKNOWN_THRESHOLD_DEN = 10
FUNDING_REASONS = ("NO_FILE", "FEWER_THAN_2_ROWS", "INTERVAL_NOT_IN_1_2_4_8", "INTERVAL_INCONSISTENT", "ROW_GAP", "STALE")

HISTORY_STATUSES = ("KNOWN_FROM_ARCHIVE", "UNKNOWN_NO_FILE", "UNKNOWN_UNREADABLE", "UNKNOWN_BAD_TIMESTAMP", "UNKNOWN_CHECKSUM")
AGE_FOOTNOTE = ("Age is measured from the first archive bar. It may not equal the true listing date, "
                "and a re-listing under the same name cannot be detected.")

GATE_ORDER = ("NO_DATA", "LIQUIDITY", "AGE_LT_30/HISTORY_UNKNOWN", "NO_SPREAD", "SPREAD_GATE", "GEOMETRY", "NET_RR", "FUNDING")
REJECTION_LABELS = ("NO_DATA", "LIQUIDITY", "AGE_LT_30", "HISTORY_UNKNOWN", "NO_SPREAD", "SPREAD_GATE", "GEOMETRY", "NET_RR",
                    "NO_FUNDING_DATA", "FUNDING_WINDOW")
