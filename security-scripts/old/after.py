"""Deleted under the new version: is it gone from the file at once?"""
import sys,json,shutil
from pathlib import Path
sys.path.insert(0,".")
from gct.library import cli, helper; from gct.providers.standin import StandInGeneration as G
p=Path("up1/new.sqlite3"); p.unlink(missing_ok=True); shutil.copy("libs/v10.sqlite3",p); out=[]
b=p.read_bytes(); print("before",b.count(b"ZQXNEW"))
H=helper.Helper(cli._place(str(p)),G,out.append)
def c(op,**k): H.handle(json.dumps({"id":1,"op":op,**k}).encode()); return json.loads(out[-1])
from reportlab.pdfgen import canvas
d=canvas.Canvas("up1/n.pdf",pageCompression=0); d.drawString(50,700,"ZQXNEW marker feeds the hidden aquifer."); d.save()
c("add-class",name="ZQXNEWCLASS"); print(c("import",**{"class":"ZQXNEWCLASS"},files=["up1/n.pdf"])["ok"]); r=c("ask",**{"class":"ZQXNEWCLASS"},question="What does ZQXNEW feed?",conversation=None)
c("review-start",**{"class":"ZQXNEWCLASS"})
print("held",p.read_bytes().count(b"ZQXNEW"),r["result"].get("state")); print(c("delete-class",**{"class":"ZQXNEWCLASS"})["ok"]); x=p.read_bytes(); print("after delete",x.count(b"ZQXNEW"),x.lower().count(b"zqxnew"))
