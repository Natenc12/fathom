import subprocess,sys,os,shutil,time,random,sqlite3,hashlib,json
from pathlib import Path
random.seed(4); PY=os.environ["PY"]; env={**os.environ,"PYTHONPATH":os.environ["NEW"]}
w=Path("up1/kill"); 
def big(src,dst):
    shutil.copy(src,dst); k=sqlite3.connect(dst); k.close()
for v in (3,8,12,14):
    t=time.time(); shutil.rmtree(w,ignore_errors=True); w.mkdir(); p=w/"lib.sqlite3"; shutil.copy(f"libs/v{v}.sqlite3",p); subprocess.run([PY,"open1.py",str(p)],env=env,capture_output=True); full=time.time()-t
    states={}; bad=[]
    for i in range(15):
        shutil.rmtree(w,ignore_errors=True); w.mkdir(); shutil.copy(f"libs/v{v}.sqlite3",p); sha=hashlib.sha256(p.read_bytes()).hexdigest()
        q=subprocess.Popen([PY,"open1.py",str(p)],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(full*(0.55+0.45*i/40)); q.kill(); q.wait()
        k=sqlite3.connect(p); ver=k.execute("pragma user_version").fetchone()[0]; ok=k.execute("pragma integrity_check").fetchone()[0]; k.close()
        r=json.loads(subprocess.run([PY,"open1.py",str(p)],env=env,capture_output=True,text=True).stdout)
        copies=[x for x in w.iterdir() if "before" in x.name]; good=[x for x in copies if hashlib.sha256(x.read_bytes()).hexdigest()==sha]
        key=(ver,r["ok"],r["files"],len(copies),len(good)); states[key]=states.get(key,0)+1
        if ok!="ok" or not r["ok"] or r["files"]!=4 or not good: bad.append((i,key,r["error"],[x.name for x in w.iterdir()]))
    print(f"v{v} {full:.2f}s (version after kill, opens, files, copies, exact copies): {states} bad={bad[:3]}",flush=True)
