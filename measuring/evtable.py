import json,sys,statistics as st
rows=[json.loads(l) for f in sys.argv[1:] for l in open(f)]
def flat(r):
    o={}
    for k,v in r.items():
        if isinstance(v,dict): o.update({f"{k}.{a}":b for a,b in v.items()})
        elif isinstance(v,list):
            if v and isinstance(v[0],(int,float)): o[k]=st.median(v); o[k+".max"]=max(v)
        elif isinstance(v,bool) or isinstance(v,(int,float)): o[k]=v
    return o
trees=["before","main","tail"]; trees+= [t for t in dict.fromkeys(r["tree"] for r in rows) if t not in trees]
g={t:[flat(r) for r in rows if r["tree"]==t] for t in trees}
print("failed:",[(r["tree"],r["failed"][:200]) for r in rows if "failed" in r],"errors",[r["errors"] for r in rows if "errors" in r])
print(f"{'':18}"+"".join(f"{t+' n='+str(len(g[t])):>26}" for t in trees))
for k in dict.fromkeys(k for t in trees for r in g[t] for k in r):
    print(f"{k:18}"+"".join((lambda v: f"{st.median(v):>12.5g} [{min(v):.5g}-{max(v):.5g}]".rjust(26) if v else " "*26)([r[k] for r in g[t] if k in r]) for t in trees))
