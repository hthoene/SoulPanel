#!/usr/bin/env bash
# Starts the clickable draft of the website with made-up data, and builds it anew after a change.
# PORT names another port than 5173.
. "$(dirname "$0")/site-env.sh"
exec node build.mjs --serve
