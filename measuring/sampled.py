import sys,threading,time,os,traceback,runpy
out=open(os.environ["SAMPLES"],"w")
def go():
    me=threading.get_ident(); last=time.time()
    while True:
        time.sleep(0.1); now=time.time(); names={t.ident:t.name for t in threading.enumerate()}
        out.write(f"@ {now:.2f} gap {now-last:.2f}\n"); last=now
        for i,f in sys._current_frames().items():
            if i==me: continue
            st=traceback.extract_stack(f)
            if st[-1].name in("wait","_worker","get") and len([s for s in st if "gct" in s.filename])<1: continue
            out.write(f"  {names.get(i)}: "+" < ".join(f"{os.path.basename(s.filename)}:{s.lineno}:{s.name}" for s in reversed(st[-9:]))+"\n")
        out.flush()
threading.Thread(target=go,daemon=True).start()
sys.argv=["helper"]; runpy.run_module("gct.library.helper",run_name="__main__")
