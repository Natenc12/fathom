#!/bin/bash
# full AGENTS.md checks in worktree $1
cd $1; export PATH=/opt/node26/bin:$PATH GCT_PROVIDERS=standin GCT_LIBRARY=/home/user/scratch/checks/lib.sqlite3 GCT_MODEL_DIR=/home/user/scratch/models GCT_REQUIRE_MODEL=1 FATHOM_REQUIRE_BROWSER=1 TMPDIR=/tmp; mkdir -p /home/user/scratch/checks; O=/home/user/scratch/checks/$(basename $1); rm -f "$O".*
run() { n=$1; shift; "$@" >$O.$n 2>&1; echo "$n exit $?" >>$O.summary; }
run ruff uv run ruff check; run format uv run ruff format --check .; run escapes uv run python tools/type_escapes.py --base "$(git merge-base origin/main HEAD)"
run mypy uv run mypy & run tsc npm run typecheck & wait
run lint npm run lint; run drive uv run python tools/drive.py
if uv run python -c "import xdist" 2>/dev/null; then X="-n 4"; fi
run pytest uv run pytest -q -m "not live" $X
[ "$2" = py ] || run node npm test
cat $O.summary; tail -3 $O.pytest; tail -12 $O.node 2>/dev/null; grep -E '^not ok|✖' $O.node | head
