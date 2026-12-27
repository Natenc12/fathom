import json, random, sys, time
from datetime import datetime, timedelta, UTC
from pathlib import Path
from PIL import Image, ImageDraw
from pptx import Presentation
from pptx.util import Inches
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader
from gct.library.importer import import_file, Imported
from gct.library.store import Library, Exchange, SavedCitation
from gct.grounder.answer import GrounderState
from gct.search.meaning import load_model

A="membrane river enzyme inflation orbital neuron glacier contract tensor market isotope archive polymer sediment lattice immune ribosome tariff erosion magma harbour voltage plasma genome treaty quorum aquifer reactor synapse census".split()
B="transport balance theory cycle growth pressure response gradient structure policy reaction capacity density signal exchange boundary recovery storage formation decay".split()
V="increases reduces controls limits precedes explains depends_on resembles requires follows".split()
F="when the surrounding conditions change slowly over a season|because the measured flow stays close to its mean value|in most of the cases that were observed in the field|although early studies described the opposite relation|and the difference can be written as a simple ratio|which is why the exam often asks for both quantities".split("|")
def topic(r): return f"{r.choice(A)} {r.choice(B)}"
def sent(r,t): return f"The {t} {r.choice(V).replace('_',' ')} the {topic(r)} {r.choice(F)}."
def picture(r,w=900,h=600):
    im=Image.new("RGB",(w,h),"white"); d=ImageDraw.Draw(im)
    for _ in range(30):
        x,y=r.randrange(w),r.randrange(h); d.ellipse((x,y,x+r.randrange(20,200),y+r.randrange(20,150)),outline=tuple(r.randrange(200) for _ in range(3)),width=3)
    return im
def pdf(path,r,pages):
    c=canvas.Canvas(str(path),pagesize=(612,792))
    pic=ImageReader(picture(r))
    for p in range(pages):
        t=topic(r); c.setFont("Helvetica-Bold",18); c.drawString(72,730,t.capitalize()); c.setFont("Helvetica",11); y=700
        for _ in range(4):
            words=" ".join(sent(r,t if r.random()<.6 else topic(r)) for _ in range(4)).split(); line=""
            for w in words:
                if len(line)+len(w)>88: c.drawString(72,y,line); y-=14; line=""
                line+=w+" "
            c.drawString(72,y,line); y-=26
        if p%5==2: c.drawImage(pic,72,60,300,200)
        c.showPage()
    c.save()
def deck(path,r,n):
    d=Presentation(); pic=str(path)+".png"; picture(r).save(pic)
    for p in range(n):
        s=d.slides.add_slide(d.slide_layouts[1]); t=topic(r); s.shapes.title.text=t.capitalize()
        s.placeholders[1].text="\n".join(sent(r,t) for _ in range(4))
        if p%4==1: s.shapes.add_picture(pic,Inches(5),Inches(4.5),width=Inches(3))
    d.save(str(path)); Path(pic).unlink()
def main(out,shape):
    out=Path(out); r=random.Random(7); files=out.parent/(out.stem+"-files"); files.mkdir(parents=True,exist_ok=True)
    lm=load_model
    lib=Library(out); t0=time.time()
    names=["Hydrology 201","Cell Biology","Economics 101","Statistics","Physics II","Law and Society","Geology","Chemistry","History of Trade","Neuroscience"]
    for ci,(nfiles,pages,chats) in enumerate(shape):
        c=lib.create_class(names[ci]); docs=[]
        for i in range(nfiles):
            n=max(2,int(r.gauss(pages,pages/4))); slide=i%5==4
            p=files/f"{names[ci]} {'Slides' if slide else 'Lecture'} {i+1:02d} {topic(r)}.{'pptx' if slide else 'pdf'}"
            (deck if slide else pdf)(p,r,n)
            got=import_file(lib,c.id,p,load_model=lm); assert isinstance(got,Imported),got
        rows=lib._connection.execute("select p.stable_id,d.filename,p.page_or_slide,p.text from passages p join documents d on d.id=p.document_id where d.class_id=?",(c.id,)).fetchall()
        at=datetime(2026,9,1,9,tzinfo=UTC)
        for k,q in enumerate(chats):
            num=None
            for j in range(q):
                m=r.randrange(2,6); cs=r.sample(rows,min(m,len(rows))); at+=timedelta(minutes=3)
                paras=[]
                for z in range(m*2):
                    row=z%len(cs); ln=cs[row][3].replace("\n"," ").split(". "); paras.append(f"{r.choice(ln).strip('. ')}, as **{topic(r)}** shows [S{row+1}].")
                ans="\n\n".join(" ".join(paras[i:i+2]) for i in range(0,len(paras)-2,2))+"\n\n- "+"\n- ".join(paras[-2:])
                used=tuple(SavedCitation(label=f"S{i+1}",file=x[1],page_or_slide=x[2],passage_id=x[0]) for i,x in enumerate(cs) if f"[S{i+1}]" in ans)
                num=lib.save_exchange(c.id,Exchange(asked_at=at,question=f"How does the {topic(r)} change the {topic(r)}?",state=GrounderState.GROUNDED,answer=ans,nothing_matched=False,gaps=(),unchecked_because=(),citations=used,answered_by="standin-quoted-sentence-v1"),conversation=num)
        print(names[ci],nfiles,len(rows),round(time.time()-t0),flush=True)
    lib.close()
SHAPES={"small":[(4,12,[3,5,2])],
 "normal":[(18,28,[25]+[6]*11),(12,25,[8]*9),(10,20,[5]*9)],
 "evening":[(40,20,[25]+[6]*11),(12,20,[8]*9),(10,20,[5]*9)],
 "big":[(80,12,[60]+[8]*30)]*5,
 "large":[(200,12,[150]+[6]*59)]+[(45,10,[8]*25)]*8}

def extras(out):
    r=random.Random(11); out=Path(out); out.mkdir(parents=True,exist_ok=True)
    for i in range(12):
        n=[8,14,20,30][i%4]; slide=i%4==3
        (deck if slide else pdf)(out/f"Extra {i+1:02d} {topic(r)}.{'pptx' if slide else 'pdf'}",r,n)
if __name__=="__main__":
    if sys.argv[2]=="extras": extras(sys.argv[1])
    else: main(sys.argv[1],SHAPES[sys.argv[2]])
