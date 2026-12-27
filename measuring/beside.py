import subprocess,json,sys,time,os,shutil,tempfile,threading,glob,collections
W,size,scene=sys.argv[1:4]; S="/home/user/scratch"
d=tempfile.mkdtemp(dir=S); shutil.copy(f"{S}/libraries/{size}.sqlite3",d+"/lib.sqlite3"); os.mkdir(d+"/home")
meta=json.load(open(f"{S}/libraries/{size}.json"))
env={**os.environ,"GCT_PROVIDERS":"standin","GCT_LIBRARY":d+"/lib.sqlite3","GCT_MODEL_DIR":S+"/models","HOME":d+"/home"}
p=subprocess.Popen([W+"/.venv/bin/python","-m","gct.library.helper"],cwd=W,env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=open(d+"/err","w"))
sent={}; got={}; ev={}; ids=iter(range(1,10**6)); steps=[]; 
def read():
    for l in p.stdout:
        r=json.loads(l)
        if r.get("type")=="progress": steps.append((time.time(),r)); continue
        got[r["id"]]=(time.time(),r)
        if r["id"] in ev: ev[r["id"]].set()
threading.Thread(target=read,daemon=True).start()
def send(op,**k):
    i=next(ids); ev[i]=threading.Event(); sent[i]=(time.time(),op); p.stdin.write((json.dumps({"id":i,"op":op,**k})+"\n").encode()); p.stdin.flush(); return i
def wait(i,t=300):
    assert ev[i].wait(t),sent[i]; return got[i][1]
peak=0; run=True
def mem():
    global peak
    while run:
        kids=collections.defaultdict(list)
        for q in os.listdir("/proc"):
            if q.isdigit():
                try: s=open(f"/proc/{q}/stat").read(); kids[int(s[s.rindex(")")+2:].split()[1])].append(int(q))
                except OSError: pass
        t=0; todo=[p.pid]
        while todo:
            q=todo.pop(); todo+=kids[q]
            try: t+=int(next(x for x in open(f"/proc/{q}/status") if x.startswith("VmRSS")).split()[1])//1024
            except (OSError,StopIteration): pass
        peak=max(peak,t); time.sleep(.3)
threading.Thread(target=mem,daemon=True).start()
H="Hydrology 201"; C="Cell Biology"
wait(send("list")); wait(send("review")); time.sleep(4)
shows=wait(send("conversations",**{"class":H}))
q=meta["ask"]
t0=time.time()
files={"book":[S+"/heavy/Textbook 1000 pages.pdf"],"thirty":sorted(glob.glob(S+"/libraries/extra30/*"))[:30],"none":[]}[scene.split("-")[0]]
kind=scene.split("-")[1]
imp=send("import",**{"class":H},files=files) if files else None
time.sleep(1.5); log=[]
def one(op,**k):
    i=send(op,**k); r=wait(i); log.append((op,round(got[i][0]-t0,1),round((got[i][0]-sent[i][0])*1000),r["ok"],(r["error"] or "")[:90])); return r
n=0
if kind=="alone": pass
elif kind=="asks":
    while (imp and not ev[imp].is_set()) or (not imp and n<8):
        r=one("ask",**{"class":H},question=q); n+=1; r2=one("ask",**{"class":H},question="Then how does it work?",conversation=(r.get("result") or {}).get("conversation"))
        one("conversations",**{"class":H}); one("map",**{"class":H}); one("review"); one("questions") ; one("ask",**{"class":C},question=q); time.sleep(1)
elif kind=="change":
    r=one("ask",**{"class":H},question=q); i=send("add-class",name="Botany"); time.sleep(.3)
    j=[(o,send(o,**k)) for o,k in [("conversations",{"class":H}),("list",{}),("ask",{"class":C,"question":q})]]
    for o,x in [("add-class",i)]+j: r=wait(x); log.append((o,round(got[x][0]-t0,1),round((got[x][0]-sent[x][0])*1000),r["ok"],(r["error"] or "")[:90]))
if imp:
    r=wait(imp); it=round(got[imp][0]-t0,1); ok=[f["imported"] for f in r["result"]["files"]]
else: it=0; ok=[]
run=False; p.stdin.close(); p.wait()
by=collections.defaultdict(list)
for o,at,ms,okk,e in log: by[o].append(ms)
gaps=max((b[0]-a[0] for a,b in zip(steps,steps[1:]) if a[1]["step"]!="finished"),default=0)
print(json.dumps(dict(tree=os.path.basename(W),scene=scene,size=size,import_s=it,added=sum(ok),peak_mb=peak,longest_progress_gap=round(gaps,1),waits={o:dict(n=len(v),median=sorted(v)[len(v)//2],max=max(v)) for o,v in by.items()},refused=sorted({(o,e) for o,_,_,k,e in log if not k}),err=open(d+"/err").read()[-300:])))
shutil.rmtree(d)
