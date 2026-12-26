// Work in progress, not a test yet: every call the window makes, against the real Python helper on the stand-in.
// Usage: node checks/real-helper-prototype.mjs <one-page.pdf> <scratch folder> (after uv sync). Becomes a node test; see the round notes.
import {Helper,LibraryCalls} from "../desktop/main-helper.ts";
import fs from "node:fs"; const [,,pdf,d]=process.argv; const root=new URL("..",import.meta.url).pathname; const lib=d+"/"+"lib-"+process.pid+".sqlite3";
const h=new Helper({command:root+".venv/bin/python",args:["-m","gct.library.helper"],cwd:root,env:{...process.env,PYTHONDONTWRITEBYTECODE:"1",GCT_LIBRARY:lib,GCT_PROVIDERS:"standin"}},m=>console.log("STOPPED",m));
const c=new LibraryCalls(h,()=>false); const show=(n,v)=>{console.log(n,JSON.stringify(v).slice(0,330));return v;};
show("status",await c.status()); show("add",await c.addClass("Hydrology"));
const steps=[]; show("import",await c.importFiles("Hydrology",[pdf],s=>steps.push(s))); show("steps",steps);
const l=show("list",await c.listClasses()); const id=l.classes?.[0]?.files?.[0]?.id;
const a=show("ask",await c.ask("Hydrology","How much storage does the Kell Reservoir lose each year?",null,s=>console.log(" stage",JSON.stringify(s)))); 
show("ex",await c.ask("Hydrology","sediment loss worked example",null,()=>{},"example"));
show("guide",await c.guide("Hydrology","How much storage does the Kell Reservoir lose?","next",[]));
show("convs",await c.listConversations("Hydrology")); show("show",await c.showConversation("Hydrology",1));
const p=a.reply?.citations?.[0]?.passageId; if(p){const s=show("source",await c.openSource("Hydrology",p)); show("pic",await c.pagePicture("Hydrology",p,1)); show("addrev",await c.addReview("Hydrology",p));}
show("missing",await c.openSource("Hydrology","nope"));
const m=show("map",await c.courseMap("Hydrology")); show("thumb",await c.thumbnails("Hydrology",pdf.split("/").at(-1),[1],id));
show("overview",await c.reviewOverview()); const r=show("start",await c.startReview("Hydrology",null)); show("more",await c.moreReview("Hydrology",null));
if(r.cards?.[0]) show("check",await c.checkReview("Hydrology",r.cards[0].id,null));
show("page",await c.readPage("Hydrology",id,1)); show("renf",await c.renameFile("Hydrology",id,"b.pdf")); show("renc",await c.renameConversation("Hydrology",1,"T")); await c.addClass("Geo"); show("move",await c.moveConversation("Hydrology",1,"Geo")); show("rencl",await c.renameClass("Geo","Geology")); show("del",await c.deleteClass("Geology"));
await h.stop(); process.exit(0);
