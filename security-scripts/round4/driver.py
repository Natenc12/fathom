import json,os,random,re,signal,sqlite3,subprocess,sys,threading,time,itertools
from pathlib import Path
HERE=Path("/home/user/s/race"); POOL=json.loads((HERE/"pool.json").read_text())
MARK={p:m for p,m in POOL}; MARKRE=re.compile(r"qz[a-z]{4}\b"); TOKRE=re.compile(r"tok[a-z]{6}")
ASKER={"ask","guide","check-answer","review-start","review-more","review-check","review-add","review"}
READS={"list","conversations","show","source","questions","map","thumbnails","page"}
CHANGES={"add-class","rename-class","delete-class","delete-file","rename-file","delete-conversation","rename-conversation","move-conversation"}
def low(s): return s.strip().casefold()

def dump(lib):
    if not Path(lib).exists(): return {"classes":{}, "attempts":[],"questions":{}}
    c=sqlite3.connect(lib,timeout=20); c.execute("select count(*) from sqlite_schema").fetchone()
    assert c.execute("pragma integrity_check").fetchone()==("ok",); assert not c.execute("pragma foreign_key_check").fetchall()
    out={}
    for cid,name in c.execute("select id,name from classes").fetchall():
        files={}
        for d,f,t in c.execute("select documents.id,filename,text from documents join pages on pages.document_id=documents.id and page_or_slide=1 where class_id=?",(cid,)): files[d]=(f,MARKRE.search(t)[0])
        chats={}
        for conv,n in c.execute("select id,number from conversations where class_id=?",(cid,)).fetchall():
            chats[n]=[TOKRE.search(q)[0] for q, in c.execute("select question from messages where conversation_id=? order by position",(conv,))]
        out[cid]={"name":name,"files":files,"chats":chats}
    att=c.execute("select given,question,class_id from review_attempts join review_questions on review_questions.id=question_id").fetchall()
    c.close(); return {"classes":out,"attempts":att}

class Cls:
    def __init__(s,name,files=None,chats=None): s.name=name;s.files=dict(files or {});s.chats={k:list(v) for k,v in (chats or {}).items()};s.gone=False;s.used=set(s.chats);s.adds={m:1 for _,m in s.files.values()};s.dels={};s.pend=[]
    def copy(s): return s

class Session:
    def __init__(s,lib,rnd,jit):
        s.r=rnd; s.lib=lib; env=dict(os.environ); env["JSEED"]=str(rnd.randrange(1<<30)); assert env["GCT_PROVIDERS"]=="standin"
        cmd=[sys.executable,str(HERE/"jitter.py")] if jit else [sys.executable,"-m","gct.library.helper"]
        s.p=subprocess.Popen(cmd+["--library",lib],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=open(lib+".err","ab"),env=env,start_new_session=True,cwd="/home/user/w/race")
        s.log=[]; s.replies={}; s.dup=[]; s.stopped=set(); s.importstopped=set(); s.order=[]; s.ids=itertools.count(1); s.unparsed=[]
        s.t=threading.Thread(target=s.read,daemon=True); s.t.start()
    def read(s):
        for l in s.p.stdout:
            try: m=json.loads(l)
            except Exception: s.unparsed.append(l); continue
            if m["type"]!="reply": continue
            if m["id"] in s.replies: s.dup.append(m)
            s.replies[m["id"]]=m; s.order.append(m["id"])
    def send(s,op,**f):
        i=next(s.ids); 
        e={"id":i,"op":op,**f}; e_={**e,"_known":set(s.replies)}
        s.log.append(e_)
        try: s.p.stdin.write((json.dumps(e)+"\n").encode()); s.p.stdin.flush()
        except BrokenPipeError: pass
        return i
NAMES=["Alpha","Beta","Gamma","Delta"]
letters="abcdefghijklmnopqrstuvwxyz"
def token(r): return "tok"+"".join(r.choice(letters) for _ in range(6))

