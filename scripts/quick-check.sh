#!/usr/bin/env bash
# The check before every push, side by side: scripts, formatting, ESLint, types, tests, and the
# build with the limit for its size. Exits non-zero on failure.
set -uo pipefail
. "$(dirname "$0")/site-env.sh"

# Runs a command and prints its name and time; its output only when it fails.
step() {
    local name=$1 start=$SECONDS output status=0
    shift
    output=$("$@" 2>&1) || status=$?
    [ "$status" = 0 ] || printf '%s\n' "$output"
    echo "$([ "$status" = 0 ] && echo ok || echo FAILED)  $name ($((SECONDS - start)) s)"
    return "$status"
}

pids=()
step "scripts" shellcheck ../scripts/*.sh & pids+=($!)
step "formatting" npm run --silent format:check & pids+=($!)
step "ESLint" npm run --silent lint & pids+=($!)
step "types" npm run --silent types & pids+=($!)
step "tests" npm run --silent test & pids+=($!)
step "build" npm run --silent build & pids+=($!)

failed=0
for pid in "${pids[@]}"; do wait "$pid" || failed=1; done
exit "$failed"
