import { spawn } from "node:child_process";
export const root="/home/user/fathom/.work/all";
export const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
export async function open(port=9333){
 const child=spawn("xvfb-run",["-a","/home/user/fathom/node_modules/electron/dist/electron","--no-sandbox","--remote-debugging-port="+port,root+"/desktop/main.ts"],{cwd:root,env:{...process.env,UV_OFFLINE:"1",TMPDIR:root+"/.work/sec/tmp"},stdio:["ignore","pipe","pipe"],detached:true});
 let log="";child.stderr.on("data",d=>log+=d);child.stdout.on("data",d=>log+=d);
 let page;for(let i=0;i<120&&!page;i++){await sleep(250);try{page=(await(await fetch(`http://127.0.0.1:${port}/json`)).json()).find(p=>p.url.startsWith("tutor:"));}catch{}}
 if(!page){console.log(log);process.kill(-child.pid,"SIGKILL");throw new Error("no page");}
 const ws=new WebSocket(page.webSocketDebuggerUrl);await new Promise(r=>ws.onopen=r);
 let n=0;const wait=new Map();ws.onmessage=e=>{const m=JSON.parse(e.data);wait.get(m.id)?.(m);};
 const cdp=(method,params={})=>new Promise(r=>{const id=++n;wait.set(id,r);ws.send(JSON.stringify({id,method,params}));});
 const js=async(expression)=>{const m=await cdp("Runtime.evaluate",{expression,awaitPromise:true,returnByValue:true});if(m.result?.exceptionDetails)throw new Error(JSON.stringify(m.result.exceptionDetails).slice(0,600));return m.result?.result?.value;};
 const until=async(e,ms=60000)=>{const t=Date.now();while(Date.now()-t<ms){if(await js(e))return;await sleep(150);}throw new Error("never: "+e+"\n"+(await js("document.body.innerText")).slice(0,1500));};
 const drop=async(files)=>{const data={items:[],files,dragOperationsMask:1};for(const type of["dragEnter","dragOver","drop"])await cdp("Input.dispatchDragEvent",{type,x:600,y:400,data});};
 const type=(text)=>cdp("Input.insertText",{text});
 const exited=new Promise(r=>child.on("exit",r));
 const close=async()=>{cdp("Page.close");await Promise.race([exited,sleep(70000)]);};
 const kill=()=>{try{process.kill(-child.pid,"SIGKILL")}catch{}};
 return{cdp,js,until,drop,type,close,kill,child,exited,log:()=>log};
}
