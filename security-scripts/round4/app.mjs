import {createRequire} from "node:module"; import fs from "node:fs"; import path from "node:path"; import {execSync} from "node:child_process";
const {_electron}=createRequire("/home/user/w/win/")("playwright");
export const W="/home/user/w/win"; export const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export async function open(dir){ fs.mkdirSync(dir+"/home",{recursive:true}); fs.mkdirSync(dir+"/tmp",{recursive:true});
 const env={PATH:process.env.PATH,DISPLAY:process.env.DISPLAY,XAUTHORITY:process.env.XAUTHORITY,HOME:dir+"/home",GCT_PROVIDERS:"standin",GCT_MODEL_DIR:"/home/user/s/models",GCT_LIBRARY:dir+"/lib.sqlite3",TMPDIR:dir+"/tmp",UV_CACHE_DIR:"/root/.cache/uv",UV_OFFLINE:"1",XDG_CONFIG_HOME:dir+"/home/.config",...(process.env.SLOW_ANSWERS?{SLOW_ANSWERS:process.env.SLOW_ANSWERS,PYTHONPATH:"/home/user/s/win/slow"}:{})};
 const app=await _electron.launch({executablePath:W+"/node_modules/electron/dist/electron",args:["--no-sandbox","--user-data-dir="+dir+"/data",W+"/desktop/main.ts"],cwd:W,env});
 const page=await app.firstWindow(); page.setDefaultTimeout(15000); const pid=app.process().pid;
 const helper=()=>{const all=execSync("ps -eo pid,ppid,pgid,args").toString().split("\n").map(l=>l.trim().split(/\s+/)); const kids=new Set([String(pid)]); let grew=true; while(grew){grew=false; for(const a of all)if(kids.has(a[1])&&!kids.has(a[0])){kids.add(a[0]);grew=true;}} return all.filter(a=>kids.has(a[0])&&a.slice(3).join(" ").match(/gct|python/)&&!a.slice(3).join(" ").includes("electron"));};
 return{app,page,pid,dir,helper,text:()=>page.evaluate(()=>document.body.innerText),all:()=>execSync("ps -eo pid,ppid,pgid,args").toString()};
}
export function grepAll(dir,word){ const hits=[]; const words=word==="MK"?["CLASS","REFUSED","FIRST","TOPIC","GUIDE","BOXTRY","CARDTRY","REVIEW","ASKED","NEXT","DRAFT","TRY"].map(w=>"MK"+w):[word]; const forms=words.flatMap(w=>[Buffer.from(w),Buffer.from(w,"utf16le"),Buffer.from(w,"utf16le").swap16()]); const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name); if(e.isDirectory())walk(p); else if(e.isFile()){const b=fs.readFileSync(p); forms.forEach((f,i)=>{if(b.includes(f))hits.push(p.slice(dir.length)+" "+words[Math.floor(i/3)]+" "+["utf8","16le","16be"][i%3])});}}}; walk(dir); return hits;}
export const list=dir=>execSync(`cd ${dir}; find . -path ./tmp/uv -prune -o -type f -printf '%m %s %p\\n' | sort -k3`).toString();
export const DATA=process.env.DATA_DIR??W+"/.work/electron";
export async function pickFiles(a,files){await a.app.evaluate(({dialog},f)=>{dialog.showOpenDialog=async()=>({canceled:false,filePaths:f});},files);}
export async function newClass(a,name){ const p=a.page; await p.keyboard.press("Escape"); await p.click('button[aria-label="New class"]'); await p.fill('[name="name"]',name); await p.keyboard.press("Enter"); await p.waitForFunction(n=>document.body.innerText.includes(n),name); await sleep(500);}
export const pause=(a)=>{const h=a.helper().filter(x=>x[3].includes(".venv/bin/python"));for(const x of h)process.kill(Number(x[0]),"SIGSTOP");return()=>{for(const x of h)try{process.kill(Number(x[0]),"SIGCONT")}catch{}}};
export const kept=()=>Object.fromEntries(fs.readdirSync(DATA).filter(f=>/^(question|drafts|import|window).*json/.test(f)).map(f=>[f,(fs.statSync(DATA+"/"+f).mode&0o777).toString(8)+" "+fs.readFileSync(DATA+"/"+f,"utf8")]));
export function restore(){const d="/home/user/s/win/a2"; fs.rmSync(d,{recursive:true,force:true}); fs.rmSync(DATA,{recursive:true,force:true}); fs.cpSync("/home/user/s/win/base/dir",d,{recursive:true}); fs.cpSync("/home/user/s/win/base/data",DATA,{recursive:true}); return d;}
export const btns=a=>a.page.evaluate(()=>[...document.querySelectorAll("button")].map(b=>(b.getAttribute("aria-label")??b.innerText).replace(/\n/g," ").slice(0,60)+" ."+b.className).join(" | "));
export async function send(a,q){await a.page.fill('[name="question"]',q);await a.page.keyboard.press("Enter");}
export async function cls(a,n){await a.page.click(`.tree >> text="${n}"`);await sleep(500);}
export async function mode(a,m){await a.page.click('.mode-button');await a.page.click(`.menu-item:has-text("${m}")`);await sleep(200);}
export async function tab(a,t){await a.page.click(`button.tab[aria-label^="${t}"]`);await sleep(700);}
export async function menuOf(a,label,item){await a.page.hover(`button[aria-label="More for ${label}"]`);await a.page.click(`button[aria-label="More for ${label}"]`,{force:true});await sleep(300);await a.page.click(`[role=menuitem]:has-text("${item}")`);await sleep(300);}
export async function step(n,f){try{await f();}catch(e){console.log("STEP",n,String(e).split("\n").slice(0,3).join(" "));}}
