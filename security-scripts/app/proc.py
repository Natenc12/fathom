import subprocess,json,os,time,sys,signal
R='/home/user/fathom/.work/all'; S=R+'/.work/sec'; L=S+'/p.sqlite3'
sys.path.insert(0,R+'/tests/gct/ingest')
from conftest import make_pdf; from pathlib import Path
if not os.path.exists(S+'/big1.pdf'):
  for i in range(1,5): make_pdf(Path(f'{S}/big{i}.pdf'),[f"ZQBIG{i} base flow words page {n} "*2 for n in range(900)])
for f in (L,): 
  if os.path.exists(f): os.unlink(f)
def start():
  p=subprocess.Popen([R+'/.venv/bin/python','-m','gct.library.helper','--library',L],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=open(S+'/p.err','a'),start_new_session=True,cwd=R,env=dict(os.environ,SECRETX='1',TMPDIR=S+'/tmp')); return p
n=0
def send(p,**k):
  global n;n+=1;p.stdin.write((json.dumps(dict(k,id=n))+'\n').encode());p.stdin.flush();return n
def until(p,i):
  while True:
    m=json.loads(p.stdout.readline())
    if m['id']==i and m['type']=='reply': return m
def kids(p): 
  o=subprocess.run(['ps','-o','pid=,rss=,etimes=,args=','--ppid',str(p.pid)],capture_output=True,text=True).stdout.strip().split('\n'); return [x.split(None,3) for x in o if x]
p=start(); until(p,send(p,op='add-class',name='A'))
i=send(p,op='import',**{'class':'A'},files=[f'{S}/big1.pdf'])
seen={}
time.sleep(0.6)
for _ in range(40):
  for k in kids(p):
    if k[0] not in seen:
      try: seen[k[0]]=(k[3][-30:],open(f'/proc/{k[0]}/environ').read()[:80],sorted(os.readlink(f'/proc/{k[0]}/fd/{f}') for f in os.listdir(f'/proc/{k[0]}/fd')))
      except OSError: pass
  time.sleep(.1)
for k,v in seen.items(): print('child',k,v)
print('kill helper only with -9 while busy'); ks=[k[0] for k in kids(p)]; os.kill(p.pid,9); p.wait(); t=time.time()
while any(os.path.exists(f'/proc/{k}') for k in ks) and time.time()-t<30: time.sleep(.1)
print('children',ks,'gone after',round(time.time()-t,1),'tmp',os.listdir(S+'/tmp'),[f for f in os.listdir(S) if 'p.sqlite3' in f])
p=start(); r=until(p,send(p,op='list')); print('after kill',[(c['name'],[f['filename'] for f in c['files']]) for c in r['result']['classes']])
# force quit of the window: stdin closes with imports, ask and nothing told to quit
i=send(p,op='import',**{'class':'A'},files=[f'{S}/big{x}.pdf' for x in (2,3,4)]); send(p,op='ask',**{'class':'A'},question='what is base flow',conversation=None)
time.sleep(1); p.stdin.close(); p.stdout.close(); t=time.time()
while p.poll() is None and time.time()-t<100: time.sleep(.2)
print('window gone: helper ran on',round(time.time()-t,1),'s, code',p.poll())
p=start(); r=until(p,send(p,op='list')); print('after',[(c['name'],[f['filename'] for f in c['files']]) for c in r['result']['classes']]); 
r=until(p,send(p,op='conversations',**{'class':'A'})); print('chats',len(r['result']['conversations']))
t=time.time(); until(p,send(p,op='delete-class',**{'class':'A'})); 
while until(p,send(p,op='pack'))['result']['remaining']: time.sleep(.2)
print('grep after delete+pack',subprocess.run(f'grep -c -a ZQBIG {L}',shell=True,capture_output=True,text=True).stdout, os.path.getsize(L),'kids',kids(p)); time.sleep(22); print('kids 22s later',kids(p))
d=open(f'/proc/{p.pid}/maps').read().split('\n'); hit=0
m=open(f'/proc/{p.pid}/mem','rb')
for l in d:
  a=l.split()
  if len(a)>1 and a[1].startswith('rw') and (len(a)<6 or a[5]=='[heap]'):
    s,e=[int(x,16) for x in a[0].split('-')]
    try: m.seek(s); hit+=m.read(e-s).count(b'ZQBIG')
    except (OSError,ValueError,OverflowError): pass
print('marker copies in helper memory',hit)
send(p,op='quit'); print('exit',p.wait(20))
