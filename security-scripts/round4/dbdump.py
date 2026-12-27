import sqlite3,json,sys,re,os
p=sys.argv[1]; j=[f for f in os.listdir(os.path.dirname(p)) if f.startswith("lib.sqlite3-")]
c=sqlite3.connect(p); c.row_factory=sqlite3.Row
W=re.compile(r"(amber|birch|cedar)(?=one|two|book|deck|three|drop|broken)",re.I)
o={"journal":j,"integrity":c.execute("PRAGMA integrity_check").fetchone()[0],"fk":[tuple(r) for r in c.execute("PRAGMA foreign_key_check")][:5]}
if not o["journal"]: o["journal"]=0
if not o["fk"]: o["fk"]=0
o["classes"]=[dict(r) for r in c.execute("select id,name from classes")]
o["docs"]=[]
for r in c.execute("select id,class_id,filename,sha256 sha,page_count from documents").fetchall():
    t=" ".join(x[0] for x in c.execute("select text from pages where document_id=?",(r["id"],)))
    o["docs"].append({**dict(r),"pages":c.execute("select count(*) from pages where document_id=?",(r["id"],)).fetchone()[0],"textmarks":sorted({m.lower() for m in W.findall(t)}),"novec":c.execute("select count(*) from passages p left join passage_vectors v on v.passage_id=p.id where p.document_id=? and v.passage_id is null",(r["id"],)).fetchone()[0]})
o["chats"]=[]
for r in c.execute("select id,class_id,number from conversations").fetchall():
    ms=[]
    for m in c.execute("select id,question,answer,state from messages where conversation_id=? order by position",(r["id"],)).fetchall():
        ms.append({"question":m["question"],"answer":m["answer"],"state":m["state"],"cites":[dict(x) for x in c.execute("select ci.file,ci.page_or_slide pg,d.class_id cls,pa.text from citations ci left join passages pa on pa.stable_id=ci.passage_id left join documents d on d.id=pa.document_id where ci.message_id=?",(m["id"],))]})
    o["chats"].append({**dict(r),"messages":ms,"first":ms[0]["question"] if ms else ""})
print(json.dumps(o))
