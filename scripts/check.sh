#!/usr/bin/env bash
# The full check: everything of scripts/quick-check.sh for the whole workspace, the package of the
# plugin, the types for Windows, known security holes, and a whole session with a real server, service and browser. Exits non-zero on failure.
set -uo pipefail
. "$(dirname "$0")/env.sh"
. scripts/windows.sh
# The package is ready much sooner than that of a release, from the same code.
export PROFILE=checks

# A hole published today is no fault of the change at hand, so it is shown and does not fail.
advisories() {
    step "security advisories" cargo deny --locked check advisories ||
        echo "warning: see the advisories above"
}

site() (. scripts/site-env.sh && npm run --silent build)
# The program as it is delivered needs longer to build; the code is the same. For the whole workspace,
# as the tests are, cargo compiles nothing twice.
service() {
    cargo build --locked --workspace --bin soulpanel-service --example game --example host
}
# A target directory of its own: the packages need not wait for each other.
shop() {
    CARGO_TARGET_DIR=$TARGET/shop PLUGIN=examples/shop scripts/package.sh --native &&
        mkdir -p "$TARGET/$PROFILE/dist" && cp "$TARGET/shop/$PROFILE/dist/shop.soul" "$TARGET/$PROFILE/dist/"
}
# It hardly ever changes and has many dependencies, so it is built once for its sources and compiler.
player() {
    local key kept built=$TARGET/player/debug/player
    key=$({ rustc -vV && cat scripts/player/Cargo.* scripts/player/src/*; } | sha256sum | cut -c1-16)
    kept=${XDG_CACHE_HOME:-$HOME/.cache}/soulshale-plugin-tools/soulpanel-player-$key
    if [ ! -x "$kept" ]; then
        cargo build --quiet --locked --manifest-path scripts/player/Cargo.toml --target-dir "$TARGET/player" &&
            mkdir -p "${kept%/*}" && cp "$built" "$kept.$$" && mv "$kept.$$" "$kept" || return 1
    fi
    mkdir -p "${built%/*}" && cp "$kept" "$built"
}

# Behind the proxies that are installed. CADDY names one that is not in the path.
through() {
    local chromium
    chromium=${CHROMIUM:-$(command -v chromium || command -v google-chrome)} || return 1
    mapfile -t proxies < <(command -v "${CADDY:-caddy}" nginx)
    node site/tests/talk/service.ts "$TARGET/debug" "$chromium" "${proxies[@]}"
}

steady() {
    local chromium
    chromium=${CHROMIUM:-$(command -v chromium || command -v google-chrome)} || return 1
    node site/tests/speed/steady.ts "$chromium" || return 1
    # The others, where Playwright is there.
    [ -z "${PLAYWRIGHT:-}" ] || { node site/tests/speed/steady.ts firefox && node site/tests/speed/steady.ts webkit; }
}

# Each trial starts as soon as what it needs is built, beside the checks that still run.
trials() {
    local both=() packages=() running=()
    step "build of the site" site & both+=($!)
    step "service for the talk" service & both+=($!)
    scripts/package.sh & packages+=($!)
    shop & packages+=($!)
    step "player for the trial" player & packages+=($!)
    if ! all "${both[@]}"; then
        all "${packages[@]}"
        return 1
    fi
    step "talk through the service" through & running+=($!)
    step "pages that hold still" steady & running+=($!)
    if all "${packages[@]}"; then
        SKIP_BUILD=1 step "trial on a server" scripts/trial.py & running+=($!)
        step "contents of the package" python3 scripts/bundle.py verify & running+=($!)
        all "${running[@]}"
    else
        all "${running[@]}"
        return 1
    fi
}

pids=()
CHECK_ALL=1 SITE_BUILT=1 scripts/quick-check.sh & pids+=($!)
advisories & pids+=($!)
step "types for Windows" check_windows & pids+=($!)
trials & pids+=($!)
all "${pids[@]}"
