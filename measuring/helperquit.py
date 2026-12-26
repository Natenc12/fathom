import subprocess,json,sys,time,os,shutil,tempfile
W=sys.argv[1]; d=tempfile.mkdtemp(dir="/home/user/scratch"); shutil.copy("/home/user/scratch/libraries/small.sqlite3",d+"/lib.sqlite3")
env={**os.environ,"GCT_PROVIDERS":"standin","GCT_LIBRARY":d+"/lib.sqlite3","GCT_MODEL_DIR":"/home/user/scratch/models","HOME":d+"/home"}; os.mkdir(d+"/home")
p=subprocess.Popen([W+"/.venv/bin/python","-m","gct.library.helper"],cwd=W,env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE,start_new_session=True)
def ask(i,**k):
    t=time.time(); p.stdin.write((json.dumps({"id":i,**k})+"\n").encode()); p.stdin.flush()
    for l in p.stdout:
        r=json.loads(l)
        if r.get('id')==i and r.get('type')!='progress': return r,time.time()-t
print(ask(1,op="list")[1])
r,t=ask(2,op="import",**{"class":"Hydrology 201"},files=["/home/user/scratch/libraries/extra/Extra 1.pdf"]); print(str(r)[:200],t)
time.sleep(1)
def left(): return [x for x in subprocess.run(["ps","-eo","pid,ppid,pgid,etimes,args"],capture_output=True,text=True).stdout.splitlines() if x.split()[2]==str(p.pid)]
t=time.time(); p.stdin.write(b'{"id":3,"op":"quit"}\n'); p.stdin.close(); p.wait(); print("helper gone",time.time()-t)
seen=None
while (l:=left()):
    s=subprocess.run(["ps","-o","pid,ppid,stat,comm","-g",str(p.pid)],capture_output=True,text=True).stdout
    if s!=seen: print(round(time.time()-t,2),s); seen=s
    time.sleep(.02)
print("group gone",time.time()-t); shutil.rmtree(d)