def drive(s,start,avail,n,gap):
    r=s.r; view={c["name"]:{"files":{d:v for d,v in c["files"].items()},"chats":{k:list(v) for k,v in c["chats"].items()},"want":[]} for c in start["classes"].values()}
    seen=0; asked=[]; imports=[]; cards=[]; cited=[]; deleted_docs=set(); lastclass=None
    owner={}
    tilt=[r.choice([.3,1,1,1,3]) for _ in range(30)]; reuse=r.choice([.2,.4,.8])
    focus=os.environ.get("FOCUS")
    if focus:
        hot={"chats":["ask","ask","delete-conversation","move-conversation","conversations"],"lots":["import","delete-file","list"],"stops":["import","ask","stop-import","list","review-more"]}[focus]
        tilt=[x*(6 if o in hot else .3) for o,x in zip("import ask ask2 guide rename-class delete-class delete-file rename-file delete-conversation rename-conversation move-conversation list conversations show source review-start review-more review-check review-add stop-ask stop-import review pictures pack check map thumbnails page questions check-answer".split(),tilt)]
        reuse=.8 if focus=="lots" else reuse
        nm=(list(view) or ["Alpha"])[0]
        if nm not in view: s.send("add-class",name=nm); view[nm]={"files":{},"chats":{},"want":[]}
        fs=[avail.pop() for _ in range(3)]
        for p in fs: owner[p]=view[nm]
        view[nm]["want"]+=fs; i=s.send("import",**{"class":nm,"files":fs}); j=s.send("list")
        t=time.time()
        while i not in s.replies and time.time()-t<20: time.sleep(.02)
        s.send("list"); time.sleep(.2)
    def q(m): return f"What does {m} say about the aquifer {token(r)}?"
    def absorb():
        for e in s.log:
            i=e["id"]
            if i in s.replies and not e.get("_abs"):
                e["_abs"]=True; m=s.replies[i]; res=m["result"]
                if e["op"]=="list" and m["ok"]:
                    for c in res["classes"]:
                        if c["name"] in view:
                            for f in c["files"]:
                                if f["id"] not in deleted_docs: view[c["name"]]["files"][f["id"]]=(f["filename"],MARKRE.search(f["first_page"])[0])
                if e["op"]=="ask" and m["ok"] and res["class"] in view:
                    view[res["class"]]["chats"].setdefault(res["conversation"],[]).append(1)
                    for x in res["citations"]: cited.append((res["class"],x["passage_id"]))
                if e["op"] in("review-start","review-more") and m["ok"]:
                    qs=res.get("questions") or ([res["question"]] if res.get("question") else [])
                    for x in qs: cards.append((res["class"],x))
    for step in range(n):
        absorb(); time.sleep(r.random()*gap if r.random()<.6 else 0)
        names=list(view); 
        w=r.random()
        if len(names)<2 or (w<.06 and len(names)<5):
            free=[x for x in NAMES if x not in view] or ["Epsilon"]
            nm=lastclass if lastclass and lastclass not in view and r.random()<.7 else r.choice(free)
            s.send("add-class",name=nm); view.setdefault(nm,{"files":{},"chats":{},"want":[]}); continue
        c=r.choice(names); v=view[c]
        if r.random()<.04: c=r.choice(NAMES); v=view.get(c,v)
        anym=[m for x in view.values() for _,m in x["files"].values()]+[MARK[f] for x in view.values() for f in x["want"]]
        ops=["import","ask","ask2","guide","rename-class","delete-class","delete-file","rename-file","delete-conversation","rename-conversation","move-conversation","list","conversations","show","source","review-start","review-more","review-check","review-add","stop-ask","stop-import","review","pictures","pack","check","map","thumbnails","page","questions","check-answer"]
        wt=[10,14,8,3,4,3,8,3,4,2,6,12,4,5,3,3,4,5,3,3,1.5,2,2,2,.7,1,1,1,1,1]
        op=r.choices(ops,[a*b for a,b in zip(wt,tilt)])[0]
        if op=="import":
            if c not in view: continue
            fs=[]
            for _ in range(r.randint(1,3)):
                old=[p for p,o in owner.items() if o is v]+[p for p,m in MARK.items() if m in {m for _,m in v["files"].values()}]
                if old and r.random()<reuse: fs.append(r.choice(old))
                elif avail: p=avail.pop(); owner[p]=v; fs.append(p)
            if fs: v["want"]+=fs; imports.append(s.send("import",**{"class":c,"files":fs}))
        elif op in("ask","ask2"):
            if not anym: continue
            mine=[m for _,m in v["files"].values()]+[MARK[f] for f in v["want"]]
            m=r.choice(mine) if mine and r.random()<.75 else r.choice(anym)
            f={}
            if v["files"] and r.random()<.2: f["files"]=r.sample(list(v["files"]),1)
            conv=r.choice(list(v["chats"])) if v["chats"] and op=="ask2" else None
            asked.append(s.send("ask",**{"class":c,"question":q(m),"conversation":conv,**f}))
        elif op=="guide" and anym: asked.append(s.send("guide",**{"class":c,"question":q(r.choice(anym)),"move":"hint","turns":[]}))
        elif op=="rename-class":
            free=[x for x in NAMES+["Epsilon"] if x not in view]
            if free and c in view:
                nm=r.choice(free); s.send("rename-class",**{"class":c,"name":nm}); view[nm]=view.pop(c); lastclass=c
        elif op=="delete-class" and c in view and len(view)>1: s.send("delete-class",**{"class":c}); view.pop(c); lastclass=c
        elif op=="delete-file" and v["files"]:
            d=r.choice(list(v["files"])); v["files"].pop(d); deleted_docs.add(d); s.send("delete-file",**{"class":c,"file":d})
        elif op=="rename-file" and v["files"]:
            d=r.choice(list(v["files"])); s.send("rename-file",**{"class":c,"file":d,"name":f"New {r.randint(1,9)}.pdf"})
        elif op in("delete-conversation","rename-conversation","move-conversation","show") and v["chats"]:
            n_=r.choice(list(v["chats"]))
            if op=="delete-conversation": s.send(op,**{"class":c,"number":n_}); v["chats"].pop(n_)
            elif op=="rename-conversation": s.send(op,**{"class":c,"number":n_,"name":"T"+token(r)})
            elif op=="show": s.send(op,**{"class":c,"number":n_})
            else:
                to=r.choice(names)
                if to!=c:
                    k={"want":r.randint(1,4)} if r.random()<.3 else {}
                    s.send(op,**{"class":c,"number":n_,"to":to,**k}); v["chats"].pop(n_)
        elif op in("list","review","questions","pictures","pack","check"): s.send(op)
        elif op in("conversations","map"): s.send(op,**{"class":c})
        elif op in("source","review-add") and cited:
            k,pid=r.choice(cited); s.send(op,**{"class":k,"passage":pid})
        elif op in("review-start","review-more"): asked.append(s.send(op,**{"class":c}))
        elif op=="review-check" and cards:
            k,x=r.choice(cards)
            if x["document_id"] not in deleted_docs and k in view: asked.append(s.send(op,**{"class":k,"question":x["id"],"answer":token(r)+" water","_card":x["question"]}))
        elif op=="stop-ask" and asked:
            t=r.choice(asked[-3:]); s.stopped.add(t); s.send("stop-ask",target=t)
        elif op=="stop-import" and imports: t=imports[-1]; s.importstopped.add(t); s.send("stop-import",target=t)
        elif op=="page" and v["files"]: s.send(op,**{"class":c,"file":r.choice(list(v["files"])),"number":1})
        elif op=="thumbnails" and v["files"]: d=r.choice(list(v["files"])); s.send(op,**{"class":c,"file":v["files"][d][0],"document_id":d,"pages":[1]})
        elif op=="check-answer" and v["chats"]: asked.append(s.send(op,**{"class":c,"conversation":r.choice(list(v["chats"])),"reply":1,"answer":"4"}))

