import json,sys,statistics as st
rows=[json.loads(l) for f in sys.argv[1:] for l in open(f)]
trees=list(dict.fromkeys(r["tree"] for r in rows))
def flat(r):
    o={}
    for k,v in r.items():
        if k in("tree","size","lastAnswer","failed","errors"): continue
        if isinstance(v,dict): o|={f"{k}.{a}":b for a,b in v.items()}
        elif isinstance(v,list): o|={f"{k}.med":v[0],f"{k}.max":v[1]}
        else: o[k]=v
    return o
for z in dict.fromkeys(r["size"] for r in rows):
    print(f"== {z}  runs:",{t:sum(r['size']==z and r['tree']==t for r in rows) for t in trees})
    g={t:[flat(r) for r in rows if r["size"]==z and r["tree"]==t] for t in trees}
    ks=list(dict.fromkeys(k for t in trees for r in g[t] for k in r))
    print(f"{'':18}"+"".join(f"{t:>20}" for t in trees))
    for k in ks:
        print(f"{k:18}"+"".join((lambda v:f"{st.median(v):>9.0f} ({min(v)}-{max(v)})".rjust(20) if v else " "*20)([r[k] for r in g[t] if k in r and r[k] is not None]) for t in trees))
    for t in trees:
        for r in rows:
            if r["tree"]==t and r["size"]==z and ("failed" in r or "errors" in r): print(t,r.get("failed","")[:200],r.get("errors",""))
