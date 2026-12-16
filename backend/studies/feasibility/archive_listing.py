import json,re,subprocess,urllib.parse,sys
from concurrent.futures import ThreadPoolExecutor
LIST="https://s3-ap-northeast-1.amazonaws.com/data.binance.vision"
def ls(prefix,delim="/"):
    out=[];marker=None
    while True:
        q={"delimiter":delim,"prefix":prefix}
        if marker:q["marker"]=marker
        u=LIST+"?"+urllib.parse.urlencode(q)
        x=subprocess.run(["curl","-sS","-m","40",u],capture_output=True,text=True).stdout
        out+=re.findall(r"<Key>([^<]+)</Key>",x)+["D:"+p for p in re.findall(r"<Prefix>([^<]+)</Prefix>",x)[1:]]
        if "<IsTruncated>true" in x:
            m=re.findall(r"<NextMarker>([^<]+)",x); marker=m[0] if m else out[-1].replace("D:","")
        else: break
    return out
if __name__=="__main__":
    for kind in ("monthly","daily"):
        r=ls(f"data/futures/um/{kind}/")
        print(kind,[x for x in r if x.startswith("D:")])