SOFT=("still being added","Not found in the files","has no files yet","would")
def judge(s,start,end,how):
    bad=[]
    def B(e,msg): bad.append(f"[{e['id'] if e else '-'} {e['op'] if e else ''} {({k:v for k,v in e.items() if k[0]!='_' and k not in('id','op')}) if e else ''}] {msg} :: {str(s.replies.get(e['id']))[:260] if e else ''}")
    if s.dup: bad.append(f"two replies: {s.dup[:2]}")
    if s.unparsed and how!="kill": bad.append(f"stray output {s.unparsed[:2]}")
    err=[m for m in s.replies.values() if m["error"] and ("Something went wrong" in m["error"] or "locked" in m["error"] or "problems" in m["error"])]
    if err: bad.append(f"unfinished/locked: {err[:3]}")
    un=[e for e in s.log if e["id"] not in s.replies]
    if how=="eof" and un: bad.append(f"no reply: {[(e['id'],e['op']) for e in un]}")
    if how=="quit":
        x=[e for e in un if e["op"] in CHANGES|{"stop-ask","stop-import"}]
        if x: bad.append(f"no reply at quit to a change: {[(e['id'],e['op']) for e in x]}")
    opts=[None]
    if how=="kill":
        f=[e for e in un if e["op"] in CHANGES][:1]; opts+=[e["id"] for e in f]
    best=None
    for o in opts:
        b=replay(s,start,end,how,o,B,bad)
        if best is None or len(b)<len(best): best=b
    return best

