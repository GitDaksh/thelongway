#!/bin/bash
# builds, plays the real game for a few seconds and only pushes when nothing went wrong: tools/push.sh "message" ["query"]
cd "$(dirname "$0")/.." && node tools/build.mjs || exit 1
timeout 240 node tools/run.mjs "auto=1&${2:-at=5600}" 6 > /tmp/push.log 2>&1; r=$?
grep -v -E 'agent-proxy|allowed|session.s|README|If a host|index count of 0' /tmp/push.log | cut -c1-500 | head -12
if [ $r -ne 0 ]; then echo "NOT PUSHED (test failed: $r)"; exit 1; fi
git add -A && git commit -qm "$1"; git push -q origin main 2>&1 | tail -1; git status -sb | head -1; git log --oneline | head -1
