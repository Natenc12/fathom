import sys,shutil
from hp import *
W=sys.argv[1]; d=f"{S}/srcs"; shutil.rmtree(d,ignore_errors=True); os.makedirs(d+"/home"); lib=d+"/lib.sqlite3"; shutil.copy(f"{S}/libraries/large.sqlite3",lib)
h=H(W,lib,d+"/home"); h.do("list"); c=[x for x in h.do("conversations",cls="Hydrology 201")["result"]["conversations"]]
big=max(c,key=lambda x:x.get("questions",0)); r=h.do("show",cls="Hydrology 201",number=big["number"]); print("show",h.ms)
ids=list(dict.fromkeys(z["passage"] if "passage" in z else z["passage_id"] for e in r["result"]["exchanges"] for z in e["citations"])); print(len(ids),"passages")
t=time.time(); size=0; ms=[]
for i in ids[:100]: x=h.do("source",cls="Hydrology 201",passage=i); ms.append(h.ms); size+=len(json.dumps(x))
print("one by one",round((time.time()-t)*10,1),"ms each; median",sorted(ms)[50],"max",max(ms),"; KB each",size//100//1024)
t=time.time(); w=[h.send("source",cls="Hydrology 201",passage=i) for i in ids]; o=h.send("conversations",cls="Hydrology 201"); h.wait(o); print("all at once",round((time.time()-t)*1000),"ms; list behind them",h.ms)
for k in ("conversations","map","list"): h.do(k,**({} if k=="list" else {"cls":"Hydrology 201"})); print(k,h.ms)
h.quit()
