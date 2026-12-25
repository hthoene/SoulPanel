#!/usr/bin/env bash
# The full check: everything of scripts/quick-check.sh for the whole workspace, the package of the
# plugin, known security holes, and a whole session with a real server, service and browser. Exits non-zero on failure.
set -uo pipefail
. "$(dirname "$0")/env.sh"
# The package is ready much sooner than that of a release, from the same code.
export PROFILE=checks

# A hole published today is no fault of the change at hand, so it is shown and does not fail.
advisories() {
    step "security advisories" cargo deny --locked check advisories ||
        echo "warning: see the advisories above"
}

pids=()
CHECK_ALL=1 scripts/quick-check.sh & pids+=($!)
advisories & pids+=($!)
scripts/package.sh & pids+=($!)
all "${pids[@]}" || exit 1
# The program as it is delivered needs longer to build; the code is the same.
service() {
    cargo build --locked -p soulpanel-service && cargo build --locked -p soulpanel-service --example game
}
# Behind the proxies that are installed. CADDY names one that is not in the path.
through() {
    local chromium
    chromium=${CHROMIUM:-$(command -v chromium || command -v google-chrome)} || return 1
    mapfile -t proxies < <(command -v "${CADDY:-caddy}" nginx)
    node site/tests/talk/service.ts "$TARGET/debug" "$chromium" "${proxies[@]}"
}
step "service for the talk" service || exit 1
step "talk through the service" through || exit 1
step "trial on a server" scripts/trial.py || exit 1
step "contents of the package" python3 scripts/bundle.py verify
