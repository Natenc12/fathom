#!/bin/bash
# one full set of checks, in independent parts; run from a worktree root
. /home/user/fathom/.work/env.sh
B=$(git merge-base origin/main HEAD)
( uv run ruff check && uv run ruff format --check . && uv run mypy && uv run python tools/type_escapes.py --base $B && uv run python tools/drive.py ) >.work/c1 2>&1; echo "light $?"
( uv run pytest -q -m "not live" tests/gct/library >.work/c2 2>&1; echo "py-library $?"; tail -4 .work/c2 ) &
( uv run pytest -q -m "not live" --ignore=tests/gct/library >.work/c3 2>&1; echo "py-rest $?"; tail -4 .work/c3 ) &
wait
if [ "$1" != py ]; then [ -d node_modules ] || npm ci >/dev/null 2>&1; ( npx tsc --noEmit && npx eslint . --max-warnings 0 --ignore-pattern dist/ --ignore-pattern .work/ --flag unstable_native_nodejs_ts_config && npm test ) >.work/c4 2>&1; echo "node $?"; tail -12 .work/c4; fi
