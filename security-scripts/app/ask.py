import io,json,os,sys,threading
S='/home/user/fathom/.work/all/.work/sec'; L=S+'/q.sqlite3'
if os.path.exists(L): os.unlink(L)
sys.path.insert(0,'/home/user/fathom/.work/all/tests/gct/ingest')
from conftest import make_pdf; from pathlib import Path
make_pdf(Path(S+'/a.pdf'),['ALPHASECRET base flow is groundwater','ALPHASECRET rivers']); make_pdf(Path(S+'/b.pdf'),['BETAPAGE base flow is described here']); make_pdf(Path(S+'/b2.pdf'),['BETAGONE base flow again'])
from gct.library.helper import Helper; from gct.library import cli
from gct.providers.standin import StandInGeneration
prompts=[]
hook=[None]
class G:
  def __init__(s): s.g=StandInGeneration()
  def __getattr__(s,n): return getattr(s.g,n)
  def generate(s,m): prompts.append(json.dumps(m)); h,hook[0]=hook[0],None; (h and h()); return s.g.generate(m)
out=[]; h=Helper(cli._place(L),G,out.append); n=0
def r(**k):
  global n;n+=1; h.handle((json.dumps(dict(k,id=n))+'\n').encode()); m=json.loads(out[-1]); assert m['id']==n; return m
def show(w,m): print(w,'| ok',m['ok'],'| err',m['error'],'| prompts',[sorted(t for t in('ALPHASECRET','BETAPAGE','BETAGONE') if t in p) for p in prompts]); prompts.clear()
for c in 'AB': r(op='add-class',name=c)
r(op='import',**{'class':'A'},files=[S+'/a.pdf']); r(op='import',**{'class':'B'},files=[S+'/b.pdf',S+'/b2.pdf'])
files={c['name']:c['files'] for c in r(op='list')['result']['classes']}; ida=files['A'][0]['id']; idb={f['filename']:f['id'] for f in files['B']}
Q='what is base flow'
for mode in ('answer','example','practice'):
  show('B '+mode,r(op='ask',**{'class':'B'},question=Q,conversation=None,mode=mode)); show('B picks A file '+mode,r(op='ask',**{'class':'B'},question=Q,conversation=None,mode=mode,files=[ida])); show('B picks both '+mode,r(op='ask',**{'class':'B'},question=Q,conversation=None,mode=mode,files=[ida,idb['b.pdf']]))
show('guide B picks A',r(op='guide',**{'class':'B'},question=Q,move='next',turns=[],files=[ida]))
show('B only b.pdf',r(op='ask',**{'class':'B'},question=Q,conversation=None,files=[idb['b.pdf']]))
import importlib
def other(**k): 
  o=[]; Helper(cli._place(L),G,o.append).handle((json.dumps(dict(k,id=1))+'\n').encode()); print('   meanwhile',k['op'],json.loads(o[0])['ok'])
r(op='delete-file',**{'class':'B'},file=idb['b2.pdf']); show('after b2 deleted',r(op='ask',**{'class':'B'},question=Q,conversation=None)); show('pick deleted',r(op='ask',**{'class':'B'},question=Q,conversation=None,files=[idb['b2.pdf']]))
c=r(op='ask',**{'class':'A'},question=Q,conversation=None)['result']['conversation']; prompts.clear()
m=r(op='move-conversation',**{'class':'A'},number=c,to='B')['result']['conversation']; show('follow-up in B of chat moved from A',r(op='ask',**{'class':'B'},question='how is it measured',conversation=m)); show('old number in A',r(op='ask',**{'class':'A'},question='how',conversation=c)); show('guide old number in A',r(op='guide',**{'class':'A'},question='how',move='next',turns=[],conversation=c))
new=r(op='ask',**{'class':'A'},question=Q,conversation=None)['result']['conversation']; print('moved away',c,'next number in A',new); prompts.clear()
show('source of A passage through B',r(op='source',**{'class':'B'},passage=r(op='map',**{'class':'A'})['result']['files'][0]['topics'][0]['pages'][0]['passage']))
for op,x in (('page',dict(file=ida,number=1)),('thumbnails',dict(file='a.pdf',pages=[1],document_id=ida)),('delete-file',dict(file=ida)),('rename-file',dict(file=ida,name='x'))): print('B',op,'of A file ->',r(op=op,**{'class':'B'},**x)['ok'])
print('rename to other ending ->',r(op='rename-file',**{'class':'A'},file=ida,name='../../x.command')['result'])
hook[0]=lambda: other(op='delete-class',**{'class':'A'}); x=r(op='ask',**{'class':'A'},question=Q,conversation=None); show('class deleted by another process while Claude writes',x)
print([c['name'] for c in r(op='list')['result']['classes']], 'ALPHASECRET left in file:',open(L,'rb').read().count(b'ALPHASECRET'),'(moved chat keeps its answers)')
