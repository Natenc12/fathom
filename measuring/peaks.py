import sys,threading,time,os
from pathlib import Path
from gct.ingest import apart
from gct.ingest.parse import FileSnapshot
def watch(w):
    top=[0]
    def go():
        while True:
            p=w._process
            if p:
                try: top[0]=max(top[0],int([l for l in open(f"/proc/{p.pid}/status") if l.startswith("VmHWM")][0].split()[1])//1024)
                except Exception: pass
            time.sleep(.01)
    threading.Thread(target=go,daemon=True).start(); return top
for f in sys.argv[1:]:
    data=Path(f).read_bytes(); r=apart.Reader(); a=watch(r); t=time.time()
    try: n=max([u.page_or_slide for u in r.read(FileSnapshot(Path(f).name,data),lambda *_:None)] or [0])
    except Exception as e: n=repr(e)[:80]
    tr=time.time()-t; r.stop(); d=apart.Drawer(); b=watch(d); t=time.time(); pages=list(range(1,(n if isinstance(n,int) else 1)+1))[:60]; left=pages; note=""
    while left:
        try: got=d.draw("x",lambda:data,Path(f).suffix,left)
        except Exception as e: note=repr(e)[:80]; break
        if got.stopped_at or got.stopped_among: note+=f" stopped {got.stopped_at}{got.stopped_among}"
        left=[p for p in left if p not in got.tried]
    d.stop(); print(Path(f).name,"read",a[0],"MB",round(tr,1),"s; draw",b[0],"MB",round(time.time()-t,1),"s",n,note,flush=True)
