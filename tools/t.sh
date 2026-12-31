#!/bin/sh
# build + one test picture: tools/t.sh name "query" w h
cd /home/claude/thelongway && node tools/build.mjs --dev >/dev/null && node tools/shot.mjs shots/$1.jpg "$2" ${3:-800} ${4:-500} 2>&1 | grep -v -E 'agent-proxy|allowed domains|session.s network|README.md|If a host' 
