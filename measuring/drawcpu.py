import sys,time,glob,os,resource
from gct.ingest import pictures as p
def cpu(): x=os.times(); return x.user+x.system
for f in sorted(glob.glob("/home/user/scratch/libraries/normal-files/Hydro*"))[:6]:
    b=open(f,"rb").read(); s=os.path.splitext(f)[1]; o=p.Original(b)
    for most in (4,1):
        p.MOST_PACKED_AT_ONCE=most; t,c=time.time(),cpu(); n=0; size=0
        for x in p.draw_each(o,s,range(1,16),[]): n+=1; size+=len(x[1].image) if x[1] else 0
        print(os.path.basename(f)[:30],s,most,n,"pages",round((time.time()-t)/n*1000),"ms wall",round((cpu()-c)/n*1000),"ms cpu",size//n//1024,"KB",flush=True)
