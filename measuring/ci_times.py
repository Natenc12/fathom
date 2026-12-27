import json,subprocess,sys
from datetime import datetime as D
p=lambda s:D.fromisoformat(s.replace('Z','+00:00'))
r=sys.argv[1]
js=json.loads(subprocess.run(['gh','api',f'repos/natenc12/fathom/actions/runs/{r}/jobs?per_page=50'],capture_output=True,text=True).stdout)['jobs']
for j in js:
    st=[(s['name'][:24],int((p(s['completed_at'])-p(s['started_at'])).total_seconds())) for s in j['steps'] if s.get('completed_at')]
    print(j['id'],j['name'],j['status'],j['conclusion'],'wait',int((p(j['started_at'])-p(j['created_at'])).total_seconds()) if j['started_at'] else '','total',int((p(j['completed_at'])-p(j['started_at'])).total_seconds()) if j['completed_at'] else '',[x for x in st if x[1]>3])
