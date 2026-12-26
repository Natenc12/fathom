import subprocess,json,sys,time,os
W,lib=sys.argv[1:3]; env={**os.environ,"GCT_PROVIDERS":"standin","GCT_LIBRARY":lib,"GCT_MODEL_DIR":"/home/user/scratch/models","HOME":"/home/user/scratch/h1"}; os.makedirs(env["HOME"],exist_ok=True)
for _ in range(4):
    t=time.time(); p=subprocess.Popen([W+"/.venv/bin/python","-m","gct.library.helper"],cwd=W,env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE)
    out=[]
    for i,op in enumerate(["list","list","review-overview"]):
        a=time.time(); p.stdin.write((json.dumps({"id":i,"op":op})+"\n").encode()); p.stdin.flush(); r=p.stdout.readline(); out.append((op,round((time.time()-a)*1000),len(r)))
    print(out); p.stdin.close(); p.wait()
