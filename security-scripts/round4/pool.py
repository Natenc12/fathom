import random
from pathlib import Path
from reportlab.pdfgen import canvas
r=random.Random(5)
seen=set()
import json
out=[]
for i in range(90):
    while True:
        m="qz"+"".join(r.choice("bcdfghjklmnpqrstvwxz") for _ in range(4))
        if m not in seen: seen.add(m); break
    d=Path("pool")/str(i); d.mkdir(parents=True,exist_ok=True)
    p=d/f"Week {i%6}.pdf"
    c=canvas.Canvas(str(p),pagesize=(612,792))
    for pg in range(1,1+(i%3)+1):
        c.drawString(40,700,f"The {m} aquifer holds water that is described by {m} on sheet {pg} carefully.")
        c.drawString(40,680,f"Another remark on {m} is that wells near the aquifer were measured in May.")
        c.showPage()
    c.save(); out.append([str(p.resolve()),m])
Path("pool.json").write_text(json.dumps(out))
