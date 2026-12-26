import subprocess,json,sys,time,os,shutil,tempfile,resource,glob
W,n,pat=sys.argv[1],int(sys.argv[2]),sys.argv[3]; d=tempfile.mkdtemp(dir="/home/user/scratch"); shutil.copy("/home/user/scratch/libraries/small.sqlite3",d+"/lib.sqlite3"); os.mkdir(d+"/home")
env={**os.environ,"GCT_PROVIDERS":"standin","GCT_LIBRARY":d+"/lib.sqlite3","GCT_MODEL_DIR":"/home/user/scratch/models","HOME":d+"/home"}
p=subprocess.Popen([W+"/.venv/bin/python","-m","gct.library.helper"],cwd=W,env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE)
files=sorted(glob.glob(pat))[:n]
def cpu(): return sum(int(x) for x in open("/proc/stat").readline().split()[1:4]+open("/proc/stat").readline().split()[6:8])/100
t=time.time(); c=cpu(); p.stdin.write((json.dumps({"id":2,"op":"import","class":"Hydrology 201","files":files})+"\n").encode()); p.stdin.flush()
steps={}; last=None; at=t
for l in p.stdout:
    r=json.loads(l); now=time.time(); k=r.get("step") or r.get("progress",{}).get("step","?") if r.get("type")=="progress" else "reply"
    if last: steps[last]=steps.get(last,0)+now-at
    last,at=k,now
    if k=="reply": break
print(len(files),"files",round(time.time()-t,2),"s wall",round(cpu()-c,1),"s cpu",{a:round(b,2) for a,b in steps.items()}); p.stdin.close(); p.wait(); shutil.rmtree(d)
