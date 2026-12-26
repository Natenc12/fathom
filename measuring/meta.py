import sys,json,sqlite3
p=sys.argv[1]; c=sqlite3.connect(p+".sqlite3")
cid=c.execute("select id from classes where name='Hydrology 201'").fetchone()[0]
m=c.execute("select m.question,v.id from messages m join conversations v on v.id=m.conversation_id where v.class_id=? group by v.id order by count(*) desc, v.id limit 1",(cid,)).fetchone()
q=c.execute("select question from messages where conversation_id=? order by position",(m[1],)).fetchall()
t=c.execute("select text from passages p join documents d on d.id=p.document_id where d.class_id=? and length(text)>300 order by p.id limit 1",(cid,)).fetchone()[0]
import re
w=re.search(r"The (\w+ \w+) .*? the (\w+ \w+) ",t.replace("\n"," "))
json.dump({"question":q[0][0],"replies":len(q),"ask":f"How does the {w[1]} change the {w[2]}?"},open(p+".json","w"))
