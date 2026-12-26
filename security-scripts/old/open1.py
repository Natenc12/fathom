import sys,json
from pathlib import Path
from gct.library import cli, helper; from gct.providers.standin import StandInGeneration as G
out=[]; H=helper.Helper(cli._place(sys.argv[1]),G,out.append); H.handle(b'{"id":1,"op":"list"}'); r=json.loads(out[-1])
print(json.dumps({"ok":r["ok"],"files":sum(len(c["files"]) for c in (r["result"].get("classes") or [])),"error":r["error"],"notice":bool(r["notice"])}))
