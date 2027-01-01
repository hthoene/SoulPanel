#!/usr/bin/env bash
# The check before every push: conventions, formatting and licences first, since they take a
# moment, then side by side clippy, tests and documentation of the crates, and ESLint, types, tests
# and build of the site. Last, both sides of the protocol talk to each other. Crates or site are left
# out if the change cannot affect them. Exits non-zero on failure. scripts/check.sh checks everything.
set -uo pipefail
. "$(dirname "$0")/env.sh"

# The site needs the crate of the protocol, for the vectors and the talk, and what the core makes of the
# recorded messages of plugins; the crates need nothing of the site. Without a known change everything is checked.
mapfile -t parts < <(python3 - <<'PYTHON'
import os, sys
sys.path.insert(0, "scripts")
from project import changed_files
files = None if os.environ.get("CHECK_ALL") else changed_files()
files = files or ["Cargo.toml", "site/package.json"]
code = [f for f in files if not f.startswith("docs/") and not f.endswith(".md")]
if any(not f.startswith("site/") for f in code):
    print("crates")
if any(f.startswith(("site/", "scripts/", "crates/soulpanel-wire/", "crates/soulpanel-core/")) or "/" not in f for f in code):
    print("site")
PYTHON
)
checks() { [[ " ${parts[*]} " == *" $1 "* ]]; }

# Runs a script of the site's package.json.
site() { npm run --silent --prefix site "$1"; }
installed() (. scripts/site-env.sh)

pids=()
step "conventions" python3 scripts/lint.py & pids+=($!)
step "scripts" shellcheck scripts/*.sh & pids+=($!)
step "formatting" cargo fmt --all -- --check & pids+=($!)
step "licences and sources" cargo deny --locked check licenses bans sources & pids+=($!)
if checks site; then
    step "packages of the site" installed && step "formatting of the site" site format:check & pids+=($!)
fi
all "${pids[@]}" || exit 1

mapfile -t packages < <(python3 scripts/project.py affected) || exit 1
tests() { [ $# = 0 ] || cargo test --locked "${@/#/--package=}"; }

# Beside clippy's results, which it can use.
documentation() {
    CARGO_TARGET_DIR=$TARGET/clippy RUSTDOCFLAGS="-D warnings" cargo doc --locked --workspace --no-deps
}

# What the core makes of the recorded messages of plugins, read by the site. Its test writes that down.
RECORDED=$(cd "$TARGET" && pwd)/recorded.json
export RECORDED
rm -f "$RECORDED"
recorded() (cd site && node --import ./tests/tsx.mjs tests/talk/recorded.ts "$RECORDED")

# The site's cryptography and that of the game server, with each other.
talk() { node site/tests/talk/run.ts "$TARGET/debug/examples/host" "$@"; }
talks() {
    local chromium pids=()
    # Already written if the tests of the core have run.
    [ -e "$RECORDED" ] || step "recorded messages in the core" cargo test --locked --package=soulpanel-core recorded || return 1
    step "recorded messages in the site" recorded & pids+=($!)
    # With the packages of the tests nothing is compiled twice.
    step "game server for the talk" cargo build --locked "${packages[@]/#/--package=}" \
        --package=soulpanel-wire --example host || return 1
    step "talk with Node" talk & pids+=($!)
    if chromium=${CHROMIUM:-$(command -v chromium || command -v google-chrome)}; then
        step "talk with Chromium" talk "$chromium" & pids+=($!)
    else
        echo "MISSING  talk with Chromium: install it or name one in CHROMIUM"
        [ -z "${CHECK_ALL:-}" ] || return 1
    fi
    all "${pids[@]}"
}

pids=()
if checks crates; then
    {
        step "clippy" lint --workspace --all-targets &&
            step "documentation" documentation
    } & pids+=($!)
fi
{
    ! checks crates || step "tests of ${packages[*]:-nothing}" tests "${packages[@]}"
    status=$?
    ! checks site || talks || status=1
    exit "$status"
} & pids+=($!)
if checks site; then
    step "ESLint" site lint & pids+=($!)
    step "types" site types & pids+=($!)
    step "tests of the site" site test & pids+=($!)
    # scripts/check.sh builds it for its trials.
    [ -n "${SITE_BUILT:-}" ] || step "build of the site" site build & pids+=($!)
fi
all "${pids[@]}"
