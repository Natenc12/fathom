import subprocess,json,time,os,shutil,threading
S="/home/user/scratch"
class H:
    def __init__(s,W,lib,home,err=None):
        env={**os.environ,"GCT_PROVIDERS":"standin","GCT_LIBRARY":lib,"GCT_MODEL_DIR":S+"/models","HOME":home}
        s.p=subprocess.Popen([W+"/.venv/bin/python","-m","gct.library.helper"],cwd=W,env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=err)
        s.n=0; s.got={}; s.ev={}; s.at={}; threading.Thread(target=s._read,daemon=True).start()
    def _read(s):
        for l in s.p.stdout:
            r=json.loads(l)
            if r.get("type")!="progress": s.got[r["id"]]=(time.time(),r); s.ev[r["id"]].set()
    def send(s,op,**k):
        s.n+=1; i=s.n; s.ev[i]=threading.Event(); s.at[i]=time.time()
        if "cls" in k: k["class"]=k.pop("cls")
        s.p.stdin.write((json.dumps({"id":i,"op":op,**k})+"\n").encode()); s.p.stdin.flush(); return i
    def wait(s,i,t=600):
        assert s.ev[i].wait(t),i; at,r=s.got.pop(i); s.ms=round((at-s.at[i])*1000); return r
    def do(s,op,**k): return s.wait(s.send(op,**k))
    def quit(s):
        t=time.time(); s.send("quit"); s.p.stdin.close(); s.p.wait(); return round((time.time()-t)*1000)
    def close(s): s.p.stdin.close(); s.p.wait()
