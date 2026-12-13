#!/bin/bash
# usage: VAR=.. ./run.sh  (preview server + one headless browser, niced, under the shared lock)
cd /tmp/claude-1000/s/556894559676/scratchpad/gpucat
exec flock /tmp/claude-1000/s/556894559676/scratchpad/heavy.lock bash -c '
cd /home/itaykadosh/Projects/optimax14.github.io
nice -n 15 node node_modules/.bin/vite preview --port 5183 --strictPort >/tmp/claude-1000/s/556894559676/scratchpad/gpucat/preview.log 2>&1 &
PV=$!
for i in $(seq 40); do curl -s -o /dev/null http://127.0.0.1:5183/ && break; sleep 0.25; done
cd /tmp/claude-1000/s/556894559676/scratchpad/gpucat
nice -n 15 timeout ${T:-115} node ${SCRIPT:-h.mjs}
kill $PV; pkill -P $PV 2>/dev/null; wait $PV 2>/dev/null; true'
