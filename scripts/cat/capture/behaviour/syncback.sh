#!/bin/bash
S=/tmp/claude-1000/s/556894559676/scratchpad; P=/home/itaykadosh/Projects/optimax14.github.io
for f in client/src/components/yarncat/brain.ts client/src/components/yarncat/engine.ts client/src/components/yarncat/world.ts client/src/components/YarnCat.tsx client/src/App.tsx; do cmp -s $S/sitecopy/$f $P/$f || { cp $S/sitecopy/$f $P/$f; echo synced $f; }; done
cd $P && npx tsc --noEmit -p . && echo TSC_OK
