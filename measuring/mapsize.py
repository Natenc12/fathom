import sys
from hp import *
W=sys.argv[1]; d=f"{S}/ms"; shutil.rmtree(d,ignore_errors=True); os.makedirs(d+"/home"); lib=d+"/lib.sqlite3"
for size in ("normal","large","term"):
    shutil.copy(f"{S}/libraries/{size}.sqlite3",lib); h=H(W,lib,d+"/home"); r=h.do("list"); print(size,"list",len(json.dumps(r))>>10,"KB")
    for c in r["result"]["classes"][:3]:
        m=h.do("map",cls=c["name"]); f=m["result"]["files"] if "files" in m["result"] else m["result"]; t=[t for x in f for t in x["topics"]]; pages=[p for x in t for p in x["pages"]]
        print("  ",c["name"][:30],h.ms,"ms",len(json.dumps(m))>>10,"KB files",len(f),"topics",len(t),"pages",len(pages), {k:len(json.dumps(v)) for k,v in t[0].items()} if t else "")
    h.quit()
shutil.rmtree(d)
