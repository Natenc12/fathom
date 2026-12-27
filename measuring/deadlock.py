import sys,json,queue,threading,time,os,faulthandler
from pathlib import Path
faulthandler.enable()
import gct.library.usual as usual
from gct.library import cli,helper
from gct.providers.standin import StandInGeneration
import gct; print(gct.__path__)
from gct.library.store import Library
book=os.environ["BOOK"]; lines=queue.Queue(); sent=queue.Queue()
real=Library.list_classes; go=threading.Event()
def listed(l):
    go.wait(30); return real(l)
with Library(usual.current(),create=True) as l: l.create_class("Hydrology")
Library.list_classes=listed
h=helper.Helper(cli._place(None),StandInGeneration,sent.put)
t=threading.Thread(target=h.serve,args=(iter(lines.get,None),),daemon=True); t.start()
def put(**k): lines.put((json.dumps(k)+"\n").encode())
put(id=1,op="list"); put(id=2,op="import",files=[book],**{"class":"Hydrology"}); put(id=3,op="rename-class",name="Water",**{"class":"Hydrology"}); put(id=4,op="ask",question="What is water?",**{"class":"Water"}); put(id=5,op="library-file")
time.sleep(1); go.set(); got=[]; end=time.time()+25
while len(got)<5 and time.time()<end:
    try: r=json.loads(sent.get(timeout=1))
    except queue.Empty: continue
    if r.get("type")!="progress": got.append((r["id"],r["ok"]))
print("answered",got); os._exit(0)
