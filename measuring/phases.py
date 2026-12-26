import sys,time,glob,shutil,os,threading
from collections import defaultdict
from gct.library import importer,store,pictures
from gct.search import meaning
from gct.ingest import apart
T=defaultdict(float)
def wrap(o,n,label=None):
    f=getattr(o,n)
    def g(*a,**k):
        t=time.time()
        try: return f(*a,**k)
        finally: T[label or n]+=time.time()-t
    setattr(o,n,g)
wrap(importer,"_parse"); wrap(importer,"_read"); wrap(store.Library,"save_document"); wrap(importer,"_draw_pictures"); wrap(importer,"_unsearchable"); wrap(meaning,"prepare"); wrap(store.Library,"save_vectors"); wrap(store.Library,"save_pictures"); wrap(apart.Drawer,"draw"); wrap(store.Library,"unprepared_passages")
p="/home/user/scratch/phase.sqlite3"; shutil.copy("/home/user/scratch/libraries/small.sqlite3",p)
lib=store.Library(p); c=lib.list_classes()[0]; fs=sorted(glob.glob(sys.argv[1]))[:int(sys.argv[2])]; t=time.time()
def cpu(): return sum(map(int,open("/proc/stat").readline().split()[1:4]))/100
c0=cpu()
for f in fs: r=importer.import_file(lib,c.id,f,load_model=meaning.load_model); assert isinstance(r,importer.Imported),r
print(len(fs),"files",round(time.time()-t,1),"s, cpu",round(cpu()-c0,1),{k:round(v,1) for k,v in T.items()})
