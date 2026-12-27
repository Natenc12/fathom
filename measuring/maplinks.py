import sys
from hp import *
W=sys.argv[1]; d=f"{S}/ms"; shutil.rmtree(d,ignore_errors=True); os.makedirs(d+"/home"); lib=d+"/lib.sqlite3"
for size in ("normal","large","term"):
    shutil.copy(f"{S}/libraries/{size}.sqlite3",lib); h=H(W,lib,d+"/home"); r=h.do("list")
    for c in r["result"]["classes"]:
        if not c["name"].startswith("Hydro"): continue
        m=h.do("map",cls=c["name"]); a=h.ms; m=h.do("map",cls=c["name"]); R=m["result"]; L=R["links"]
        from collections import Counter
        o=Counter(l for l in L); i=Counter(l for l in L)
        print(size,"files",len(R["files"]),"topics",sum(len(f["topics"]) for f in R["files"]),"first",a,"again",h.ms,"ms; all",len(json.dumps(m))>>10,"KB; links",len(L),len(json.dumps(L))>>10,"KB")
    h.quit()
shutil.rmtree(d)
