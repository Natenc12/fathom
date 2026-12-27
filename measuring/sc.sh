#!/bin/bash
export PATH=/opt/node26/bin:$PATH
exec timeout ${LIMIT:-100} xvfb-run -a -s "-screen 0 1700x1200x24" node /home/user/scratch/tools/${SC:-day}.mjs "$@"
