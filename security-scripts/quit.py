import subprocess,sys,time,os,tempfile
h=tempfile.mkdtemp(); env={"PATH":"/usr/bin:/bin","HOME":h,"GCT_PROVIDERS":"claude","GCT_LIBRARY":h+"/l.sqlite3","GCT_MODEL_DIR":os.environ["GCT_MODEL_DIR"],"PYTHONPATH":os.getcwd()+"/src"}
code="import sys\nfrom gct.library import cli,helper\nfrom gct.providers.standin import StandInGeneration as G\nimport threading\nH=helper.Helper(cli._place(sys.argv[1]),G,lambda s:(sys.stdout.write(s),sys.stdout.flush()))\nH.serve(sys.stdin.buffer)\nsys.stderr.write('loaded' if 'claude_agent_sdk' in sys.modules else 'not')\n"
for d in (0.5,3.0,3.1,3.2,3.3,3.5,3.8,4.2,5):
    p=subprocess.Popen([sys.executable,"-c",code,env["GCT_LIBRARY"]],stdin=-1,stdout=-1,stderr=-1,env=env)
    p.stdin.write(b'{"id":1,"op":"list"}\n'); p.stdin.flush(); p.stdout.readline(); time.sleep(d); t=time.time(); p.stdin.close()
    try: p.wait(20); print(d,"rc",p.returncode,f"{time.time()-t:.2f}s",p.stderr.read()[-160:])
    except subprocess.TimeoutExpired: print(d,"HANGS"); p.kill()
