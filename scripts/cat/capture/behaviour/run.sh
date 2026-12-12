#!/bin/bash
# usage: VAR=.. ./run.sh <timeout-secs>   (one headless browser at a time, machine-wide)
cd /tmp/claude-1000/s/556894559676/scratchpad/catb
exec flock /home/itaykadosh/.cache/yarncat-staging/browser.lock nice -n 19 ionice -c3 timeout ${1:-90} node dbg.mjs
