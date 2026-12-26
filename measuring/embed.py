import sqlite3,time,os,numpy as np,onnxruntime as o,sys
from concurrent.futures import ThreadPoolExecutor
from gct.search import model as m
c=sqlite3.connect("/home/user/scratch/libraries/normal.sqlite3"); T=[r[0] for r in c.execute("select text from passages limit 96")]
f=m.model_dir(); raw=m._read_checked(m.MODEL,f); e=m.load(); print("max tokens",m.MAX_TOKENS,"lens",np.percentile([len(e._tokenizer.encode(m.comparable(t)).ids) for t in T],[0,50,100]))
def cpu(): x=os.times(); return x.user+x.system
def run(name,fn):
    for _ in range(2):
        t,c0=time.time(),cpu(); r=fn(); print(name,round((time.time()-t)/len(T)*1000,1),"ms/passage, cpu",round((cpu()-c0)/len(T)*1000,1),flush=True)
    return r
ref=run("now, steps of 8",lambda:np.vstack([e.embed(T[i:i+8]) for i in range(0,96,8)]))
def sess(intra,opt=None):
    s=o.SessionOptions(); s.add_session_config_entry("session.intra_op.allow_spinning","0"); s.intra_op_num_threads=intra
    if opt is not None: s.graph_optimization_level=opt
    return o.InferenceSession(raw,sess_options=s,providers=["CPUExecutionProvider"])
for intra in (1,2):
    e._session=sess(intra); r=run(f"intra {intra}",lambda:np.vstack([e.embed(T[i:i+8]) for i in range(0,96,8)])); print("  diff",abs(r-ref).max())
    r=run(f"intra {intra} steps 32",lambda:np.vstack([e.embed(T[i:i+32]) for i in range(0,96,32)]))
