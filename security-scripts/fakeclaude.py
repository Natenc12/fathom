"""The bundled program against a local server, no other network: what does it send?"""
import json,os,sys,threading,http.server,ssl,collections,tempfile,subprocess,shutil
import socket,fcntl,struct
k=socket.socket(); fcntl.ioctl(k,0x8914,struct.pack("16sh",b"lo",0x1|0x40))
seen=collections.Counter()
D=tempfile.mkdtemp(); subprocess.run(["openssl","req","-x509","-newkey","rsa:2048","-nodes","-keyout",D+"/k.pem","-out",D+"/c.pem","-days","2","-subj","/CN=api.anthropic.com","-addext","subjectAltName=DNS:api.anthropic.com"],check=True,capture_output=True)
class S(http.server.BaseHTTPRequestHandler):
    def log_message(self,*a): pass
    def do_CONNECT(self):
        self.send_response(200); self.end_headers(); c=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); c.load_cert_chain(D+"/c.pem",D+"/k.pem")
        try: t=c.wrap_socket(self.connection,server_side=True); S(t,(self.path,0),self.server)
        except Exception as e: seen["TLS "+type(e).__name__]+=1
        self.close_connection=True
    def do_GET(self): seen["GET "+self.path.split("?")[0]]+=1; self.send_response(404); self.end_headers()
    do_HEAD=do_GET
    def do_POST(self):
        b=self.rfile.read(int(self.headers.get("content-length") or 0)); seen["POST "+self.path.split("?")[0]]+=1; n=b.count(b"event_name"); seen["events"]+=n
        if "/messages" not in self.path: 
            self.send_response(200); self.end_headers(); self.wfile.write(b"{}"); return
        ev=[("message_start",{"message":{"id":"m","type":"message","role":"assistant","model":"claude-x","content":[],"stop_reason":None,"stop_sequence":None,"usage":{"input_tokens":1,"output_tokens":1}}}),("content_block_start",{"index":0,"content_block":{"type":"text","text":""}}),("content_block_delta",{"index":0,"delta":{"type":"text_delta","text":"Hello."}}),("content_block_stop",{"index":0}),("message_delta",{"delta":{"stop_reason":"end_turn","stop_sequence":None},"usage":{"output_tokens":2}}),("message_stop",{})]
        self.send_response(200); self.send_header("content-type","text/event-stream"); self.end_headers()
        for n,d in ev: self.wfile.write(f"event: {n}\ndata: {json.dumps({'type':n,**d})}\n\n".encode())
s=http.server.ThreadingHTTPServer(("127.0.0.1",0),S); threading.Thread(target=s.serve_forever,daemon=True).start()
u=f"http://127.0.0.1:{s.server_port}"; home=tempfile.mkdtemp()
env={"HOME":home,"PATH":"/usr/bin:/bin","NODE_EXTRA_CA_CERTS":D+"/c.pem","SSL_CERT_FILE":D+"/c.pem","ANTHROPIC_API_KEY":"made-up","HTTPS_PROXY":u,"HTTP_PROXY":u,"CLAUDE_CODE_DISABLE_BUNDLED_SKILLS":"1",**dict(a.split("=") for a in sys.argv[2:])}
r=subprocess.run([sys.argv[1],"-p","hi","--tools","","--setting-sources",""],env=env,cwd=home,capture_output=True,text=True,timeout=90,stdin=subprocess.DEVNULL)
print(r.stdout[:80].strip(),r.stderr[:200]); print(dict(seen)); shutil.rmtree(home)
