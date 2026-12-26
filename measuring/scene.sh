#!/bin/bash
export PATH=/opt/node26/bin:$PATH
timeout ${LIMIT:-100} xvfb-run -a -s "-screen 0 1700x1200x24" node /home/user/scratch/tools/${S:-scene}.mjs "$@" 2>&1 | grep -v '^$' | cut -c1-4000
