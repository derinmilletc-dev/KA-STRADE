import json,re,sys
from concurrent.futures import ThreadPoolExecutor
from inv import ls
uni=json.load(open('backend/studies/c20-data/c20_universe.json'))["symbols"]
syms=[s if isinstance(s,str) else s.get("symbol") for s in uni]
print(len(syms),syms[:3])
def mon(path,sym):
    r=[x for x in ls(path) if not x.startswith("D:") and x.endswith(".zip")]
    ms=sorted(re.findall(r"(\d{4}-\d{2})\.zip$",k)[0] for k in r if re.findall(r"(\d{4}-\d{2})\.zip$",k))
    return ms
def job(sym):
    d={}
    for nm,p in [("k1m",f"data/futures/um/monthly/klines/{sym}/1m/"),("k5m",f"data/futures/um/monthly/klines/{sym}/5m/"),("k15m",f"data/futures/um/monthly/klines/{sym}/15m/"),("k1h",f"data/futures/um/monthly/klines/{sym}/1h/"),
                 ("funding",f"data/futures/um/monthly/fundingRate/{sym}/"),("bookTicker_m",f"data/futures/um/monthly/bookTicker/{sym}/"),("aggTrades_m",f"data/futures/um/monthly/aggTrades/{sym}/"),("trades_m",f"data/futures/um/monthly/trades/{sym}/"),("mark1m",f"data/futures/um/monthly/markPriceKlines/{sym}/1m/")]:
        ms=mon(p,sym); d[nm]=[ms[0],ms[-1],len(ms)] if ms else None
    return sym,d
with ThreadPoolExecutor(8) as ex: res=dict(ex.map(job,syms))
json.dump(res,open('/tmp/inv/universe_monthly.json','w'),indent=0)