def replay(s,start,end,how,extra,B0,bad0):
    bad=[]
    def B(e,msg): bad.append(f"[{e['id'] if e else '-'} {e['op'] if e else ''} {({k:v for k,v in e.items() if k[0]!='_' and k not in('id','op')}) if e else ''}] {msg} :: {str(s.replies.get(e['id']))[:260] if e else ''}")
    classes=[Cls(c["name"],c["files"],c["chats"]) for c in start["classes"].values()]
    docmark={d:m for c in start["classes"].values() for d,(f,m) in c["files"].items()}
    for i,m in s.replies.items():
        e=s.log[i-1]
        if e["op"]=="list" and m["ok"]:
            for c in m["result"]["classes"]:
                for f in c["files"]: docmark[f["id"]]=MARKRE.search(f["first_page"])[0]
    def find(n):
        l=[c for c in classes if not c.gone and low(c.name)==low(n)]
        return l[0] if l else None
    atquit={e["id"] for e in s.log if e["id"] not in s.atquit} if how=="quit" else set()
    markers_ever={}
    hist=[]   # per class: list of (pos, 'import', eid, markers) / ('del', marker)
    def state(c,m,e):
        """may/must marker m be a finished file of c when e runs"""
        must=False; may=False
        if m in c.init: must=may=True
        for h in c.h:
            if h[0]=="imp" and m in h[2]:
                res=s.replies.get(h[1])
                may=may or not(res and all(x["imported"] is False for x in res["result"].get("files",[]) if MARK[x["file"]]==m))
                if res and h[1] in e["_known"]:
                    got=[x for x in res["result"].get("files",[]) if MARK[x["file"]]==m and x["imported"] and x["message"].startswith("Added")]
                    if got: must=True
            elif h[0]=="del" and h[1]==m: 
                must=False; may=h[2]
        return must,may
    for c in classes: c.init={m for _,m in c.files.values()}; c.h=[]
    running=[]
    for e in s.log:
        rep=s.replies.get(e["id"]); op=e["op"]
        c=find(e["class"]) if "class" in e else None
        ok=rep["ok"] if rep else (e["id"]==extra)
        if rep is None and not ok and op!="import": continue
        res=rep["result"] if rep else {}; er=(rep or {}).get("error") or ""; kind=(rep or {}).get("error_kind")
        if how=="quit" and op in READS and e["id"] not in s.atquit: continue
        if kind=="stopped":
            if e["id"] not in s.stopped: B(e,"stopped though nobody stopped it")
            continue
        if op=="add-class":
            if ok and find(e["name"]): B(e,"made a class whose name is taken")
            if not ok and not find(e["name"]): B(e,"refused a free class name")
            if ok: n=Cls(e["name"]); n.init=set(); n.h=[]; classes.append(n)
            continue
        if op=="list":
            if ok:
                got=sorted(x["name"] for x in res["classes"]); want=sorted(x.name for x in classes if not x.gone)
                if got!=want: B(e,f"listed {got} expected {want}")
                for x in res["classes"]:
                    k=find(x["name"])
                    if not k: continue
                    have=[MARKRE.search(f["first_page"])[0] for f in x["files"]]
                    if len(set(have))!=len(have): B(e,f"file twice in {x['name']}")
                    for m in have:
                        if not state(k,m,e)[1]: B(e,f"{m} listed in {x['name']} but never added or deleted")
                    for m in MARK.values():
                        if state(k,m,e)[0] and m not in have: B(e,f"{m} missing from {x['name']}")
            else:
                if any(not x.gone for x in classes): B(e,"list refused")
            continue
        if op in("review","questions","pictures","pack","check","stop-ask","stop-import"):
            if op=="check" and not ok and "no library" not in er: B(e,"check")
            continue
        if op=="import":
            if c is None:
                if ok: B(e,"imported into no class")
                continue
            ms={MARK[f] for f in e["files"]}; c.h.append(("imp",e["id"],ms))
            if rep:
                if res.get("class") is None and not c.gone: B(e,"import refused")
                if res.get("stopped") and e["id"] not in s.importstopped and how!="quit": B(e,"import stopped, not asked to")
                for f in res.get("files",[]):
                    if not f["imported"] and "Not added: stopped" not in f["message"] and how!="quit": B(e,"file refused")
            continue
        if c is None:
            if ok and not(op in("source",)): B(e,"answered for a class that is not there")
            continue
        late=how=="quit"
        if op=="rename-class":
            t=find(e["name"])
            if ok and t and t is not c: B(e,"renamed to a taken name")
            if not ok and not t: B(e,"rename refused")
            if ok: c.name=e["name"]
        elif op=="delete-class":
            if ok: c.gone=True
            else: B(e,"delete-class refused")
        elif op=="delete-file":
            m=docmark[e["file"]]; mu,ma=state(c,m,e)
            if ok:
                if not ma: B(e,"deleted a file not there")
                later=any(h[0]=="imp" and m in h[2] and h[1] not in e["_known"] and False for h in c.h)
                c.h.append(("del",m,later))
            elif mu: B(e,"delete-file refused")
        elif op=="rename-file":
            m=docmark[e["file"]]; mu,ma=state(c,m,e)
            if ok and not ma: B(e,"renamed a file not there")
            if not ok and mu and "already in this class" not in er: B(e,"rename-file refused")
        elif op in("delete-conversation","rename-conversation","move-conversation"):
            n=e["number"]
            has=n in c.chats
            t=find(e["to"]) if op=="move-conversation" else c
            if ok!=(has and t is not None and (t is not c or op!="move-conversation")): B(e,f"chat change ok={ok} but model has={has}")
            if ok and has:
                if op=="delete-conversation": c.chats.pop(n)
                elif op=="move-conversation" and t:
                    k=res.get("conversation","moved")
                    if k in t.chats: B(e,"moved onto a chat number in use")
                    t.chats[k]=c.chats.pop(n); t.used.add(k)
        elif op=="conversations":
            got={x["number"]:x["questions"] for x in res.get("conversations",[])}; want={k:len(v) for k,v in c.chats.items()}
            opt={}
            for x in s.log:
                if x["op"]=="ask" and x["id"]<e["id"] and x["id"] not in e["_known"]: opt[TOKRE.search(x["question"])[0]]=1
            low_={k:sum(t not in opt for t in v) for k,v in c.chats.items()}
            if not ok or not set(got)<=set(want) or any(not low_[k]<=got.get(k,0)<=want[k] for k in want): B(e,f"chats {got} expected {want}")
        elif op=="show":
            got=[TOKRE.search(x["question"])[0] for x in res.get("exchanges",[])]
            opt={TOKRE.search(x["question"])[0] for x in s.log if x["op"]=="ask" and x["id"]<e["id"] and x["id"] not in e["_known"]}
            wa=c.chats.get(e["number"],[])
            if got!=wa[:len(got)] or any(t not in opt for t in wa[len(got):]): B(e,f"chat shows {got} expected {c.chats.get(e['number'])}")
        elif op in("ask","guide"):
            m=MARKRE.search(e["question"])[0]; tok=TOKRE.search(e["question"])[0]; mu,ma=state(c,m,e)
            cites=res.get("citations",[]); text=(res.get("answer") or res.get("hint") or "")+json.dumps(res.get("choices",""))+json.dumps(cites)
            said={x for x in MARKRE.findall(res.get("answer") or "")}
            for x in said:
                if not state(c,x,e)[1]: B(e,f"answer quotes {x}, not in class {c.name}")
            if ok and cites and not ma: B(e,"grounded on a file not in the class")
            if ok and op=="ask":
                if mu and not cites and "files" not in e: B(e,"did not find a file that is in")
                if res["class"]!=c.name and not late: B(e,f"class name {res['class']} expected {c.name}")
                k=res["conversation"]
                if e["conversation"] is None:
                    if k in c.used: B(e,f"chat number {k} used before in this class")
                    c.used.add(k); c.chats[k]=[tok]
                elif k not in c.chats: B(e,"saved in a chat that is not there")
                else: c.chats[k].append(tok)
            if not ok:
                conv=e.get("conversation")
                fine=any(x in er for x in SOFT) or (conv is not None and conv not in c.chats) or (late and "no longer" in er) or ("files" in e and "no longer" in er)
                if not fine: B(e,"question refused")
        elif op in("review-start","review-more"):
            qs=res.get("questions") or ([res["question"]] if res.get("question") else [])
            if not ok: B(e,"review refused") if not late else None
            for x in qs:
                m=MARKRE.search(x["question"])[0]
                if not state(c,m,e)[1]: B(e,f"review question on {m} not in class")
                if docmark.get(x["document_id"],m)!=m: B(e,"review question names another file")
        elif op=="review-check":
            if ok:
                m=MARKRE.search(e["_card"])[0]
                if MARKRE.search(res["quote"])[0]!=m: B(e,f"card on {m} was checked against {res['quote']}")
        elif op=="review-add":
            pass
        elif op=="map" and ok:
            for f in res["files"]:
                if not state(c,docmark.get(f["document_id"],"?"),e)[1] and f["document_id"] in docmark: B(e,"map shows a file not there")
        elif op=="page" and ok:
            if MARKRE.search(res["text"])[0]!=docmark[e["file"]]: B(e,"page of another file")
    # the end
    want={}
    for c in classes:
        if c.gone: continue
        want[c.name]=c
    got={c["name"]:c for c in end["classes"].values()}
    if set(want)!=set(got): bad.append(f"END classes {sorted(got)} expected {sorted(want)}")
    unasks={TOKRE.search(e["question"])[0] for e in s.log if e["op"]=="ask" and e["id"] not in s.replies}
    saved_un=[]
    for n in set(want)&set(got):
        c,g=want[n],got[n]
        gc={}
        for k,v in g["chats"].items():
            u=[t for t in v if t in unasks]; saved_un+=u
            v=[t for t in v if t not in unasks]
            if v or not u: gc[k]=v
        wc=dict(c.chats)
        if "moved" in wc:
            mv=wc.pop("moved"); k=[k for k in gc if k not in wc and gc[k]==mv]
            if not k: bad.append(f"END moved chat lost {mv}")
            else: gc.pop(k[0])
        if gc!=wc: bad.append(f"END chats of {n}: {gc} expected {wc}")
        have=[m for _,m in g["files"].values()]
        if len(set(have))!=len(have): bad.append(f"END file twice in {n}")
        for m in set(MARK.values()):
            num=1 if m in c.init else 0; unsure=False
            for h in c.h:
                if h[0]=="imp" and m in h[2]:
                    rr=s.replies.get(h[1])
                    if rr is None:
                        unsure|=how=="kill"
                    else: num+=sum(1 for x in rr["result"].get("files",[]) if MARK[x["file"]]==m and x["message"].startswith("Added"))
                elif h[0]=="del" and h[1]==m: num-=1
            dl=[i for i,h in enumerate(c.h) if h[0]=="del" and h[1]==m]
            if dl and m in have and not any(h[0]=="imp" and m in h[2] for h in c.h[dl[-1]+1:]): bad.append(f"END {m} in {n} came back after its delete")
            if num not in(0,1) and not unsure: bad.append(f"END {m} in {n} counted {num}")
            if not unsure and (m in have)!=(num==1): bad.append(f"END {m} in {n}: present={m in have} expected {num} hist={c.h}")
    if saved_un and how!="kill": bad.append(f"END unanswered questions saved: {saved_un}")
    if len(saved_un)>1: bad.append(f"END >1 unacknowledged questions saved {saved_un}")
    for given,q,_ in end["attempts"]:
        t=TOKRE.search(given); 
        for e in s.log:
            if e["op"]=="review-check" and t and t[0] in e["answer"]:
                if MARKRE.search(q)[0]!=MARKRE.search(e["_card"])[0]: B(e,f"answer recorded against {q}")
    return bad0_uniq(bad0,bad)
