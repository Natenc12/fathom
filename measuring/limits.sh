#!/bin/bash
CG=/sys/fs/cgroup/memory/fathomtest; H=/home/user/scratch
export GCT_PROVIDERS=standin GCT_LIBRARY=$H/x.sqlite3 GCT_MODEL_DIR=$H/models CGROUP=$CG DPR=2 ASK=1 WAIT=240 LIMIT=400 S=mem FILES="$H/heavy/Scanned 60 pages.pdf|$H/heavy/Textbook 1000 pages.pdf"
for m in "$@"; do
 cat $CG/cgroup.procs | grep -q . && { echo "busy cgroup"; ps -o pid,args -p $(paste -sd, $CG/cgroup.procs) | cut -c1-120; }
 echo 1 > $CG/memory.force_empty; echo $m > $CG/memory.limit_in_bytes || echo refused; echo 0 > $CG/memory.max_usage_in_bytes; echo 0 > $CG/memory.failcnt
 a=$(awk '/oom_kill /{print $2}' $CG/memory.oom_control)
 echo "== limit $m"; $H/tools/scene.sh main normal | cut -c1-900; cp $H/mem-main.png $H/mem-$m.png
 echo "oom kills before $a after $(awk '/oom_kill /{print $2}' $CG/memory.oom_control)"
done
echo -1 > $CG/memory.limit_in_bytes
