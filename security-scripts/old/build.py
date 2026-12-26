import sys, json, io, os
from pathlib import Path
v=int(sys.argv[1]); mat=Path(sys.argv[2]); lib=Path(sys.argv[3])
import gct; assert f"/old/v{v}/" in gct.__path__[0] if hasattr(gct,'__path__') else 1, gct
log=[]
odd="Prüfung “Wk 2” 100% o'clock 🧪.pdf"
H="Hydro 🌊 “101” o'k"
if v==1:
    from gct.library import Library
    with Library(lib, create=True) if "create" in Library.__init__.__code__.co_varnames else Library(lib) as l:
        a=l.create_class(H); b=l.create_class("Biology"); c=l.create_class("ZQXDELETEDCLASS"); l.rename_class(b.id,"Biologie é"); l.delete_class(c.id)
elif v<6:
    from gct.library import cli
    from gct.providers.standin import StandInGeneration as G
    def t(*a):
        o,e=io.StringIO(),io.StringIO(); r=cli.main(["--library",str(lib),*a],generator=G,out=o,err=e); log.append((a[0],r,(e.getvalue() or "")[-160:] if r else ""))
    t("add-class",H); t("add-class","Biology"); t("import",H,str(mat/odd)); t("import",H,str(mat/"solved.pdf")); t("import",H,str(mat/"deck.pptx")); t("import","Biology",str(mat/"cells.pdf"))
    t("ask",H,"What feeds base flow?"); t("ask",H,"Who won the 1998 cup?"); t("ask","Biology","What absorbs light?")
    if v>=4: t("ask",H,"--in","1","What slows recharge of the water table?")
else:
    import inspect
    from gct.library import cli, helper
    from gct.providers.standin import StandInGeneration as G
    out=[]
    kw={}
    p=cli._place(str(lib)) if hasattr(cli,"_place") else cli._Place(lib,True)
    h=helper.Helper(p,G,out.append)
    def c(op,**f):
        n=len(out); h.handle(json.dumps({"id":n+1,"op":op,**f}).encode()); r=json.loads(out[-1]); log.append((op,r["ok"],None if r["ok"] else str(r["error"])[:140])); return r.get("result") or {}
    c("add-class",name=H); c("add-class",name="Biology"); K={"class":H}
    c("import",**K,files=[str(mat/odd),str(mat/"solved.pdf"),str(mat/"deck.pptx")]); c("import",**{"class":"Biology"},files=[str(mat/"cells.pdf")])
    if v>=9: c("import",**K,files=[str(mat/"secret.pdf")])
    c("ask",**K,question="What feeds base flow?",conversation=None); c("ask",**K,question="What slows recharge of the water table?",conversation=1); c("ask",**K,question="Who won the 1998 cup?",conversation=None); c("ask",**{"class":"Biology"},question="What absorbs light? 🌱",conversation=None)
    if v>=7:
        s=c("review-start",**K); cards=s.get("questions") or []
        for i,q in enumerate(cards[:3]): c("review-check",**K,question=q.get("id",q.get("number")),answer="Groundwater feeds it" if i else "clay")
        c("review-more",**K)
    if v>=8:
        c("ask",**K,question="How much storage is lost to sediment",conversation=None,mode="example"); c("ask",**K,question="How much storage is lost to sediment",conversation=None,mode="practice")
    files={f["filename"]:f.get("id") for k in c("list")["classes"] for f in k["files"]}
    if v>=10: c("ask",**K,question="What moves rain into soil?",conversation=None,files=[files["deck.pptx"]])
    while (r:=c("pictures")).get("remaining"): pass
    if v>=9:
        r=c("ask",**K,question="What does ZQXDELETEDFILE feed?",conversation=None); n=r.get("conversation")
        c("rename-conversation",**K,number=1,name="Mein Chat 🧪 “a%b”",title="Mein Chat 🧪 “a%b”")
        c("delete-conversation",**K,number=n)
        r=c("delete-file",**K,file=files["secret.pdf"] or "secret.pdf"); 
        if not log[-1][1]: c("delete-file",**K,file="secret.pdf")
        c("rename-file",**K,file=files["solved.pdf"] or "solved.pdf",name="gelöst #1.pdf")
        c("add-class",name="ZQXDELETEDCLASS"); c("delete-class",**{"class":"ZQXDELETEDCLASS"})
import sqlite3
k=sqlite3.connect(lib); print(f"v{v} user_version",k.execute("pragma user_version").fetchone()[0],"rows",{t:k.execute(f'select count(*) from "{t}"').fetchone()[0] for (t,) in k.execute("select name from sqlite_master where type='table' and name not like 'passages_fts%' and name not like 'sqlite_%' and name not like '%_data' and name not like '%_idx'").fetchall()})
for l in log:
    if l[1] not in (True,0): print("   ",l)
