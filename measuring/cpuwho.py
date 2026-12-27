import os,time,sys
last={}
while True:
    now=time.time(); row={}
    for p in os.listdir("/proc"):
        if not p.isdigit(): continue
        try:
            s=open(f"/proc/{p}/stat").read(); f=s[s.rindex(")")+2:].split(); u=int(f[11])+int(f[12]); c=open(f"/proc/{p}/cmdline").read().replace("\0"," ")
        except OSError: continue
        k="gpu" if "type=gpu" in c else "window" if "type=renderer" in c else "helper" if "gct.library.helper" in c else "reading" if "gct" in c and "python" in c else "main" if "desktop/main.ts" in c else "xvfb" if "Xvfb" in c else "driver" if "busy" in c else "claude" if "claude" in c else "other"
        d=u-last.get(p,u); last[p]=u
        if d: row[k]=row.get(k,0)+d
    print(f"{now:.1f}",{k:v for k,v in sorted(row.items(),key=lambda a:-a[1]) if v>2},flush=True); time.sleep(.5)
