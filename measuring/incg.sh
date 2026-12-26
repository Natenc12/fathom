#!/bin/bash
[ -n "$CGROUP" ] && echo $$ > $CGROUP/cgroup.procs
exec "$ELECTRON" "$@"
