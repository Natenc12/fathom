import sys,glob
import hp; from hp import *
W=sys.argv[1]; d=f"{S}/stall"; shutil.rmtree(d+"/home",ignore_errors=True); os.makedirs(d+"/home"); lib=d+"/lib.sqlite3"; shutil.copy(f"{S}/libraries/large.sqlite3",lib)
os.environ["SAMPLES"]=d+"/samples.txt"
P=subprocess.Popen
def popen(a,**k): return P([a[0],S+"/tools/sampled.py"],**k)
subprocess.Popen=popen
h=H(W,lib,d+"/home"); r=h.do("list"); print("list",h.ms)
C=next(c["name"] if isinstance(c,dict) else c for c in r["result"]["classes"] if str(c["name"] if isinstance(c,dict) else c).startswith("Hydrology")); print(C)
files=[f"{S}/heavy/Textbook 1000 pages.pdf"]+sorted(glob.glob(f"{S}/libraries/extra30/*"))
imp=h.send("import",cls=C,files=files); t0=time.time(); slow=[]; n=0; allms=[]
qs=["How does recharge change the lattice?","Why does signal change?","What feeds base flow?"]
while time.time()-t0<float(sys.argv[2]) and not h.ev[imp].is_set():
    for op,k in (("ask",dict(cls=C,question=qs[n%3])),("map",dict(cls=C)),("list",{})):
        r=h.do(op,**k); allms.append(h.ms)
        if h.ms>1000: slow.append((op,h.ms,round(time.time()-t0,1),round(time.time(),2),r["ok"]))
    n+=1; time.sleep(.3)
print({k:str(v)[:300] for k,v in h.got.get(imp,(0,{}))[1].items()}); print(n,"rounds; slow:",*slow,sep="\n"); h.p.kill()
