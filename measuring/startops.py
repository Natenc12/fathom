import subprocess,json,sys,time,os,shutil,tempfile
W,size=sys.argv[1:3]; d=tempfile.mkdtemp(dir="/home/user/scratch"); shutil.copy(f"/home/user/scratch/libraries/{size}.sqlite3",d+"/lib.sqlite3"); os.mkdir(d+"/home")
env={**os.environ,"GCT_PROVIDERS":"standin","GCT_LIBRARY":d+"/lib.sqlite3","GCT_MODEL_DIR":"/home/user/scratch/models","HOME":d+"/home"}
p=subprocess.Popen([W+"/.venv/bin/python","-m","gct.library.helper"],cwd=W,env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE)
def ask(**k):
    t=time.time(); p.stdin.write((json.dumps({"id":1,**k})+"\n").encode()); p.stdin.flush()
    while True:
        r=json.loads(p.stdout.readline())
        if r.get("type")=="reply" and r["id"]==1: return round((time.time()-t)*1000),r["ok"],r["error"]
for k in [dict(op="list"),dict(op="list"),dict(op="review"),dict(op="review"),dict(op="conversations",**{"class":"Hydrology 201"}),dict(op="map",**{"class":"Hydrology 201"}),dict(op="map",**{"class":"Hydrology 201"}),dict(op="review")]: print(size,k,ask(**k))
p.stdin.close(); p.wait(); shutil.rmtree(d)
