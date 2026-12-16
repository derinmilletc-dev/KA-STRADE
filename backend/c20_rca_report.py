"""C20 kök neden analizi, AŞAMA 2: `rows_*.csv` üzerinde YALNIZ açıklayıcı tablolar. Eşik/filtre değişmez, yeni performans testi yok, VALID yok.
Her grup tablosu aynı ölçüleri taşır; gün-küme bootstrap (2000, tohum 20) yalnız n>=100 gruplarda aralık verir. Kuvvet iddiası YOK: tablolar nedensellik kanıtı değildir.
  python c20_rca_report.py studies/c20-data/rca
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
from scipy import stats

D = Path(sys.argv[1])
DAY = 86_400_000
RNG_SEED = 20


def load(name):
    df = pd.read_csv(D / name)
    df["s"] = np.where(df["side"] == "LONG", 1, -1)
    return df


def cost_cols(df, c_stop=None):
    """Maliyet muhasebesi (yeniden simülasyon DEĞİL): net = ham_brüt − giriş_kayma/spread − çıkış_kayma/spread − komisyon − funding. Hepsi USDT, R = USDT / (qty*stop_dist)."""
    s = df["s"]
    ru = df["qty"] * df["stop_dist"]
    if c_stop is None:                                                     # STOP işlemlerinde stop altı kayma(+yarım spread) bps: exit = stop*(1 - s*c/1e4)
        m = df["reason"] == "STOP"
        c_stop = float(((1 - df.loc[m, "exit"] / df.loc[m, "stop"]) * s[m] * 1e4).median())
    raw = df["exit_raw"].copy()
    be = df["reason"] == "BE_STOP"
    raw[be] = df.loc[be, "exit"] / (1 - s[be] * c_stop / 1e4)
    df["exit_raw2"] = raw
    df["r_unit"] = ru
    df["gross_usdt"] = s * (raw - df["ref_open"]) * df["qty"]
    df["entry_cost"] = s * (df["fill"] - df["ref_open"]) * df["qty"]
    df["exit_cost"] = s * (raw - df["exit"]) * df["qty"]
    df["fees"] = df["qty"] * (df["fill"] + df["exit"]) * 5.0 / 1e4
    half = 1.0                                                             # spread varsayımı 2 bp → yarım 1 bp (varsayım; gerçek tarihsel spread YOK)
    df["spread_cost"] = df["qty"] * (df["ref_open"] + raw) * half / 1e4
    df["slip_cost"] = df["entry_cost"] + df["exit_cost"] - df["spread_cost"]
    df["gross_r"] = df["gross_usdt"] / ru
    for k in ("fees", "spread_cost", "slip_cost", "funding_usdt"):
        df[k + "_r"] = df[k] / ru
    df["cost_r"] = df["gross_r"] - df["net_r"]
    resid = df["gross_usdt"] - df["entry_cost"] - df["exit_cost"] - df["fees"] - df["funding_usdt"] - df["net_usdt"]
    return c_stop, float(resid.abs().max())


def boot(df, col="net_r", it=2000):
    d = (df["entry_ms"] // DAY).to_numpy()
    v = df[col].to_numpy()
    u, inv = np.unique(d, return_inverse=True)
    sums = np.bincount(inv, weights=v)
    cnt = np.bincount(inv).astype(float)
    rng = np.random.default_rng(RNG_SEED)
    idx = rng.integers(0, len(u), size=(it, len(u)))
    m = sums[idx].sum(1) / cnt[idx].sum(1)
    return float(np.quantile(m, 0.025)), float(np.quantile(m, 0.975))


def row(df, name, section, ci=True):
    n = len(df)
    if n == 0:
        return {"section": section, "group": name, "n": 0}
    w = df.loc[df.net_r > 0, "net_r"].sum()
    l = -df.loc[df.net_r < 0, "net_r"].sum()
    out = {"section": section, "group": name, "n": n, "share": n / ALLN, "mean_net_r": df.net_r.mean(), "sum_net_r": df.net_r.sum(), "mean_gross_r": df.gross_r.mean(), "mean_cost_r": df.cost_r.mean(),
           "win_rate": (df.net_r > 0).mean(), "pf": (w / l) if l > 0 else np.inf, "mean_hold_s": df.hold_s.mean(), "median_net_r": df.net_r.median()}
    if ci and n >= 100:
        out["ci_lo"], out["ci_hi"] = boot(df)
    return out


def quint(df, col, section, q=5):
    d = df.dropna(subset=[col])
    try:
        b = pd.qcut(d[col], q, duplicates="drop")
    except ValueError:
        return []
    rows = []
    for k, g in d.groupby(b, observed=True):
        rows.append(row(g, f"{col} {k}", section))
    rho, p = stats.spearmanr(d[col], d["net_r"])
    rows.append({"section": section, "group": f"{col} SPEARMAN(net_r)", "n": len(d), "mean_net_r": rho, "ci_lo": p, "ci_hi": np.nan, "note": "mean_net_r=rho, ci_lo=p (günler arası bağımlılık yok sayılır; çoklu karşılaştırma düzeltilmedi)"})
    return rows


ev, rd, rv = load("rows_events.csv"), load("rows_random.csv"), load("rows_reverse.csv")
btc = np.array(json.loads((D / "btc_5m_close.json").read_text()))
cs, res = cost_cols(ev)
for x in (rd, rv):
    cost_cols(x, cs)
ALLN = len(ev)
S = {"c_stop_bps_incl_half_spread": cs, "accounting_identity_max_abs_residual_usdt": res}

# --- BTC/piyasa bağlamı (yalnız karar anına kadar olan geçmiş kapanışlar)
bt, bc = btc[:, 0], btc[:, 1]
j = np.searchsorted(bt, ev["decision_ms"].to_numpy(), side="right") - 1
ok = (j >= 288) & (bt[np.clip(j, 0, len(bt) - 1)] == ev["decision_ms"].to_numpy())
ev["btc_ret_24h_aligned"] = np.where(ok, ev["s"] * (bc[j] / bc[np.clip(j - 288, 0, None)] - 1), np.nan)
ev["btc_ret_1h_aligned"] = np.where(ok, ev["s"] * (bc[j] / bc[np.clip(j - 12, 0, None)] - 1), np.nan)
ev["btc_er_24h"] = [np.nan if not o else (abs(bc[k] - bc[k - 288]) / np.abs(np.diff(bc[k - 288:k + 1])).sum()) for k, o in zip(j, ok)]
S["btc_context_coverage"] = float(ok.mean())
ev["hour"] = (ev["decision_ms"] // 3_600_000) % 24
ev["month"] = pd.to_datetime(ev["decision_ms"], unit="ms").dt.strftime("%Y-%m")
ev["weekday"] = pd.to_datetime(ev["decision_ms"], unit="ms").dt.dayofweek

# ============ A: çıkış analizi
rows = [row(ev, "ALL", "exit")]
for r_, g in ev.groupby("reason"):
    x = row(g, r_, "exit")
    x["share_of_total_net_r"] = g.net_r.sum() / ev.net_r.sum()
    x["mean_mfe_pre_r"], x["mean_mae_pre_r"] = g.mfe_pre_r.mean(), g.mae_pre_r.mean()
    x["mean_stop_atr"], x["mean_tp_atr"] = g.stop_atr.mean(), g.tp_atr.mean()
    rows.append(x)
for (r_, sd_), g in ev.groupby(["reason", "side"]):
    rows.append(row(g, f"{r_}|{sd_}", "exit_by_side", ci=False))
st = ev[ev.reason == "STOP"]
rows.append(row(ev[ev.reason.isin(["STOP", "BE_STOP"])], "STOP+BE_STOP", "exit"))
pd.DataFrame(rows).to_csv(D / "c20_exit_analysis.csv", index=False)
S["exit"] = {r["group"]: {k: (round(v, 4) if isinstance(v, float) else v) for k, v in r.items() if k in ("n", "share", "mean_net_r", "sum_net_r", "share_of_total_net_r", "mean_gross_r", "win_rate", "mean_hold_s", "mean_mfe_pre_r", "mean_mae_pre_r")} for r in rows if r["section"] == "exit"}
w = ev[ev.net_r > 0].net_r
l = ev[ev.net_r < 0].net_r
S["avg_win_r"], S["avg_loss_r"], S["win_rate"] = float(w.mean()), float(l.mean()), float((ev.net_r > 0).mean())
S["breakeven_win_rate_at_observed_win_loss"] = float(-l.mean() / (w.mean() - l.mean()))
S["planned_net_rr_mean"] = float(ev.net_rr_plan.mean())

# ============ B: MFE/MAE ve erken davranış
rows = []
for c in ("mfe_pre_r", "mae_pre_r", "mfe_all_r", "mae_all_r", "mfe_pre_tpfrac"):
    q = ev[c].dropna().quantile([.1, .25, .5, .75, .9, .99])
    rows.append({"section": "dist", "group": c, "n": int(ev[c].notna().sum()), "mean": ev[c].mean(), **{f"q{int(k * 100)}": v for k, v in q.items()}})
for r_, g in ev.groupby("reason"):
    for c in ("mfe_pre_r", "mae_pre_r", "mfe_pre_tpfrac"):
        q = g[c].dropna().quantile([.25, .5, .75])
        rows.append({"section": "dist_by_reason", "group": f"{r_}|{c}", "n": int(g[c].notna().sum()), "mean": g[c].mean(), "q25": q[.25], "q50": q[.5], "q75": q[.75]})
notp = ev[ev.reason != "TP"]
for th in (0.25, 0.5, 0.6, 0.75, 0.9):
    g = notp[notp.mfe_pre_tpfrac >= th]
    rows.append({"section": "near_target", "group": f"non-TP trades with pre-exit MFE >= {th} of TP distance", "n": len(g), "share": len(g) / len(notp), "mean_net_r": g.net_r.mean(), "sum_net_r": g.net_r.sum()})
for th in (60, 120, 180, 300, 600, 900, 1200, 1800):
    pass
bins = [0, 60, 180, 300, 600, 900, 1200, 1801]
ev["hold_bin"] = pd.cut(ev.hold_s, bins, right=True)
for k, g in ev.groupby("hold_bin", observed=True):
    rows.append({**row(g, f"hold {k}", "hold_bucket"), "stop_share": (g.reason == "STOP").mean(), "tp_share": (g.reason == "TP").mean()})
st = ev[ev.reason == "STOP"]
rows.append({"section": "quick_stop", "group": "STOP within 1 min (hold<=60s)", "n": int((st.hold_s <= 60).sum()), "share": float((st.hold_s <= 60).mean()), "share_of_all_trades": float((st.hold_s <= 60).sum() / ALLN)})
rows.append({"section": "quick_stop", "group": "STOP within 3 min (hold<=180s)", "n": int((st.hold_s <= 180).sum()), "share": float((st.hold_s <= 180).mean()), "share_of_all_trades": float((st.hold_s <= 180).sum() / ALLN)})
rows.append({"section": "quick_stop", "group": "STOP within 5 min", "n": int((st.hold_s <= 300).sum()), "share": float((st.hold_s <= 300).mean()), "share_of_all_trades": float((st.hold_s <= 300).sum() / ALLN)})
for n in (1, 3, 5, 10, 15, 30):
    for sd_, g in [("ALL", ev)] + list(ev.groupby("side")):
        v = g[f"mv{n}m_r"].dropna()
        b = g[f"mv{n}m_bps"].dropna()
        d = g.dropna(subset=[f"mv{n}m_r"]).copy()
        d["x"] = d[f"mv{n}m_bps"]
        lo, hi = boot(d, "x") if len(d) >= 100 else (np.nan, np.nan)
        rows.append({"section": "path_after_entry", "group": f"+{n}m close, {sd_}", "n": len(v), "mean_r": v.mean(), "median_r": v.median(), "mean_bps": b.mean(), "ci_lo_bps": lo, "ci_hi_bps": hi, "share_positive": float((v > 0).mean()),
                     "share_beyond_cost_round_trip": float((b > (ev.cost_r * ev.stop_dist / ev.fill * 1e4).mean()).mean())})
rows.append({"section": "path_after_entry", "group": "mean round-trip cost bps (fees+spread+slippage+funding), events", "mean_bps": float((ev.cost_r * ev.stop_dist / ev.fill * 1e4).mean())})
pd.DataFrame(rows).to_csv(D / "c20_mfe_mae_analysis.csv", index=False)
S["mfe_mae"] = {r["group"]: {k: (round(v, 4) if isinstance(v, float) else v) for k, v in r.items() if k not in ("section", "group")} for r in rows if r["section"] in ("dist", "near_target", "quick_stop", "path_after_entry")}
S["hold_buckets"] = {r["group"]: (r["n"], round(r["mean_net_r"], 3), round(r["stop_share"], 3), round(r["tp_share"], 3)) for r in rows if r["section"] == "hold_bucket"}

# ============ C: yön
rows = [row(ev, "EVENT ALL", "direction")]
for sd_, g in ev.groupby("side"):
    rows.append(row(g, f"EVENT {sd_}", "direction"))
for nm, df in (("RANDOM", rd), ("REVERSE", rv)):
    rows.append(row(df, f"{nm} ALL", "direction"))
    for sd_, g in df.groupby("side"):
        rows.append(row(g, f"{nm} {sd_}", "direction", ci=False))
for (sd_, r_), g in ev.groupby(["side", "reason"]):
    rows.append(row(g, f"EVENT {sd_} {r_}", "direction_by_exit", ci=False))
for m_, g in ev.groupby(["month", "side"]):
    rows.append(row(g, f"EVENT {m_[0]} {m_[1]}", "direction_by_month", ci=False))
pd.DataFrame(rows).to_csv(D / "c20_direction_analysis.csv", index=False)
S["direction"] = {r["group"]: {k: (round(v, 4) if isinstance(v, float) else v) for k, v in r.items() if k in ("n", "mean_net_r", "mean_gross_r", "mean_cost_r", "win_rate", "pf", "ci_lo", "ci_hi")} for r in rows if r["section"] == "direction"}

# ============ E: maliyet
rows = []
for nm, df in (("EVENT", ev), ("RANDOM", rd), ("REVERSE", rv)):
    r = {"section": "cost", "group": nm, "n": len(df), "mean_net_r": df.net_r.mean(), "mean_gross_r": df.gross_r.mean(), "mean_cost_r": df.cost_r.mean(), "fees_r": df.fees_r.mean(), "spread_assumed_r": df.spread_cost_r.mean(),
         "slippage_assumed_r": df.slip_cost_r.mean(), "funding_r": df.funding_usdt_r.mean(), "sum_gross_usdt": df.gross_usdt.sum(), "sum_fees_usdt": df.fees.sum(), "sum_spread_usdt": df.spread_cost.sum(),
         "sum_slip_usdt": df.slip_cost.sum(), "sum_funding_usdt": df.funding_usdt.sum(), "sum_net_usdt": df.net_usdt.sum(), "mean_gross_usdt_per_trade": df.gross_usdt.mean(), "mean_net_usdt_per_trade": df.net_usdt.mean()}
    r["ci_gross_lo"], r["ci_gross_hi"] = boot(df, "gross_r")
    rows.append(r)
for r_, g in ev.groupby("reason"):
    rows.append({"section": "cost_by_exit", "group": r_, "n": len(g), "mean_gross_r": g.gross_r.mean(), "mean_cost_r": g.cost_r.mean(), "mean_net_r": g.net_r.mean(), "fees_r": g.fees_r.mean(), "spread_assumed_r": g.spread_cost_r.mean(), "slippage_assumed_r": g.slip_cost_r.mean()})
ev["cost_bps"] = ev.cost_r * ev.stop_dist / ev.fill * 1e4
rows.append({"section": "cost_geometry", "group": "stop distance bps (median/mean)", "mean": ev.stop_dist_bps.mean(), "median": ev.stop_dist_bps.median(), "q10": ev.stop_dist_bps.quantile(.1), "q90": ev.stop_dist_bps.quantile(.9)})
rows.append({"section": "cost_geometry", "group": "tp distance bps", "mean": ev.tp_dist_bps.mean(), "median": ev.tp_dist_bps.median(), "q10": ev.tp_dist_bps.quantile(.1), "q90": ev.tp_dist_bps.quantile(.9)})
rows.append({"section": "cost_geometry", "group": "round-trip cost bps", "mean": ev.cost_bps.mean(), "median": ev.cost_bps.median()})
rows.append({"section": "cost_geometry", "group": "cost as share of stop distance", "mean": (ev.cost_bps / ev.stop_dist_bps).mean(), "median": (ev.cost_bps / ev.stop_dist_bps).median()})
rows.append({"section": "cost_geometry", "group": "stop distance in ATR", "mean": ev.stop_atr.mean(), "median": ev.stop_atr.median()})
rows.append({"section": "cost_geometry", "group": "structure_capped share", "mean": ev.structure_capped.mean()})
rows.append({"section": "cost_geometry", "group": "stop vs median 1m range (bps) ratio", "mean": (ev.stop_dist_bps / ev.range1m_med_bps).mean(), "median": (ev.stop_dist_bps / ev.range1m_med_bps).median()})
pd.DataFrame(rows).to_csv(D / "c20_cost_analysis.csv", index=False)
S["cost"] = {r["group"]: {k: (round(v, 4) if isinstance(v, float) else v) for k, v in r.items() if k not in ("section", "group")} for r in rows}

# ============ D: sinyal kalitesi + piyasa koşulu
rows = []
for c in ("move_atr", "atr_pct", "volume_ratio", "expansion", "close_location", "ctx_dist_atr", "breakout_dist_atr", "entry_vs_signal_close_atr", "stop_atr", "stop_dist_bps", "qv24h", "sym_er_24h", "sym_ret_24h", "prior_1m_ret_bps"):
    rows += quint(ev, c, "signal_quality")
pd.DataFrame(rows).to_csv(D / "c20_signal_quality_analysis.csv", index=False)
S["signal_quality_spearman"] = {r["group"].split()[0]: (round(r["mean_net_r"], 4), float(f"{r['ci_lo']:.3g}")) for r in rows if "SPEARMAN" in r["group"]}
S["signal_quality_extremes"] = {}
for c in ("move_atr", "atr_pct", "volume_ratio", "ctx_dist_atr", "breakout_dist_atr", "stop_dist_bps"):
    g = [r for r in rows if r["group"].startswith(c + " (") ]
    S["signal_quality_extremes"][c] = [(r["group"][len(c) + 1:], r["n"], round(r["mean_net_r"], 3), round(r["mean_gross_r"], 3)) for r in g]

rows = []
for m_, g in ev.groupby("month"):
    rows.append(row(g, m_, "month"))
for h_, g in ev.groupby(ev.hour // 4):
    rows.append(row(g, f"UTC hours {h_ * 4:02d}-{h_ * 4 + 3:02d}", "hour_block"))
for h_, g in ev.groupby("hour"):
    rows.append(row(g, f"UTC hour {h_:02d}", "hour", ci=False))
for w_, g in ev.groupby("weekday"):
    rows.append(row(g, f"weekday {w_}", "weekday", ci=False))
for c, nm in (("atr_pct", "ATR% (volatility)"), ("btc_er_24h", "BTC 24h efficiency ratio (trend proxy)"), ("sym_er_24h", "symbol 24h efficiency ratio (trend proxy)")):
    d = ev.dropna(subset=[c])
    b = pd.qcut(d[c], 3, labels=["low", "mid", "high"])
    for k, g in d.groupby(b, observed=True):
        lo, hi = g[c].min(), g[c].max()
        rows.append(row(g, f"{nm} tercile {k} [{lo:.4g},{hi:.4g}]", "regime"))
for c, nm in (("btc_ret_24h_aligned", "BTC 24h return aligned with trade side"), ("btc_ret_1h_aligned", "BTC 1h return aligned with trade side"), ("sym_ret_24h", "symbol 24h return aligned with side")):
    d = ev.dropna(subset=[c])
    rows.append(row(d[d[c] > 0], f"{nm}: aligned (>0)", "regime"))
    rows.append(row(d[d[c] <= 0], f"{nm}: against (<=0)", "regime"))
for sd_, g in ev.groupby("side"):
    for k, gg in g.groupby(pd.qcut(g["atr_pct"], 3, labels=["low", "mid", "high"]), observed=True):
        rows.append(row(gg, f"{sd_} ATR% tercile {k}", "regime_side", ci=False))
sy = ev.groupby("symbol").agg(n=("net_r", "size"), sum_r=("net_r", "sum"), mean_r=("net_r", "mean"), gross=("gross_r", "mean"), atr_pct=("atr_pct", "mean"), stop_bps=("stop_dist_bps", "mean")).sort_values("sum_r")
for k, r in sy.iterrows():
    rows.append({"section": "symbol", "group": k, "n": int(r.n), "sum_net_r": r.sum_r, "mean_net_r": r.mean_r, "mean_gross_r": r.gross, "atr_pct": r.atr_pct, "stop_bps": r.stop_bps})
pd.DataFrame(rows).to_csv(D / "c20_market_regime_analysis.csv", index=False)
S["regime"] = {r["group"]: {k: (round(v, 4) if isinstance(v, float) else v) for k, v in r.items() if k in ("n", "mean_net_r", "mean_gross_r", "win_rate", "pf", "ci_lo", "ci_hi")} for r in rows if r["section"] in ("month", "hour_block", "regime", "regime_side")}
S["symbols"] = {"n": len(sy), "share_negative_mean": float((sy.mean_r < 0).mean()), "worst5_sum_r": float(sy.sum_r.head(5).sum()), "share_of_total_loss_worst10": float(sy.sum_r.head(10).sum() / sy.sum_r.sum()),
                "best5": sy.tail(5)[["n", "sum_r", "mean_r"]].round(3).to_dict("index"), "worst5": sy.head(5)[["n", "sum_r", "mean_r"]].round(3).to_dict("index"),
                "corr_symbol_mean_r_vs_atr_pct": float(sy.mean_r.corr(sy.atr_pct, method="spearman")), "corr_symbol_mean_r_vs_stop_bps": float(sy.mean_r.corr(sy.stop_bps, method="spearman"))}
S["day_summary"] = {"days": int(ev.entry_ms.floordiv(DAY).nunique())}
(D / "summary.json").write_text(json.dumps(S, indent=1, default=float), encoding="utf-8")
print(json.dumps(S, indent=1, default=float))
