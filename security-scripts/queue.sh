#!/bin/bash
# one full set at a time, over the branches named
cd /home/user/fathom/.work
while pgrep -f "checks.sh py" >/dev/null; do sleep 3; done
for w in "$@"; do echo "=== $w $(git -C $w rev-parse --short HEAD)"; (cd $w; ../checks.sh | grep -E "^(light|py-|node) |passed|failed"; grep -aE "^✖|^ℹ (pass|fail)" .work/c4 | sort -u | cut -c1-110); done
