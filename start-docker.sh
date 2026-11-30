#!/bin/sh
set -eu
cd "$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"

# Compose resolves explicit shell/.env settings; do not execute the .env as code.
compose_environment=$(docker compose config --environment) || exit $?
configured_ip=$(printf '%s\n' "$compose_environment" | sed -n 's/^LIVEKIT_HOST_IP=//p' | tail -n 1)
unset compose_environment
if [ -n "$configured_ip" ]; then
    LIVEKIT_HOST_IP=$configured_ip
fi

if [ -z "${LIVEKIT_HOST_IP:-}" ]; then
    detected_ip=''
    case "$(uname -s)" in
        Linux)
            if command -v ip >/dev/null 2>&1; then
                # Route lookup only: no packet is sent to this address.
                detected_ip=$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<NF;i++) if($i=="src") {print $(i+1); exit}}')
            fi
            ;;
        Darwin)
            interface=$(route -n get default 2>/dev/null | awk '/interface:/ {print $2; exit}')
            if [ -n "$interface" ]; then
                detected_ip=$(ipconfig getifaddr "$interface" 2>/dev/null || true)
            fi
            ;;
    esac
    # Reject empty, malformed, link-local and loopback detection results.
    if printf '%s\n' "$detected_ip" | awk -F. '
        NF != 4 {exit 1}
        {for(i=1;i<=4;i++) if($i !~ /^[0-9]+$/ || $i>255) exit 1}
        $1==0 || $1==127 || ($1==169 && $2==254) {exit 1}
        END {}'; then
        LIVEKIT_HOST_IP=$detected_ip
    else
        LIVEKIT_HOST_IP=127.0.0.1
        printf '%s\n' 'Host IPv4 detection failed; using loopback. Set LIVEKIT_HOST_IP if voice media cannot connect.' >&2
    fi
fi
export LIVEKIT_HOST_IP
printf 'Docker voice media host: %s\n' "$LIVEKIT_HOST_IP"
exec docker compose up --build "$@"
