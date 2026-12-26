#!/bin/bash
export PATH=/opt/node26/bin:$PATH
exec timeout 170 xvfb-run -a -s "-screen 0 1700x1200x24" node /home/user/scratch/tools/day.mjs "$@"
