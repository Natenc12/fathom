"""Open each old library with the new code and compare everything saved."""
import sys, json, sqlite3, shutil, os, glob, hashlib, io, stat, time
from pathlib import Path
libs=Path(sys.argv[1]); work=Path(sys.argv[2]); shutil.rmtree(work,ignore_errors=True); work.mkdir()
import gct; print(gct.__path__[0] if hasattr(gct,'__path__') else gct)
from gct.library import Library, cli, helper, schema
from gct.providers.standin import StandInGeneration as G
def dump(path):
    k=sqlite3.connect(f"file:{path}?mode=ro",uri=True); k.text_factory=lambda b:b.decode("utf8","surrogateescape"); d={}
    for (t,) in k.execute("select name from sqlite_master where type='table' and name not like 'passages_fts%' and name not like 'sqlite_%'").fetchall():
        cols=[c[1] for c in k.execute(f'pragma table_info("{t}")')]
        d[t]=[dict(zip(cols,r)) for r in k.execute(f'select * from "{t}"')]
    k.close(); return d
def h(p): return hashlib.sha256(Path(p).read_bytes()).hexdigest()
def lost(before,after):
    out=[]
    for t,rows in before.items():
        if t not in after: out.append(f"{t}: table gone ({len(rows)} rows)"); continue
        now=after[t]
        if len(now)<len(rows): out.append(f"{t}: {len(rows)} -> {len(now)}")
        cols=[c for c in (rows[0] if rows else {}) if now and c in now[0]]
        dropped=[c for c in (rows[0] if rows else {}) if now and c not in now[0]]
        if dropped: out.append(f"{t}: columns gone {dropped}")
        have={json.dumps([r[c] for c in cols],default=lambda b:hashlib.md5(b).hexdigest()) for r in now}
        bad=[r for r in rows if json.dumps([r[c] for c in cols],default=lambda b:hashlib.md5(b).hexdigest()) not in have]
        for r in bad[:2]:
            same=[n for n in now if all(n.get(c)==r[c] for c in ("id","number") if c in r)] if "id" in r else []
            diff={c:(str(r[c])[:60],str(same[0][c])[:60]) for c in cols if same and same[0][c]!=r[c]}
            out.append(f"{t}: {len(bad)} changed, e.g. {diff or {c:str(r[c])[:40] for c in cols}}")
    return out
for v in range(1,16):
    src=libs/f"v{v}.sqlite3"; f=work/f"v{v}"; f.mkdir(); p=f/"lib.sqlite3"; shutil.copy(src,p); os.chmod(p,0o644)
    sha=h(p); before=dump(p); out=[]
    H=helper.Helper(cli._place(str(p)),G,out.append)
    def c(op,**k):
        H.handle(json.dumps({"id":len(out)+1,"op":op,**k}).encode()); return json.loads(out[-1])
    r=c("list"); after=dump(p)
    copies=[x for x in f.iterdir() if "before-upgrade" in x.name]
    print(f"== v{v} ok={r['ok']} notice={str(r['notice'])[:70]!r} modes={oct(stat.S_IMODE(p.stat().st_mode))},{[oct(stat.S_IMODE(x.stat().st_mode)) for x in copies]} copy_same={[h(x)==sha for x in copies]} files={sorted(x.name for x in f.iterdir())}")
    if not r["ok"]: print("   refused:",r["error"][-120:],"unchanged",h(p)==sha); continue
    for l in lost(before,after): print("   LOST/CHANGED",l)
    second=c("list"); 
    if second["notice"] or not second["ok"]: print("   second start:",second["notice"],second["error"])
    chk=c("check"); 
    if not chk["ok"] or "problem" in json.dumps(chk["result"]).lower(): print("   check:",json.dumps(chk)[:300])
    n=0
    while (r:=c("pictures"))["ok"] and r["result"].get("remaining") and n<50: n+=1
    while (r:=c("pack"))["ok"] and r["result"].get("remaining") and n<60: n+=1
    done=dump(p); L=lost(before,done)
    for l in L: print("   after pictures+pack",l)
    H1=json.loads(json.dumps(c("list")["result"]["classes"]))
    for k in H1:
        for t in c("conversations",**{"class":k["name"]})["result"]["conversations"]:
            s=c("show",**{"class":k["name"]},number=t["number"])
            if not s["ok"]: print("   show failed",k["name"],t["number"],s["error"])
        if k["files"]:
            a=c("ask",**{"class":k["name"]},question="What feeds base flow?" if "ydro" in k["name"] else "What absorbs light?",conversation=None)
            if not a["ok"] or a["result"]["state"]!="GROUNDED": print("   ask",a["error"],a["result"].get("state"))
            for op in ("map",): 
                x=c(op,**{"class":k["name"]}); 
                if not x["ok"]: print("  ",op,x["error"])
            for d in k["files"]:
                x=c("page",**{"class":k["name"]},file=d["id"],number=1)
                if not x["ok"]: print("   page",d["filename"],x["error"])
    rv=c("review"); 
    if not rv["ok"]: print("   review",rv["error"])
    for x in [p,*copies]:
        b=x.read_bytes()
        if b"ZQXDELETED" in b: print("   DELETED TEXT still in",x.name,b.count(b"ZQXDELETED"))
