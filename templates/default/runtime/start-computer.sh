#!/bin/sh
# Root bootstrap for a managed computer. The standalone workspace keeps its own idle CMD.
set -eu
[ "$(id -u)" -eq 0 ]
gateway=${COMPUTER_GATEWAY:?A filtered egress gateway is required}
id=${COMPUTER_ID:?A managed computer ID is required}
python3 - "$gateway" <<'PY'
import ipaddress, sys
address = ipaddress.ip_address(sys.argv[1])
if address.version != 4 or not address.is_private:
    raise SystemExit('The computer gateway must be a private IPv4 address')
PY
# Only an isolated, gateway-less bridge is attached to the computer. There is
# no unfiltered default route; the gateway sidecar filters outside this namespace.
ip route replace default via "$gateway"
# DNS that survives lost replies (docs/computers.md#dns). Docker's embedded
# resolver (127.0.0.11) waits 4 s per upstream and sets IP Don't-Fragment on
# every query; on the deployment network, DF-flagged UDP to 1.1.1.1 regularly
# goes unanswered for ~60 s at a time, failing whole lookups. Clear DF in this
# namespace, and list the upstreams Docker was given directly after 127.0.0.11
# (which alone resolves Docker names) in reverse order with a 1 s timeout, so
# glibc and Chrome move to the other provider after 1 s. Docker regenerates
# both on every start; resolv.conf is a bind mount, so it is written in place.
sysctl -qw net.ipv4.ip_no_pmtu_disc=1 || echo "start-computer: could not clear DNS Don't-Fragment" >&2
# Only Docker's freshly generated file is rewritten (it records the upstreams).
if grep -q '^# ExtServers: ' /etc/resolv.conf; then
    upstreams=
    for server in $(sed -n 's/^# ExtServers: \[\(.*\)\]$/\1/p' /etc/resolv.conf); do
        case $server in *[!0-9.]*|127.*) ;; *) upstreams="$server $upstreams" ;; esac
    done
    {
        echo '# Rewritten by /opt/swarm/start-computer.sh on every start (docs/computers.md#dns).'
        echo 'nameserver 127.0.0.11'
        for server in $upstreams; do echo "nameserver $server"; done | head -n 2
        grep '^search ' /etc/resolv.conf || true
        echo 'options edns0 trust-ad ndots:0 timeout:1 attempts:2'
    } > /run/resolv.conf.new
    cat /run/resolv.conf.new > /etc/resolv.conf
    rm -f /run/resolv.conf.new
fi
# The operator chooses the guest clock; it is never inherited from the host.
# Only a real zoneinfo entry is linked, and traversal or absolute paths keep the
# image default, so a bad setting cannot point /etc/localtime at host files.
case ${COMPUTER_TIMEZONE:-} in
    ''|*..*|/*) ;;
    *) if [ -f "/usr/share/zoneinfo/$COMPUTER_TIMEZONE" ]; then
           ln -snf "/usr/share/zoneinfo/$COMPUTER_TIMEZONE" /etc/localtime
           printf '%s\n' "$COMPUTER_TIMEZONE" > /etc/timezone
       fi ;;
esac
# Kept and cached folders (Keep/Cache) in place and /tmp emptied, before the desktop creates its sockets (stale X
# locks from the previous run go too). Reinstalling apt packages and startup scripts follow in the background.
/opt/swarm/computer-storage.sh >>/run/computer-storage.log 2>&1 || { cat /run/computer-storage.log >&2; exit 1; }
if mountpoint -q /keep; then
    cat /run/computer-storage.log >>/keep/boot.log
    setsid /opt/swarm/computer-storage-replay.sh >>/keep/boot.log 2>&1 </dev/null &
fi
mkdir -p /run/dbus /run/user/1000
chown agent:agent /run/user/1000
chmod 0700 /run/user/1000
# Sysbox's mapped root cannot perform dbus-daemon's messagebus UID/capability
# drop. Preserve the distribution's system-bus policies and run the daemon as
# mapped container root instead; no host DBus socket is mounted.
sed '/<user>messagebus<\/user>/d' /usr/share/dbus-1/system.conf > /run/computer-system-bus.conf
dbus-daemon --config-file=/run/computer-system-bus.conf --fork --nosyslog
test -S /run/dbus/system_bus_socket
exec runuser -u agent -- env \
    HOME=/home/agent \
    COMPUTER_ID="$id" \
    XDG_RUNTIME_DIR=/run/user/1000 \
    XDG_CURRENT_DESKTOP=ubuntu:GNOME \
    XDG_SESSION_TYPE=wayland \
    XDG_DATA_DIRS=/usr/lib/agent-swarm/share:/usr/share/ubuntu:/usr/local/share:/usr/share \
    GNOME_SHELL_SESSION_MODE=ubuntu \
    LIBGL_ALWAYS_SOFTWARE=1 \
    dbus-run-session -- /opt/swarm/desktop-session.sh
