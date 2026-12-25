#!/usr/bin/env bash
# Starts the website with a made-up game server in the page, and builds it anew after a change.
# PORT names another port than 5173.
. "$(dirname "$0")/site-env.sh"
exec node build.mjs --serve
