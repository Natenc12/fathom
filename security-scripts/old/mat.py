import sys, io
from pathlib import Path
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader
from PIL import Image
from pptx import Presentation
from pptx.util import Inches
d=Path(sys.argv[1]); d.mkdir(parents=True, exist_ok=True)
im=Image.new("RGB",(200,120),(40,90,160)); im.save(d/"pic.png")
def pdf(name, pages, picture=False):
    c=canvas.Canvas(str(d/name),pagesize=(612,792))
    for lines in pages:
        for r,l in enumerate(lines): c.drawString(40,740-16*r,l)
        if picture: c.drawImage(str(d/"pic.png"),40,300)
        c.showPage()
    c.save()
pdf("Prüfung “Wk 2” 100% o'clock 🧪.pdf",[["Base flow is fed by groundwater.","Clay slows the recharge of the water table, because water moves slowly through its pores."],["Café résumé: evapotranspiration returns water to the air from soil and leaves."]],True)
pdf("solved.pdf",[["Problem: The Kell Reservoir holds 40 million cubic metres and loses 0.5 percent of its","storage to sediment each year. How much storage is lost in one year?","Step 1: Write the loss rate as a fraction. 0.5 percent is 0.005.","Step 2: Multiply the storage by the rate. That is 40 million times 0.005.","Answer: The Kell Reservoir loses 0.2 million cubic metres of storage each year."]])
pdf("secret.pdf",[["ZQXDELETEDFILE marker feeds the hidden aquifer in the deleted file.","A second line about ZQXDELETEDFILE and its long history in the valley of the river."]])
pdf("cells.pdf",[["Cell walls keep plant cells rigid, and chlorophyll absorbs light for photosynthesis."]])
p=Presentation()
for i in range(3):
    s=p.slides.add_slide(p.slide_layouts[5]); s.shapes.title.text=f"Infiltration, slide {i+1}"
    s.shapes.add_picture(str(d/"pic.png"),Inches(1),Inches(2))
    s.shapes.add_textbox(Inches(1),Inches(4),Inches(6),Inches(1)).text_frame.text=f"Infiltration moves rain into soil at rate {i+1}, faster in sand than in clay soils."
    s.notes_slide.notes_text_frame.text=f"Speaker secret-free note {i+1}: say that roots open the soil."
p.save(d/"deck.pptx")
