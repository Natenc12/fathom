import fs from "node:fs"; import path from "node:path"; import os from "node:os";
const W=process.env.FW??"/home/user/w/win/desktop/";
const realImm=setImmediate; let T=1e6; let timers=[]; let tid=1;
globalThis.setTimeout=(f,ms=0,...a)=>{const t={id:tid++,at:T+ms,f:()=>f(...a),unref(){return t},ref(){return t}};timers.push(t);return t;};
globalThis.clearTimeout=(t)=>{timers=timers.filter(x=>x!==t)};
const settle=async()=>{for(let i=0;i<3;i++)await new Promise(r=>realImm(r));};
const ws=await import(W+"renderer/workspace.ts"); const {performOne}=await import(W+"renderer/perform.ts");
const {keepingIn,isDrafts}=await import(W+"kept-question.ts"); const {keepingImportsIn}=await import(W+"kept-import.ts");
const {pageCalls,pageOrigin}=await import(W+"main-page.ts"); const {channels}=await import(W+"preload-bridge.ts");
const wd=await import(W+"renderer/words.ts");
const clone=x=>x===undefined?undefined:structuredClone(x);
const verbose=process.argv[4]==="v";
async function run(seed,steps){
 let s=seed*2654435761>>>0; const rnd=()=>{s=(s+0x6D2B79F5)|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}; const pick=a=>a[Math.floor(rnd()*a.length)]; const chance=p=>rnd()<p;
 const folder=fs.mkdtempSync(path.join("/home/user/s/win/","fz-"));
 timers=[];
 const log=[]; const L=(...a)=>{log.push(a.map(x=>typeof x==="string"?x:JSON.stringify(x)).join(" ")); if(verbose)console.log(log.at(-1));};
 const faults=[]; const fault=(k,m)=>{faults.push(k+": "+m); L("!!! "+k+" "+m);};
 // library
 let cid=1,fid=1,mk=1; const mkClass=(name)=>({id:cid++,name,files:[],chats:[]});
 const lib={classes:[]};
 for(const n of["Alpha","Beta"]){const c=mkClass(n);c.files.push({id:"f"+fid++,filename:"a.pdf"},{id:"f"+fid++,filename:"b.pdf"});lib.classes.push(c);}
 const find=n=>lib.classes.find(c=>c.name===n);
 const showFile=f=>({id:f.id,filename:f.filename,length:"3 pages",unit:"page",pageCount:3,addedAt:null,firstPage:""});
 const listC=()=>({shown:"classes",classes:lib.classes.map((c,i)=>({name:c.name,pair:i,files:c.files.map(showFile),pagesCited:0}))});
 const prob=m=>({shown:"problem",message:m});
 let queue=[]; let inst=0; const movedOut=new Set(),deadIds=new Set();
 let page, dead=false, main;
 const autoIntent={cur:null};
 const op=(name,run,stopKey)=>new Promise(res=>{queue.push({name,run,res,stopKey,inst});});
 const cit=[{number:1,passageId:"p1",file:"a.pdf",unit:"page",pageOrSlide:1}];
 const mkReply=(q,mode)=>({question:q,askedAt:new Date().toISOString(),understoodAs:null,state:mode==="practice"?"MADE_UP":"GROUNDED",heading:"",nothingMatched:false,answer:"yes [1]",citations:cit,gaps:[],uncheckedBecause:[],example:mode?{kind:mode,problem:{text:"p",citations:[1]},steps:[{text:"s",citations:[1]}],answer:{text:"a",citations:[1]}}:null});
 const nextNum=c=>Math.max(0,...c.chats.map(x=>x.n))+1;
 const calls=new Map(); // asks seen
 const seenAsk=(kind,cl,q,conv,mode,files)=>{ L("  CALL",kind,cl,q,conv,mode??null,files??null); const it=autoIntent.sending; if(it!==undefined&&it!==null){ const c=find(cl);
   if(it.cancelled) fault("A-sent-after-cancel",JSON.stringify(it));
   if(it.done) fault("A-sent-twice",JSON.stringify(it)); it.done=true;
   if(!c||c.id!==it.classId) fault("A-other-class",JSON.stringify([it,cl]));
   if(q!==it.q.trim()) fault("A-other-words",JSON.stringify([it,q]));
   if(conv!==undefined&&it.chat!==undefined&&it.chat!==(conv===null?null:conv)&&!(it.chat===null)) fault("A-other-chat",JSON.stringify([it,conv]));
   const m=kind==="guide"?"guide":(mode??"answer"); if(m!==it.mode) fault("A-other-mode",JSON.stringify([it,m]));
   if(JSON.stringify(files??[])!==JSON.stringify(it.files)) fault("A-other-files",JSON.stringify([it,files]));
 }};
 const library=()=>({
  status:async()=>({shown:"ready",claude:{state:"ready",email:null,plan:null}}),
  listClasses:async()=>listC(),
  addClass:(n)=>op("addClass "+n,()=>{ if(find(n))return prob("taken"); const fresh=lib.classes.length===0; const c=mkClass(n); lib.classes.push(c); lib.lastMade=n; return {shown:"made",name:n,pair:0,classes:listC()};}),
  importFiles:(cl,paths,step)=>op("import "+cl,()=>{const c=find(cl);if(!c)return prob("no class");const files=[];for(const p of paths){const file=path.basename(p);step({step:"started",file:p});const ok=!file.startsWith("bad");if(ok)c.files.push({id:"f"+fid++,filename:file+"-"+fid+".pdf"});step({step:"finished",file:p,imported:ok,message:ok?"ok":"no MKREF"+c.id,length:ok?"3 pages":null});files.push({file:p,imported:ok,message:ok?"ok":"no"});}return{shown:"done",className:cl,files,stopped:false};},"import"),
  stopImport:async()=>{const q=queue.find(x=>x.stopKey==="import");if(q)q.run=()=>({shown:"done",className:"",files:[],stopped:true});},
  renameClass:(a,b)=>op("rename "+a+">"+b,()=>{const c=find(a);if(!c)return prob("none");if(find(b)&&find(b)!==c)return prob("taken");c.name=b;return{shown:"renamed",name:b};}),
  deleteClass:(a)=>op("delclass "+a,()=>{const c=find(a);if(!c)return prob("none");lib.classes=lib.classes.filter(x=>x!==c);if(!movedOut.has(c.id))deadIds.add(c.id);L("   (class gone",a,c.id,")");return{shown:"done"};}),
  deleteFile:(a,f)=>op("delfile "+a+f,()=>{const c=find(a);if(!c)return prob("none");c.files=c.files.filter(x=>x.id!==f);return{shown:"done"};}),
  renameFile:(a,f,n)=>op("renfile",()=>{const c=find(a);const x=c?.files.find(x=>x.id===f);if(!x)return prob("none");x.filename=n;return{shown:"renamed",name:n};}),
  readPage:async()=>prob("x"),
  renameConversation:async()=>prob("x"),
  deleteConversation:(a,n)=>op("delchat "+a+n,()=>{const c=find(a);if(!c)return prob("none");c.chats=c.chats.filter(x=>x.n!==n);return{shown:"done"};}),
  moveConversation:(a,n,b,want)=>op("move "+a+n+">"+b,()=>{const c=find(a),d=find(b);const x=c?.chats.find(x=>x.n===n);if(!x||!d)return prob("none");movedOut.add(c.id);c.chats=c.chats.filter(y=>y!==x);x.n=want!==undefined&&!d.chats.some(y=>y.n===want)?want:nextNum(d);d.chats.push(x);return{shown:"moved",className:b,conversation:x.n};}),
  listConversations:async(a)=>{const c=find(a);return c?{shown:"conversations",className:a,conversations:c.chats.map(x=>({number:x.n,startedAt:x.r[0].askedAt,questions:x.r.length,firstQuestion:x.r[0].question,title:null,lastAskedAt:x.r.at(-1).askedAt}))}:prob("none");},
  askedQuestions:async()=>({shown:"questions",questions:[]}),
  ask:(cl,q,conv,stage,mode,files)=>{seenAsk("ask",cl,q,conv,mode,files);return op("ask "+q,()=>{const c=find(cl);if(!c||c.files.length===0)return prob("no class");let ch=c.chats.find(x=>x.n===conv);if(conv!==null&&!ch)return prob("chat gone");if(!ch){ch={n:nextNum(c),r:[]};c.chats.push(ch);}const r=mkReply(q,mode);if(chance(.08)){if(!ch.r.length)c.chats=c.chats.filter(x=>x!==ch);return{shown:"unsaved",className:cl,notice:null,reply:r,message:"not saved"};}ch.r.push(r);return{shown:"answered",className:cl,conversation:ch.n,notice:null,reply:r};},"ask");},
  stopAsk:async()=>{const q=queue.find(x=>x.stopKey==="ask");if(q&&chance(.8))q.run=()=>({shown:"cancelled"});},
  checkAnswer:(cl)=>op("check",()=>({shown:"checked",verdict:"correct",feedback:"y"})),
  stopCheckAnswer:async()=>{},
  guide:(cl,q,mv,turns,stage,files,conv)=>{ if(turns.length===0)seenAsk("guide",cl,q,conv??null,undefined,files);else L("  CALL guide step",cl,q,turns.at(-1).said);return op("guide "+q,()=>{const c=find(cl);if(!c)return prob("none");const k=rnd();if(k<.15)return{shown:"refusal",className:cl,notice:null,gaps:["g"]};if(k<.3)return{shown:"unchecked",className:cl,notice:null,reasons:["r"]};return{shown:"hint",className:cl,notice:null,hint:"h [1]",citations:cit,question:"q"+T,choices:["a","b"]};},"ask");},
  showConversation:async(a,n)=>{const c=find(a);const x=c?.chats.find(x=>x.n===n);return x?{shown:"conversation",className:a,conversation:n,replies:clone(x.r)}:prob("gone");},
  openSource:async()=>prob("x"),pagePicture:async()=>prob("x"),openInPreview:async()=>prob("x"),courseMap:async()=>prob("x"),thumbnails:async()=>prob("x"),
  reviewOverview:async()=>({shown:"overview",classes:lib.classes.map(c=>({name:c.name,due:2,minutes:1,total:2,totalMinutes:1,daily:2,week:[],next:null,minutesFor:[],topics:c.files.map(f=>({documentId:f.id,file:f.filename,pages:3,questions:1,strength:1,due:1,left:0,week:[],next:null}))}))}),
  startReview:(cl)=>op("startReview",()=>{const c=find(cl);if(!c||!c.files.length)return prob("no");return{shown:"started",className:cl,cards:c.files.slice(0,2).map(f=>({id:Number(f.id.slice(1)),documentId:f.id,question:"rq",file:f.filename,unit:"page",pageOrSlide:1,passageId:"p"})),total:2,trouble:null};}),
  moreReview:(cl)=>op("moreReview",()=>({shown:"more",className:cl,card:null,trouble:null})),
  checkReview:(cl,q)=>op("checkReview",()=>chance(.5)?{shown:"result",className:cl,question:q,outcome:"remembered",quote:"q",file:"a.pdf",unit:"page",pageOrSlide:1,passageId:"p",days:1}:prob("no")),
  stopReview:async()=>{},addReview:async()=>prob("x"),stopAddReview:async()=>{},
 });
 const never=()=>new Promise(()=>{});
 let intents=[];
 function start(){
  inst++; const my=inst; dead=false;
  const questions=keepingIn(folder,""); const imports=keepingImportsIn(folder,"");
  main={questions,imports};
  const libr=library(); const calls=pageCalls(libr,async()=>[],{look:()=>({choice:"system",shown:"light"}),set:()=>({}),frame:()=>({sidebar:260,panel:400}),setFrame(){}} ,{start:async()=>{},stop:async()=>{}},{start:never,again:never,cancel:never},questions,imports);
  const mine={gone:false};
  const send=(ch,m)=>{if(!mine.gone&&my===inst){if(ch===channels.importProgress)mine.dispatch({kind:"progress",progress:m});if(ch===channels.askStage)mine.dispatch({kind:"stage",stage:m});}};
  const ev={senderFrame:{url:pageOrigin+"/"},sender:{isDestroyed:()=>mine.gone,send}};
  const tutor=new Proxy({},{get:(_,k)=>(...a)=>{const f=calls[channels[k]];const p=f?f(ev,...a.map(clone)):Promise.reject(new Error("no "+String(k)));return p.then(v=>{if(mine.gone)return never();return clone(v)},e=>{if(mine.gone)return never();if(k!=="keptQuestion")L("  reject",String(k),String(e));throw e;});}});
  const vt={now:()=>T,after:(ms,f)=>{const t=setTimeout(f,ms);return()=>clearTimeout(t)}};
  mine.boot=(drafts)=>{
   mine.now={...ws.opening,...ws.fromKept(drafts)};
   let kept=JSON.stringify(ws.questionsToKeep(mine.now)),saved=JSON.stringify(ws.draftsToKeep(mine.now));
   const perform=(rs)=>{for(const r of rs)performOne(r,m=>{ if(mine.gone&&!mine.closing)return; mine.dispatch(m); if(m.kind==="classes"||m.kind==="made")mine.dispatch({kind:"launch"});},tutor,{writeText:async()=>{}},vt);};
   mine.dispatch=(m)=>{ if(mine.gone&&!mine.closing)return;
    if(["asked","guided","removed","moved","renamed-class","kept","made","leftImport"].includes(m.kind))L("  >",m.kind,m.view?.shown??"",m.question??"",m.left??"");
    const was=mine.now; const step=ws.update(was,m); mine.now=step.workspace;
    const d=ws.draftsToKeep(mine.now),dj=JSON.stringify(d);if(dj!==saved){saved=dj;if(!isDrafts(clone(d)))fault("bad drafts",dj);perform([{call:"keepDrafts",drafts:d}]);}
    const q=ws.questionsToKeep(mine.now),qj=JSON.stringify(q);if(qj!==kept){kept=qj;perform([{call:"keepQuestion",question:q}]);}
    track(was,m,mine.now);
    perform(step.requests??[]);
    if(ws.nextGoes(mine.now)){const it=intents.at(-1); autoIntent.sending=it??{cancelled:"none"}; L("  auto sendNext"); mine.dispatch({kind:"sendNext"}); autoIntent.sending=undefined;}
   };
   perform([{call:"listClasses",ticket:mine.now.classTicket},{call:"status"}]);
  };
  page=mine; mine.main=main;
  return tutor.keptDrafts().then(d=>mine.boot(d));
 }
 const cIdOf=n=>find(n)?.id;
 function track(was,m,now){
  const it=intents.at(-1);
  if(was.next===undefined&&now.next!==undefined&&!(m.kind==="send"))fault("A-next-without-send",m.kind);
  if(was.next===undefined&&now.next!==undefined){ intents.push({q:now.next.question,classId:cIdOf(now.next.className),chat:now.next.conversation,mode:now.next.mode,files:[...now.next.files]}); if(now.next.className!==now.chosen)fault("A-next-elsewhere","");L("  waits",intents.at(-1)); }
  else if(it&&!it.done&&!it.cancelled){
    if(m.kind==="notYet"||m.kind==="closing"||(m.kind==="draft"&&was.chosen!==undefined&&was.next?.className===was.chosen&&m.question!==it.q)||((m.kind==="asked"||m.kind==="guided")&&["problem","stopped"].includes(m.view.shown)))it.cancelled=m.kind;
    if(m.kind==="moved"&&now.next){}
  }
  if(was.next&&!now.next&&m.kind!=="sendNext"){ if(it&&!it.done)it.cancelled??="page:"+m.kind; L("  no longer waits",m.kind); const w=ws.boxOf(now,was.next.className); if(find(was.next.className)&&!["notYet","draft","closing"].includes(m.kind)&&!JSON.stringify([ws.draftsToKeep(now),now.drafts,now.failedAsks]).includes(was.next.question)) fault("A-words-lost",m.kind+" "+was.next.question+" "+JSON.stringify(ws.draftsToKeep(now))); }
 }
 async function advance(ms){const end=T+ms;for(;;){await settle();timers.sort((a,b)=>a.at-b.at||a.id-b.id);const t=timers[0];if(!t||t.at>end)break;timers.shift();T=Math.max(T,t.at);t.f();}T=end;await settle();}
 async function helperStep(how){const o=queue.shift();if(!o)return;L(" helper",o.name,how??"");const v=how==="stopped"?{shown:"stopped",message:"helper stopped"}:how==="problem"?prob("busy"):how==="signedOut"?{shown:"problem",message:"so",signedOut:true}:o.run();o.res(v);await settle();check("after "+o.name);}
 const files=()=>fs.readdirSync(folder).map(f=>[f,fs.readFileSync(path.join(folder,f),"utf8")]);
 function check(when){ for(const[f,t]of files()){ if(f.endsWith(".tmp")){fault("tmp left",f);continue;} let j;try{j=JSON.parse(t)}catch{fault("bad json",f+t);continue} j=j[""]; const names=new Set(); if(f==="drafts.json")for(const k of Object.keys(j))names.add(k.split("\0")[0]); if(f==="question.json")for(const q of[j,...(j.others??[])])names.add(q.className); if(f==="import.json"){if(j.className)names.add(j.className);for(const w of[...(j.waiting??[]),...(j.refused??[])])names.add(w.className);}
   for(const n of names)if(!find(n)&&when==="steady")fault("B-class-gone-"+f,when+" "+n+" "+t);}
 }
 await start(); await advance(10);
 const NAMES=["Alpha","Beta","Gamma"];
 const word=()=>{const c=page.now.chosen;return "MK"+mk+++"c"+(cIdOf(c)??0);};
 const D=m=>{L("USER",m);page.dispatch(clone(m));};
 for(let i=0;i<steps;i++){
  const n=page.now; const cls=n.classes?.shown==="classes"?n.classes.classes.filter(c=>!ws.isGone(n,{kind:"class",name:c.name})):[]; const c=n.chosen; const has=c!==undefined;
  const k=rnd();
  if(k<.12)await helperStep(rnd()<.12?pick(["problem","signedOut","problem"]):undefined);
  else if(k<.17)await advance(pick([50,600,3000,12000]));
  else if(k<.18){ // crash helper
   L("HELPER CRASH");if(chance(.5))page.dispatch({kind:"stopped",message:"gone"});while(queue.length)await helperStep("stopped"); page.dispatch({kind:"stopped",message:"gone"});await advance(700); await quit(chance(.7)?"quit":"kill");}
  else if(k<.205)await quit(pick(["quit","quit","kill","pagecrash"]));
  else if(k<.28&&cls.length)D({kind:"pick",className:pick(cls).name});
  else if(k<.29)D({kind:"home"});
  else if(k<.32&&has)D({kind:"tab",tab:pick(["ask","files","review"])});
  else if(k<.52&&has&&n.tab==="ask"&&!ws.noFiles(n,c)){const q=word();D({kind:"draft",question:q});if(chance(.8)){D({kind:"send",question:q});}}
  else if(k<.54&&has)D({kind:"notYet"});
  else if(k<.56&&has)D({kind:"mode",mode:pick(["answer","answer","guide","example"])});
  else if(k<.58&&has&&cls.find(x=>x.name===c)?.files.length)D({kind:"aim",className:c,id:pick(cls.find(x=>x.name===c).files).id});
  else if(k<.62&&has)D({kind:"fresh"});
  else if(k<.66&&cls.length){const x=pick(cls);const l=n.lists[x.name]?.view;if(l?.shown==="conversations"&&l.conversations.length){const ch=pick(l.conversations);if(!ws.isGone(n,{kind:"chat",className:x.name,conversation:ch.number}))D({kind:"chat",className:x.name,conversation:ch.number});}}
  else if(k<.69&&n.asking)D({kind:"stopAsk"});
  else if(k<.74){const x=cls.length?pick(cls):undefined;if(x){const r=rnd();const l=n.lists[x.name]?.view;if(r<.35)D({kind:"remove",target:{kind:"class",name:x.name}});else if(r<.65&&l?.conversations?.length){const ch=pick(l.conversations);D({kind:"remove",target:{kind:"chat",className:x.name,conversation:ch.number}});}else if(x.files.length>1){const f=pick(x.files);D({kind:"remove",target:{kind:"file",className:x.name,id:f.id,filename:f.filename}});}}}
  else if(k<.77){const t=ws.noticesOf(n).filter(t=>t.undo);if(t.length)D({kind:"undo",id:pick(t).id});}
  else if(k<.785&&cls.length){const x=pick(cls);D({kind:"rename-start",target:{kind:"class",name:x.name}});D({kind:"rename",name:pick([...NAMES,"Delta"])});}
  else if(k<.81&&cls.length>1){const x=pick(cls);const y=pick(cls.filter(z=>z!==x));const l=n.lists[x.name]?.view;if(l?.conversations?.length)D({kind:"move-chat",className:x.name,conversation:pick(l.conversations).number,to:y.name});}
  else if(k<.84&&cls.length<4){const nm=pick(NAMES);if(!cls.some(z=>z.name===nm)){D({kind:"making",open:true});D({kind:"make",name:nm});}}
  else if(k<.87&&has&&n.choosing===undefined){D({kind:"add"});await settle();page.dispatch({kind:"chose",paths:pick([["/x/a.pdf"],["/x/badMK"+cIdOf(c)+".pdf"],["/x/c.pdf","/x/badMK"+cIdOf(c)+".pdf"]])});}
  else if(k<.93&&has&&ws.guideHere(n,c)){const r=rnd();const w=word();if(r<.3)D({kind:"guideTyped",text:w});else if(r<.6)D({kind:"say",text:w});else if(r<.7)D({kind:"stopGuide"});else if(r<.8)D({kind:"explain"});else if(r<.9)D({kind:"guideAgain"});else D({kind:"guideAnswer"});}
  else if(k<.95&&has){const t=ws.talkOf(n,c);if(t.replies.length){const r=pick([...t.replies.keys()]);if(chance(.25))D({kind:"practice",reply:r});else if(chance(.2))D({kind:"askIn",className:pick(cls)?.name??c,question:word()});else if(chance(.2))D({kind:"reask",question:word(),understoodAs:null});else if(t.replies[r].reply.example)D(chance(.3)?{kind:"check",reply:r,answer:word()}:{kind:"tried",reply:r,answer:word()});}}
  else if(k<.98&&has&&(n.review.session===undefined||n.review.session.className===c)){const r=rnd();const m=r<.35?{kind:"begin",className:c}:r<.8?{kind:"typed",answer:word()}:r<.9?{kind:"answer",answer:word()}:{kind:"next"};D({kind:"review",message:m});}
  else if(n.failedAsks.length){const f=pick(n.failedAsks);D(chance(.5)?{kind:"removeFailed",id:f.id}:{kind:"askAgain",id:f.id});}
  await settle();
  if(chance(.06)){await advance(700); const deadIn=t=>[...t.matchAll(/MK\d*c(\d+)/g)].map(x=>Number(x[1])).filter(x=>deadIds.has(x));
   if(!queue.length){for(const[f,t]of files())if(deadIn(t).length)fault("B-dead-words-"+f,t.slice(0,400)); check("steady");
   {const f=files().find(x=>x[0]==="drafts.json");if(f)for(const key of Object.keys(JSON.parse(f[1])[""])){const[cn,a,b]=key.split("\0");const c=find(cn);if(!c||a===undefined)continue;if(a.startsWith("?")){if(!c.files.some(x=>x.id===b))fault("B-review-words-of-gone-file",key);}else if(/^\d+$/.test(a)&&!c.chats.some(x=>x.n===Number(a)))fault("B-words-of-gone-chat",key);}
    const g=files().find(x=>x[0]==="question.json");if(g){const j=JSON.parse(g[1])[""];for(const q of[j,...(j.others??[])])if(q.conversation!==null&&!find(q.className)?.chats.some(x=>x.n===q.conversation))fault("B-question-of-gone-chat",JSON.stringify(q));}}
   const pg=JSON.stringify([page.now.drafts,page.now.failedAsks,page.now.guides,page.now.waiting??0,page.now.leftByQuit??0,page.now.imported,page.now.review]);if(deadIn(pg).length)fault("B-dead-words-on-page",pg.slice(0,500));}}
  for(const g of [...page.now.failedAsks,...page.now.guides])if(!find(g.className)&&queue.length===0)fault("page-holds-gone",JSON.stringify([g.className,g.question]));
  if(faults.length>2)break;
 }
 async function quit(how){ L("QUIT",how); const p=page,m=main;
  if(how==="quit"){p.closing=true;p.dispatch({kind:"closing"});p.gone=true;p.closing=false;}
  p.gone=true; if(how!=="kill"){m.questions.saveDrafts();m.imports.closing();
   while(queue.length){const o=queue[0]; if(o.stopKey){await helperStep(chance(.3)?undefined:"stopped");} else await helperStep();}
  } else { // helper finishes current then dies; replies never reach main
   const o=queue.shift(); if(o&&chance(.5)){o.run();L("   (done unseen)",o.name)} queue=[];
  }
  timers=[]; for(const it of intents)if(!it.done)it.cancelled??="quit"; await settle();
  if(how==="quit")check2("after quit"); await start(); await advance(20); }
 function check2(when){check(when);}
 // finale: delete everything, let Undo pass, quit
 L("FINALE"); while(queue.length)await helperStep(); await advance(15000); while(queue.length){await helperStep();await advance(700)}
 const mode=pick(["wait","quit"]);
 for(let r=0;r<6&&lib.classes.length;r++){ for(const x of page.now.classes?.classes??[])if(!ws.isGone(page.now,{kind:"class",name:x.name}))D({kind:"remove",target:{kind:"class",name:x.name}}); if(mode==="wait"){for(let i=0;i<8;i++){await advance(12000);while(queue.length)await helperStep();}} else await quit("quit"); }
 await advance(3000); if(lib.classes.length)L("classes left",lib.classes.map(c=>c.name));
 else for(const[f,t]of files())fault("B-left-at-end "+mode,f+" "+t);
 fs.rmSync(folder,{recursive:true}); return{faults,log};
}
const from=Number(process.argv[2]),to=Number(process.argv[3]); const kinds={}; let sent=0;
const origErr=console.error; let errs=0; console.error=(...a)=>{errs++; if(verbose)origErr(...a)};
for(let i=from;i<to;i++){let r;try{r=await run(i,260)}catch(e){r={faults:["throw: "+(e.stack??e).toString().slice(0,500)],log:[]}} sent+=r.log.filter(x=>x.includes("auto sendNext")).length; for(const f of r.faults){const k=f.split(":")[0];(kinds[k]??=[]).push([i,f.slice(0,300)]);}}
for(const[k,v]of Object.entries(kinds))console.log(k,v.length,v.slice(0,4).map(x=>"\n   "+x.join(" ")).join(""));
console.log("auto sent",sent,"errors",errs);
