import sys,shutil,glob
from hp import *
W=sys.argv[1]; cold=sys.argv[2]=="cold"; d=f"{S}/first"; shutil.rmtree(d,ignore_errors=True); os.makedirs(d+"/home"); lib=d+"/lib.sqlite3"
f=sorted(glob.glob(S+"/libraries/extra/*.pdf"))[:1]; pp=sorted(glob.glob(S+"/libraries/extra/*.pptx"))[:1]
if cold: os.system("sync; echo 3 > /proc/sys/vm/drop_caches")
t=time.time(); h=H(W,lib,d+"/home"); out=[]
def do(label,op,**k): r=h.do(op,**k); out.append((label,h.ms,r["ok"]))
do("list","list"); do("status","status"); do("add-class","add-class",name="Bio"); do("list2","list")
do("import pdf","import",cls="Bio",files=f); do("import pptx","import",cls="Bio",files=pp)
do("ask","ask",cls="Bio",question="How does the river balance change?"); do("ask again","ask",cls="Bio",question="How does the enzyme growth change?"); do("map","map",cls="Bio")
print("cold" if cold else "warm",[f"{a} {b}"+("" if c else " refused") for a,b,c in out],"total",round((time.time()-t)*1000)); print("quit",h.quit())
