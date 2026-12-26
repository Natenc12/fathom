import sys; exec(open("/home/user/scratch/tools/build.py").read().replace("main(sys.argv[1],SHAPES[sys.argv[2]])",""))
import io,os,numpy as np
o="/home/user/scratch/heavy3"; os.makedirs(o,exist_ok=True); r=random.Random(3)
def photo(seed,w=4032,h=3024):
    g=np.random.default_rng(seed); a=Image.fromarray(g.integers(0,255,(h//64,w//64,3),dtype=np.uint8)).resize((w,h),3); n=np.asarray(a).astype(np.int16)+g.normal(0,8,(h,w,1)).astype(np.int16); b=io.BytesIO(); Image.fromarray(n.clip(0,255).astype(np.uint8)).save(b,"JPEG",quality=85); b.seek(0); return b
d=Presentation()
for i in range(30):
    s=d.slides.add_slide(d.slide_layouts[5]); s.shapes.title.text=sent(r,topic(r))[:60]; s.shapes.add_picture(photo(i),Inches(1),Inches(1.8),width=Inches(6.5))
d.save(o+"/photos.pptx"); print(os.path.getsize(o+"/photos.pptx")>>20,"MB")
