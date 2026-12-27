import sys,shutil
from hp import *
W=sys.argv[1]; d=f"{S}/big"; shutil.rmtree(d,ignore_errors=True); os.makedirs(d+"/home"); os.makedirs(d+"/f"); lib=d+"/lib.sqlite3"
shutil.copy(f"{S}/libraries/normal.sqlite3",lib); b=open(S+"/heavy/Scanned 60 pages.pdf","rb").read(); mb=lambda: os.path.getsize(lib)>>20
fs=[]
for i in range(8): fs.append(f"{d}/f/Atlas {i}.pdf"); open(fs[-1],"wb").write(b+b"\n%%copy %d\n"%i)
h=H(W,lib,d+"/home"); h.do("list"); h.do("add-class",name="Atlas"); a=mb(); r=h.do("import",cls="Atlas",files=fs); print("import",h.ms,"ms",sum(x["imported"] for x in r["result"]["files"]),"files; MB",a,"->",mb(),flush=True); h.quit()
shutil.rmtree(d+"/f"); shutil.copy(lib,d+"/full.sqlite3")
h=H(W,lib,d+"/home"); h.do("list"); r=h.do("delete-class",cls="Atlas"); print("delete",h.ms,"ms",r["ok"],"MB",mb()); print("quit",h.quit(),"ms; MB",mb())
h=H(W,lib,d+"/home"); h.do("list"); print("list after",h.ms); x=1
while h.do("pictures")["result"]["remaining"]: pass
print("pictures done; MB",mb()); r=h.do("pack"); print("pack",h.ms,"ms",r["result"],"MB",mb()); r=h.do("pack"); print("pack with nothing to do",h.ms,"ms"); h.quit()
