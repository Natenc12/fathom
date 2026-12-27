#!/bin/bash
# runs.sh <out> <rounds> <size> <tree>...
out=$1; n=$2; size=$3; shift 3; cd /home/user/scratch/tools
for i in $(seq $n); do for t in "$@"; do SC=evening LIMIT=280 ./sc.sh $t $size $out >>$out.log 2>&1; done; done
