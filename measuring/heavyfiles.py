import random,sys,io,os
sys.path.insert(0,"/home/user/scratch/tools")
exec(open("/home/user/scratch/tools/build.py").read().replace("main(sys.argv[1],SHAPES[sys.argv[2]])",""))
import numpy as np
o="/home/user/scratch/heavy"; os.makedirs(o,exist_ok=True); r=random.Random(5)
pdf(o+"/Textbook 1000 pages.pdf",r,1000)
def scan(path,pages,w,h,q):
    rng=np.random.default_rng(1); c=canvas.Canvas(path,pagesize=(612,792))
    from PIL import ImageFilter
    for p in range(pages):
        im=picture(r,w//4,h//4).resize((w,h)); a=np.asarray(im).astype(np.int16)+rng.normal(0,14,(h,w,1)).astype(np.int16)
        b=io.BytesIO(); Image.fromarray(a.clip(0,255).astype(np.uint8)).save(b,"JPEG",quality=q); b.seek(0); c.drawImage(ImageReader(b),0,0,612,792)
        c.setFont("Helvetica",9); c.drawString(72,40,sent(r,topic(r))); c.showPage()
    c.save(); print(path,os.path.getsize(path)>>20,"MB")
scan(o+"/Scanned 60 pages.pdf",60,2480,3508,80)
