#!/bin/bash
cd $1; export PATH=/opt/node26/bin:$PATH GCT_PROVIDERS=standin GCT_LIBRARY=/home/user/scratch/checks/lib.sqlite3 GCT_MODEL_DIR=/home/user/scratch/models GCT_REQUIRE_MODEL=1 FATHOM_REQUIRE_BROWSER=1 TMPDIR=/tmp; O=/home/user/scratch/checks/$(basename $1)
rm -f $O.*; s=$SECONDS; git rev-parse HEAD > $O.head
npm run typecheck >$O.tsc 2>&1; echo "tsc $?" >> $O.summary
npm run lint > $O.lint 2>&1; echo "lint $?" >> $O.summary; npm test > $O.node 2>&1; echo "node $? $((SECONDS-s)) s" >> $O.summary; grep -E "^ℹ (pass|fail|skipped)|^✖" $O.node >> $O.summary; cat $O.summary
