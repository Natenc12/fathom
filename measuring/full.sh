#!/bin/bash
# full.sh <worktree path>: every check in AGENTS.md; quick ones side by side, then Python, then node
cd $1; o=/home/user/scratch/checks/$(basename $1); mkdir -p $o; rm -f $o/*
export PATH=/opt/node26/bin:$PATH GCT_PROVIDERS=standin GCT_LIBRARY=/home/user/scratch/$(basename $1)-c.sqlite3 GCT_MODEL_DIR=/home/user/scratch/models GCT_REQUIRE_MODEL=1 FATHOM_REQUIRE_BROWSER=1 TMPDIR=/tmp
git rev-parse HEAD > $o/head
r(){ n=$1; shift; "$@" > $o/$n 2>&1; echo "$n $?" >> $o/result; }
r ruff uv run ruff check & r format uv run ruff format --check . & r mypy uv run mypy & r escapes uv run python tools/type_escapes.py --base $(git merge-base ${2:-origin/main} HEAD) & r tsc npm run typecheck & r lint npm run lint & wait
r drive uv run python tools/drive.py
r pytest uv run pytest -q -m "not live" -n auto --dist worksteal
r node npm test
git rev-parse HEAD >> $o/head; cat $o/result; tail -3 $o/pytest; grep -E "^ℹ (pass|fail)|✖" $o/node | head -20
