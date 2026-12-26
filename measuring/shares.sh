#!/bin/bash
# shares.sh <redraw shares> <layout shares> <runs>: everything npm test runs, window files in shares side by side
cd /home/user/wt/waits; export PATH=/opt/node26/bin:$PATH GCT_PROVIDERS=standin GCT_LIBRARY=/home/user/scratch/checks/lib.sqlite3 GCT_MODEL_DIR=/home/user/scratch/models FATHOM_REQUIRE_BROWSER=1
O=/home/user/scratch/shares; mkdir -p $O; rest=$(ls checks/*.test.ts checks/**/*.test.ts desktop/*.test.ts desktop/**/*.test.ts 2>/dev/null | sort -u | grep -v "window-redraw\|window-layout")
for r in $(seq $3); do a=$SECONDS; p=(); 
 for f in redraw:$1 layout:$2; do n=${f#*:}; f=${f%:*}; for i in $(seq $n); do d=$(mktemp -d /tmp/s-XXXX); ( s=$SECONDS; TMPDIR=$d FATHOM_WINDOW_SHARE=$i/$n node --test checks/window-$f.test.ts > $O/$1-$2-$r-$f$i.txt 2>&1; echo "$f $i/$n exit $? $((SECONDS-s))s" ) & done; done
 ( s=$SECONDS; TMPDIR=$(mktemp -d /tmp/s-XXXX) node --test $rest > $O/$1-$2-$r-rest.txt 2>&1; echo "rest exit $? $((SECONDS-s))s" ) &
 wait; echo "run $r: $((SECONDS-a)) s in all"; grep -h "^✖" $O/$1-$2-$r-*.txt | sort -u | head; done