def bad0_uniq(a,b): return list(a)+b

def run(seed,sessions=3):
    r=random.Random(seed); lib=str(HERE/"libs"/f"s{seed}.sqlite3")
    for f in Path(HERE/"libs").glob(f"s{seed}.sqlite3*"): f.unlink()
    avail=[p for p,_ in POOL]; r.shuffle(avail); allbad=[]; ops=0; hows=[]
    for k in range(sessions):
        start=dump(lib); jit=r.random()<.7
        s=Session(lib,r,jit); how=r.choice(["eof","quit","quit","kill"]); hows.append(how+("j" if jit else ""))
        drive(s,start,avail,r.randint(12,45),r.choice([.01,.05,.15,.3]))
        if r.random()<.3: time.sleep(r.random()*1.5)
        s.atquit=set(s.replies)
        if how=="kill":
            os.killpg(s.p.pid,signal.SIGKILL)
        else:
            if how=="quit":
                try: s.p.stdin.write(b'{"op":"quit","id":999999}\n'); s.p.stdin.flush()
                except BrokenPipeError: pass
            s.p.stdin.close()
        try: s.p.wait(40)
        except subprocess.TimeoutExpired: allbad.append(f"session {k} {how}: hung"); os.killpg(s.p.pid,signal.SIGKILL)
        s.t.join(10); ops+=len(s.log)
        end=dump(lib); 
        for b in judge(s,start,end,how): allbad.append(f"session {k} {how}{' jit' if jit else ''}: {b}")
        for e in s.log: pass
        (HERE/"libs"/f"s{seed}.{k}.log").write_text("\n".join(json.dumps([{x:y for x,y in e.items() if x!='_known'},s.replies.get(e['id'])])[:1500] for e in s.log)+"\norder "+str(s.order))
        if allbad: break
    return allbad,ops,hows
if __name__=="__main__":
    a,b=int(sys.argv[1]),int(sys.argv[2]); t=time.time(); lim=float(sys.argv[3]) if len(sys.argv)>3 else 1e9; tot=nb=n=0
    for seed in range(a,b):
        if time.time()-t>lim: break
        bad,ops,hows=run(seed); tot+=ops; n+=1
        if bad:
            nb+=1; print(f"SEED {seed} {hows}"); [print("   ",x[:700]) for x in bad[:4]]; sys.stdout.flush()
        else:
            for f in Path(HERE/"libs").glob(f"s{seed}.*"): f.unlink()
    print(f"seeds {a}..{a+n-1}: {n} runs, {tot} requests, {nb} bad, {time.time()-t:.0f}s")
