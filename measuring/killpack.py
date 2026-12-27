import sys,shutil,sqlite3
from hp import *
W=sys.argv[1]; d=f"{S}/big"; lib=d+"/lib.sqlite3"; ready=d+"/deleted.sqlite3"
mb=lambda p=lib: os.path.getsize(p)>>20
shutil.copy(d+"/full.sqlite3",lib); h=H(W,lib,d+"/home"); h.do("list"); h.do("delete-class",cls="Atlas"); h.quit(); shutil.copy(lib,ready)
def count(p):
    c=sqlite3.connect(p); r=(c.execute("pragma integrity_check").fetchone()[0],)+tuple(c.execute(f"select count(*) from {t}").fetchone()[0] for t in ("classes","documents","passages","messages","page_pictures")); c.close(); return r
want=count(ready); print("before",mb(ready),want); 
for ms in range(40,1300,100):
    for f in os.listdir(d):
        if f.startswith("lib.sqlite3"): os.remove(d+"/"+f)
    shutil.copy(ready,lib); h=H(W,lib,d+"/home"); h.do("list"); h.do("check"); i=h.send("pack"); time.sleep(ms/1000); done=h.ev[i].is_set()
    if "quit" in sys.argv: q=h.quit(); how=f"quit took {q} ms"
    else: h.p.kill(); h.p.wait(); how="killed"
    left=[f for f in os.listdir(d) if f.startswith("lib.sqlite3-")]; size=mb()
    h=H(W,lib,d+"/home"); r=h.do("list"); ok=len(r["result"]["classes"]); h.do("pack"); h.quit(); got=count(lib)
    print(ms,how,"done" if done else "in the middle","left",left,size,"MB; then",mb(),"MB","whole" if got==want else got,flush=True)
