import random
from reportlab.pdfgen import canvas
from reportlab.lib.utils import simpleSplit
from pptx import Presentation
R=random.Random(5); O="/home/user/s/win/pdf3/"
P="turbine reservoir membrane lattice furnace estuary glacier enzyme circuit pendulum archive treaty harbour monsoon spectrum alloy neuron sediment aquifer orchard".split()
V="stores releases absorbs measures carries filters doubles records".split(); U="litres grams volts metres hours samples degrees tonnes".split()
def sent(m): return f"The {m} {R.choice(P)} {R.choice(V)} {R.randint(2,9999)} {R.choice(U)} of {R.choice(P)} material near the {R.choice(P)} each {R.choice(['season','week','winter','cycle'])}."
def pdf(name,m,pages,n):
    c=canvas.Canvas(O+name,pageCompression=1)
    for i in range(1,pages+1):
        y=800; c.setFont("Helvetica",9 if n>12 else 12)
        for l in [f"{m.capitalize()} section {i}: {R.choice(P)} and {R.choice(P)}"]+simpleSplit(" ".join(sent(m) for _ in range(n)),"Helvetica",9 if n>12 else 12,480): c.drawString(50,y,l); y-=11 if n>12 else 16
        c.showPage()
    c.save()
for k in("amber","birch","cedar"):
    for w in("one","two"): pdf(f"{k}{w}.pdf",k+w,6,8)
pdf("amberbook.pdf","amberbook",400,38); pdf("birchdrop.pdf","birchdrop",25,12); pdf("amberthree.pdf","amberthree",8,8)
d=Presentation()
for i in range(60):
    s=d.slides.add_slide(d.slide_layouts[1]); s.shapes.title.text=f"Amberdeck slide {i+1}: {R.choice(P)}"; s.placeholders[1].text="\n".join(sent("amberdeck") for _ in range(4)); s.notes_slide.notes_text_frame.text=sent("amberdeck")
d.save(O+"amberdeck.pptx")
b=open(O+"amberthree.pdf","rb").read(); open(O+"amberbroken.pdf","wb").write(b[:len(b)//3])
