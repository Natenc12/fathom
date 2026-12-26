import sys; exec(open("/home/user/scratch/tools/build.py").read().replace("main(sys.argv[1],SHAPES[sys.argv[2]])",""))
import io,os,numpy as np
o="/home/user/scratch/heavy2"; os.makedirs(o,exist_ok=True); r=random.Random(3)
def big(w,h,q=60):
    a=np.random.default_rng(1).integers(0,255,(h//16,w//16,3),dtype=np.uint8); im=Image.fromarray(a).resize((w,h),2); b=io.BytesIO(); im.save(b,"JPEG",quality=q); b.seek(0); return b
Image.MAX_IMAGE_PIXELS=None
j=big(9900,9900); png=io.BytesIO(); Image.open(j).save(png,"PNG",compress_level=1); print("jpeg",len(j.getvalue())>>20,"png",len(png.getvalue())>>20)
c=canvas.Canvas(o+"/poster-jpeg.pdf",pagesize=(612,792))
for i in range(6): c.drawImage(ImageReader(big(9900,9900,40+i)),0,0,612,612); c.drawString(72,700,sent(r,topic(r))); c.showPage()
c.save()
d=Presentation()
for i in range(4):
    s=d.slides.add_slide(d.slide_layouts[5]); s.shapes.title.text=topic(r); j=big(9900,9900,40+i); s.shapes.add_picture(j,0,0,width=Inches(8))
d.save(o+"/poster-jpeg.pptx")
d=Presentation(); s=d.slides.add_slide(d.slide_layouts[5]); s.shapes.title.text=topic(r); png.seek(0); s.shapes.add_picture(png,0,0,width=Inches(8)); d.save(o+"/poster-png.pptx")
for f in os.listdir(o): print(f,os.path.getsize(o+"/"+f)>>20)
