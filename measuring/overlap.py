import sys; sys.argv=[sys.argv[0],*sys.argv[1:]]
import threading,queue
from gct.library import importer
from gct.search import meaning,model
real=importer._draw_pictures; realp=importer._prepare_for_search_by_meaning; ON=sys.argv[3]=="1"; hold={}
def draw(lib,doc,stop,*a):
    cid=lib.list_classes()[0].id; miss=lib.unprepared_passages(cid,model.NAME,model.DIMENSIONS); q=queue.SimpleQueue(); e=meaning.load_model()
    def go():
        for i in range(0,len(miss),8): q.put((miss[i:i+8],e.embed([t for _,t in miss[i:i+8]])))
        q.put(None)
    t=threading.Thread(target=go); t.start(); real(lib,doc,stop,*a)
    while (g:=q.get()) is not None: lib.save_vectors(model.NAME,[(i,x,v.astype("<f4").tobytes()) for (i,x),v in zip(*g)])
if ON: importer._draw_pictures=draw
exec(open("/home/user/scratch/tools/phases.py").read())
