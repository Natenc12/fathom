#!/bin/bash
H=/home/user/scratch; export GCT_PROVIDERS=standin GCT_LIBRARY=$H/x.sqlite3 GCT_MODEL_DIR=$H/models S=kill LIMIT=120 FILES="$H/heavy/Scanned 60 pages.pdf|$H/heavy/Textbook 1000 pages.pdf"
for KILL in helper page helper+page; do export KILL; echo "== $KILL"; $H/tools/scene.sh main normal; done
