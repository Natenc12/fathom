import sys,random,glob,shutil,sqlite3
from hp import *
W,out=sys.argv[1:3]; r=random.Random(3); d=f"{S}/term"; shutil.rmtree(d,ignore_errors=True); os.makedirs(d+"/home"); lib=d+"/lib.sqlite3"
shutil.copy(f"{S}/libraries/large.sqlite3",lib)
extra=sorted(glob.glob(S+"/libraries/extra30/*")+glob.glob(S+"/libraries/extra/*")); log=[]; e=open(d+"/err","w")
def classes(h): return {c["name"]:c["files"] for c in h.do("list")["result"]["classes"]}
tot=dict(ask=0,review=0,delete=0,move=0,rename=0,bad=[])
def ok(op,x):
    if not x["ok"]: tot["bad"].append((op,(x["error"] or "")[:80]))
    return x
qid=0
for week in range(15):
    t0=time.time()
    for day in range(3):
        h=H(W,lib,d+"/home",e); cs=classes(h); start=h.ms; names=list(cs)
        for n in r.sample(names,3):
            conv=None
            for k in range(8):
                qid+=1; f=r.choice(cs[n]) if cs[n] else None
                x=ok("ask",h.do("ask",cls=n,question=f"How does the {r.choice(['river','enzyme','glacier','tariff','plasma','treaty'])} {r.choice(['cycle','growth','signal','policy','density'])} change number {qid}?",conversation=conv)); tot["ask"]+=1
                conv=(x.get("result") or {}).get("conversation",conv)
            q=ok("start",h.do("review-start",cls=n)); 
            for c in ((q.get("result") or {}).get("questions") or [])[:8]:
                ok("check",h.do("review-check",cls=n,question=c["id"] if "id" in c else c["question"],answer="the river balance cycle")); tot["review"]+=1
            if conv: ok("rename",h.do("rename-conversation",cls=n,number=conv,name=f"Week {week} {qid}")); tot["rename"]+=1
            if conv and day==1: ok("move",h.do("move-conversation",cls=n,number=conv,to=r.choice([m for m in names if m!=n]))); tot["move"]+=1
        if day==0:
            n=r.choice(names); ok("import",h.do("import",cls=n,files=r.sample(extra,4)))
            n=r.choice([m for m in names if len(cs[m])>5]); 
            for f in r.sample(cs[n],3): ok("delfile",h.do("delete-file",cls=n,file=f["id"])); tot["delete"]+=1
            ok("add",h.do("add-class",name=f"Trial {week}")); ok("import",h.do("import",cls=f"Trial {week}",files=extra[:3])); ok("delclass",h.do("delete-class",cls=f"Trial {week}"))
            while h.do("pack")["result"]["remaining"]: time.sleep(.2)
        if day==2: h.p.kill(); h.p.wait(); q=-1
        else: q=h.quit()
    c=sqlite3.connect(lib); fl=[c.execute(f"pragma {p}").fetchone()[0] for p in ("page_count","freelist_count")]; c.close()
    print(week,round(time.time()-t0),"s","list",start,"ms quit",q,"MB",os.path.getsize(lib)>>20,"free MB",fl[1]*4096>>20,os.listdir(d),flush=True)
c=sqlite3.connect(lib); print(tot["bad"][:8],{k:v for k,v in tot.items() if k!="bad"}); print(c.execute("pragma integrity_check").fetchone())
for t,n,b in c.execute("select name,sum(ncell),sum(pgsize)/1048576.0 from dbstat group by name order by 3 desc limit 14"): print(t,n,round(b,1))
print(os.popen(f"find {d}/home -type f | head; du -sh {d}/home /tmp 2>/dev/null").read())
