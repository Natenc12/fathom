"""The real helper with random waits put where work can overlap (no behaviour changed)."""
import os,random,time,sys
seed=int(os.environ.get("JSEED","0")); r=random.Random(seed)
from gct.providers import standin
from gct.library import store, importer, pictures, helper
def slow(cls,name,most,after=False,p=0.5):
    f=getattr(cls,name)
    def g(*a,**k):
        if r.random()<p: time.sleep(r.random()*most)
        x=f(*a,**k)
        if r.random()<p: time.sleep(r.random()*most)
        return x
    setattr(cls,name,g)
slow(standin.StandInGeneration,"generate",.15,p=.7)
for n in ("save_document","delete_document","delete_class","move_conversation","rename_class","create_class","save_exchange","list_documents","list_classes","save_pictures","add_review_question","record_review","delete_conversation"): slow(store.Library,n,.03,p=.3)
exec(open(os.environ["BREAK"]).read()) if os.environ.get("BREAK") else None
raise SystemExit(helper.run())
