#!/bin/sh
# /usr/bin/pi: runs the newest of two copies of Pi, both in the layout of Pi's own installer (a "managed install"):
#   - the image's, read-only, so every computer has Pi from the start and gets a newer one with a newer image;
#   - this user's, in the kept home folder, which `pi update` creates (from the image's copy) and updates. No sudo.
# https://pi.dev/install.sh uses the same folder in the home, so running that works too.
set -eu
image=/usr/lib/agent-swarm/pi
own=${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/install

# The version a copy runs, or nothing if it is missing or incomplete.
version_of() {
    [ -f "$1/managed-install.json" ] && IFS= read -r version 2>/dev/null <"$1/current-version" || return 0
    [ -x "$1/releases/$version/node_modules/.bin/pi" ] && printf '%s' "$version" || return 0
}

image_version=$(version_of "$image")
own_version=$(version_of "$own")
root=$image
if [ -n "$own_version" ] && [ "$(printf '%s\n' "$image_version" "$own_version" | sort -V | tail -1)" = "$own_version" ]; then
    root=$own
elif [ "${1:-}" = update ]; then
    if [ "$(id -u)" = 0 ]; then
        echo 'Run pi update without sudo: each user has their own copy.' >&2
        exit 1
    fi
    # Copied aside and renamed: an interrupted copy is never used.
    mkdir -p "$own/releases" "$own/staging"
    if [ ! -x "$own/releases/$image_version/node_modules/.bin/pi" ]; then
        staged=$(mktemp -d "$own/staging/update-XXXXXX")
        trap 'rm -rf "$staged"' EXIT
        cp -R "$image/releases/$image_version" "$staged/release"
        rm -rf "$own/releases/$image_version"
        mv "$staged/release" "$own/releases/$image_version"
        rm -rf "$staged"
        trap - EXIT
    fi
    cp "$image/managed-install.json" "$own/managed-install.json"
    printf '%s\n' "$image_version" >"$own/current-version.tmp.$$"
    mv -f "$own/current-version.tmp.$$" "$own/current-version"
    root=$own
fi

PI_MANAGED_INSTALL_ROOT=$root
export PI_MANAGED_INSTALL_ROOT
exec "$root/releases/$(version_of "$root")/node_modules/.bin/pi" "$@"
